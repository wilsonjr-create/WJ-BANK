-- A synthetic market in EUR only. No connection to securities, brokers or real money.
ALTER TABLE bank.ledger_account DROP CONSTRAINT ledger_account_kind_check;
ALTER TABLE bank.ledger_account ADD CONSTRAINT ledger_account_kind_check CHECK(kind IN ('CUSTOMER_LIABILITY','FUNDING_CLEARING','SUSPENSE','TRANSFER_CLEARING','POCKET_LIABILITY','INVESTMENT_CLEARING'));
ALTER TABLE bank.ledger_account DROP CONSTRAINT ledger_account_mapping_check;
ALTER TABLE bank.ledger_account ADD CONSTRAINT ledger_account_mapping_check CHECK((kind='CUSTOMER_LIABILITY' AND bank_account_id IS NOT NULL) OR (kind IN ('FUNDING_CLEARING','SUSPENSE','TRANSFER_CLEARING','POCKET_LIABILITY','INVESTMENT_CLEARING') AND bank_account_id IS NULL));
ALTER TABLE bank.journal_entry DROP CONSTRAINT journal_entry_operation_type_check;
ALTER TABLE bank.journal_entry ADD CONSTRAINT journal_entry_operation_type_check CHECK(operation_type IN ('OPENING_FUNDING','INTERNAL_TRANSFER','REVERSAL','SIMULATION_FUNDING','POCKET_DEPOSIT','POCKET_WITHDRAWAL','INVESTMENT_BUY','INVESTMENT_SELL'));
CREATE UNIQUE INDEX investment_clearing_scope_idx ON bank.ledger_account(scope_id) WHERE kind='INVESTMENT_CLEARING';

CREATE TABLE bank.investment_asset(
 code text PRIMARY KEY CHECK(code ~ '^SIM-[A-Z]{3}$'),
 category text NOT NULL CHECK(category IN ('EQUITY','ETF','BOND','CASH','COMMODITY')),
 risk integer NOT NULL CHECK(risk BETWEEN 1 AND 5),
 base_minor bigint NOT NULL CHECK(base_minor BETWEEN 100 AND 1000000),
 amplitude integer NOT NULL CHECK(amplitude BETWEEN 0 AND 2500),
 cycle integer NOT NULL CHECK(cycle BETWEEN 30 AND 90 AND cycle%2=0),
 seed integer NOT NULL CHECK(seed BETWEEN 0 AND 89)
);
INSERT INTO bank.investment_asset VALUES
 ('SIM-GLB','ETF',3,10500,650,60,13),
 ('SIM-EUR','ETF',3,7800,750,52,31),
 ('SIM-BND','BOND',2,10000,150,78,2),
 ('SIM-TEC','EQUITY',5,14500,1800,46,15),
 ('SIM-GLD','COMMODITY',4,6200,1000,66,47),
 ('SIM-LIQ','CASH',1,1000,30,90,7);
REVOKE ALL ON bank.investment_asset FROM PUBLIC,wjbank_app;
CREATE TRIGGER investment_asset_immutable BEFORE UPDATE OR DELETE ON bank.investment_asset FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER investment_asset_no_truncate BEFORE TRUNCATE ON bank.investment_asset FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();

-- Reproducible synthetic quotes, daily UTC, integer cents, never market quotes.
CREATE FUNCTION bank.investment_price(p_code text,p_day date) RETURNS bigint
LANGUAGE sql STABLE SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT round(base_minor::numeric*(10000+amplitude::numeric*(4*least(phase,cycle-phase)::numeric/cycle-1))/10000)::bigint
 FROM (SELECT a.*,((p_day-date '2020-01-01'+seed)%cycle+cycle)%cycle AS phase FROM bank.investment_asset a WHERE a.code=p_code) q;
$$;

CREATE TABLE bank.investment_trade(
 id uuid PRIMARY KEY, seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 scope_id uuid NOT NULL REFERENCES bank.banking_scope(id), key uuid NOT NULL,
 journal_id uuid NOT NULL UNIQUE, code text NOT NULL REFERENCES bank.investment_asset(code),
 side text NOT NULL CHECK(side IN ('BUY','SELL')), units integer NOT NULL CHECK(units BETWEEN 1 AND 10000),
 price_minor bigint NOT NULL CHECK(price_minor BETWEEN 1 AND 1000000), quote_day date NOT NULL,
 gross_minor bigint NOT NULL CHECK(gross_minor BETWEEN 1 AND 100000000 AND gross_minor=price_minor*units),
 basis_delta_minor bigint NOT NULL, realized_minor bigint NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 UNIQUE(scope_id,key),FOREIGN KEY(scope_id,journal_id) REFERENCES bank.journal_entry(scope_id,id),
 CHECK((side='BUY' AND basis_delta_minor=gross_minor AND realized_minor=0) OR
       (side='SELL' AND basis_delta_minor<=0 AND realized_minor=gross_minor+basis_delta_minor))
);
CREATE INDEX investment_trade_owner_asset_idx ON bank.investment_trade(scope_id,code,seq);
CREATE INDEX investment_trade_history_idx ON bank.investment_trade(scope_id,seq DESC);
REVOKE ALL ON bank.investment_trade FROM PUBLIC,wjbank_app;
CREATE TRIGGER investment_trade_immutable BEFORE UPDATE OR DELETE ON bank.investment_trade FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER investment_trade_no_truncate BEFORE TRUNCATE ON bank.investment_trade FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();

-- The history is the source of truth for holdings and cost basis. No mutable balance columns.
CREATE FUNCTION bank.assert_investment_journal(p_journal uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE j bank.journal_entry%ROWTYPE; t bank.investment_trade%ROWTYPE; cash uuid; clearing uuid; prior_units bigint; prior_basis numeric; released numeric;
BEGIN
 SELECT * INTO j FROM bank.journal_entry WHERE id=p_journal;
 IF j.operation_type NOT IN ('INVESTMENT_BUY','INVESTMENT_SELL') THEN
  IF EXISTS(SELECT 1 FROM bank.journal_posting p JOIN bank.ledger_account l ON l.scope_id=p.scope_id AND l.id=p.ledger_account_id WHERE p.journal_entry_id=p_journal AND l.kind='INVESTMENT_CLEARING') THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_INVESTMENT_UNLINKED';
  END IF;
  RETURN;
 END IF;
 SELECT * INTO t FROM bank.investment_trade WHERE journal_id=p_journal;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_INVESTMENT_UNLINKED'; END IF;
 SELECT l.id INTO cash FROM bank.primary_account a JOIN bank.ledger_account l ON l.scope_id=a.scope_id AND l.bank_account_id=a.account_id AND l.kind='CUSTOMER_LIABILITY' WHERE a.scope_id=t.scope_id;
 SELECT l.id INTO clearing FROM bank.ledger_account l WHERE l.scope_id=t.scope_id AND l.kind='INVESTMENT_CLEARING';
 SELECT coalesce(sum(CASE WHEN x.side='BUY' THEN x.units ELSE -x.units END),0),coalesce(sum(x.basis_delta_minor),0) INTO prior_units,prior_basis
 FROM bank.investment_trade x WHERE x.scope_id=t.scope_id AND x.code=t.code AND x.seq<t.seq;
 IF t.side='SELL' THEN
  IF prior_units<t.units OR prior_basis<0 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_INVESTMENT_POSITION'; END IF;
  released:=CASE WHEN t.units=prior_units THEN prior_basis ELSE div(prior_basis*t.units,prior_units)+CASE WHEN mod(prior_basis*t.units,prior_units)*2>=prior_units THEN 1 ELSE 0 END END;
  IF t.basis_delta_minor<>-released THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_INVESTMENT_BASIS'; END IF;
 END IF;
 IF cash IS NULL OR clearing IS NULL OR j.scope_id<>t.scope_id OR j.created_xid<>pg_current_xact_id() OR j.operation_key<>'investment:'||t.key::text OR j.operation_type<>'INVESTMENT_'||t.side
 OR t.price_minor<>bank.investment_price(t.code,t.quote_day) OR t.quote_day<>(t.recorded_at AT TIME ZONE 'UTC')::date OR t.recorded_at<>j.recorded_at
 OR (SELECT count(*) FROM bank.journal_posting WHERE journal_entry_id=j.id)<>2
 OR NOT EXISTS(SELECT 1 FROM bank.journal_posting p WHERE p.journal_entry_id=j.id AND p.scope_id=t.scope_id AND p.ledger_account_id=cash AND p.amount_minor=t.gross_minor AND p.side=CASE WHEN t.side='BUY' THEN 'DEBIT' ELSE 'CREDIT' END)
 OR NOT EXISTS(SELECT 1 FROM bank.journal_posting p WHERE p.journal_entry_id=j.id AND p.scope_id=t.scope_id AND p.ledger_account_id=clearing AND p.amount_minor=t.gross_minor AND p.side=CASE WHEN t.side='BUY' THEN 'CREDIT' ELSE 'DEBIT' END)
 OR bank.pocket_balance(t.scope_id,cash)<0 THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_INVESTMENT_SHAPE';
 END IF;
END; $$;
CREATE FUNCTION bank.check_investment_trade() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN PERFORM bank.assert_investment_journal(NEW.journal_id); RETURN NEW; END; $$;
CREATE FUNCTION bank.check_investment_journal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN PERFORM bank.assert_investment_journal(NEW.id); RETURN NEW; END; $$;
CREATE FUNCTION bank.check_investment_posting() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN PERFORM bank.assert_investment_journal(NEW.journal_entry_id); RETURN NEW; END; $$;
CREATE CONSTRAINT TRIGGER investment_trade_link AFTER INSERT ON bank.investment_trade DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_investment_trade();
CREATE CONSTRAINT TRIGGER investment_journal_link AFTER INSERT ON bank.journal_entry DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_investment_journal();
CREATE CONSTRAINT TRIGGER investment_posting_link AFTER INSERT ON bank.journal_posting DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_investment_posting();

CREATE FUNCTION bank.investment_receipt(t bank.investment_trade,p_replayed boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT jsonb_build_object('id',t.id,'key',t.key,'journalId',t.journal_id,'code',t.code,'side',t.side,'units',t.units,'priceMinor',t.price_minor::text,
 'quoteDay',t.quote_day,'grossMinor',t.gross_minor::text,'basisDeltaMinor',t.basis_delta_minor::text,'realizedMinor',t.realized_minor::text,
 'recordedAt',t.recorded_at,'replayed',p_replayed,'simulated',true);
$$;
CREATE FUNCTION bank.execute_investment(p_scope uuid,p_key uuid,p_code text,p_side text,p_units integer,p_day date,p_price bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE t bank.investment_trade%ROWTYPE; v_cash uuid; v_clear uuid; v_journal uuid:=gen_random_uuid(); v_total bigint; v_units bigint; v_basis numeric; v_delta bigint;
 today date:=(statement_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN jsonb_build_object('code','SCOPE_INACTIVE'); END IF;
 IF p_key IS NULL OR p_code IS NULL OR p_side IS NULL OR p_side NOT IN ('BUY','SELL') OR p_units IS NULL OR p_units NOT BETWEEN 1 AND 10000 OR p_day IS NULL OR p_price IS NULL OR p_price NOT BETWEEN 1 AND 1000000
 OR NOT EXISTS(SELECT 1 FROM bank.investment_asset a WHERE a.code=p_code) THEN RETURN jsonb_build_object('code','INVALID_INVESTMENT'); END IF;
 SELECT * INTO t FROM bank.investment_trade x WHERE x.scope_id=p_scope AND x.key=p_key;
 IF FOUND THEN
  IF t.code<>p_code OR t.side<>p_side OR t.units<>p_units OR t.quote_day<>p_day OR t.price_minor<>p_price THEN RETURN jsonb_build_object('code','IDEMPOTENCY_CONFLICT'); END IF;
  RETURN bank.investment_receipt(t,true);
 END IF;
 IF p_day<>today OR p_price<>bank.investment_price(p_code,today) THEN RETURN jsonb_build_object('code','INVESTMENT_QUOTE_CHANGED'); END IF;
 v_total:=p_price*p_units;
 IF v_total>100000000 THEN RETURN jsonb_build_object('code','INVALID_INVESTMENT'); END IF;
 v_cash:=bank.pocket_account_ledger(p_scope);
 IF v_cash IS NULL THEN RETURN jsonb_build_object('code','ACCOUNT_UNAVAILABLE'); END IF;
 SELECT coalesce(sum(CASE WHEN x.side='BUY' THEN x.units ELSE -x.units END),0),coalesce(sum(x.basis_delta_minor),0) INTO v_units,v_basis FROM bank.investment_trade x WHERE x.scope_id=p_scope AND x.code=p_code;
 IF (SELECT count(*) FROM bank.investment_trade x WHERE x.scope_id=p_scope)>=1000 AND (p_side='BUY' OR p_units<>v_units) THEN RETURN jsonb_build_object('code','INVESTMENT_LIMIT'); END IF;
 IF p_side='BUY' THEN
  IF bank.pocket_balance(p_scope,v_cash)<v_total THEN RETURN jsonb_build_object('code','INVESTMENT_INSUFFICIENT_CASH'); END IF;
  v_delta:=v_total;
 ELSE
  IF v_units<p_units THEN RETURN jsonb_build_object('code','INVESTMENT_INSUFFICIENT_UNITS'); END IF;
  v_delta:=-(CASE WHEN v_units=p_units THEN v_basis ELSE div(v_basis*p_units,v_units)+CASE WHEN mod(v_basis*p_units,v_units)*2>=v_units THEN 1 ELSE 0 END END)::bigint;
 END IF;
 INSERT INTO bank.ledger_account(id,scope_id,kind) VALUES(gen_random_uuid(),p_scope,'INVESTMENT_CLEARING') ON CONFLICT(scope_id) WHERE kind='INVESTMENT_CLEARING' DO NOTHING;
 SELECT id INTO STRICT v_clear FROM bank.ledger_account WHERE scope_id=p_scope AND kind='INVESTMENT_CLEARING';
 INSERT INTO bank.journal_entry(id,scope_id,operation_key,operation_type,recorded_at) VALUES(v_journal,p_scope,'investment:'||p_key::text,'INVESTMENT_'||p_side,statement_timestamp());
 INSERT INTO bank.journal_posting(id,scope_id,journal_entry_id,ledger_account_id,side,amount_minor) VALUES
 (gen_random_uuid(),p_scope,v_journal,v_cash,CASE WHEN p_side='BUY' THEN 'DEBIT' ELSE 'CREDIT' END,v_total),
 (gen_random_uuid(),p_scope,v_journal,v_clear,CASE WHEN p_side='BUY' THEN 'CREDIT' ELSE 'DEBIT' END,v_total);
 INSERT INTO bank.investment_trade(id,scope_id,key,journal_id,code,side,units,price_minor,quote_day,gross_minor,basis_delta_minor,realized_minor)
 VALUES(gen_random_uuid(),p_scope,p_key,v_journal,p_code,p_side,p_units,p_price,today,v_total,v_delta,CASE WHEN p_side='BUY' THEN 0 ELSE v_total+v_delta END) RETURNING * INTO t;
 RETURN bank.investment_receipt(t,false);
END; $$;

-- Consistent snapshot, both the current account and the portfolio are read in one statement.
CREATE FUNCTION bank.investment_snapshot(p_scope uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 WITH owner AS (SELECT p_scope AS id WHERE bank.pocket_owner_active(p_scope)),
 today AS (SELECT (statement_timestamp() AT TIME ZONE 'UTC')::date AS d),
 account AS (SELECT l.id,a.status FROM owner o JOIN bank.primary_account m ON m.scope_id=o.id JOIN bank.bank_account a ON a.scope_id=o.id AND a.id=m.account_id JOIN bank.ledger_account l ON l.scope_id=o.id AND l.bank_account_id=a.id),
 events AS MATERIALIZED (SELECT x.* FROM bank.investment_trade x JOIN owner o ON o.id=x.scope_id),
 assets AS MATERIALIZED (SELECT a.*,bank.investment_price(a.code,t.d) AS price,bank.investment_price(a.code,t.d-1) AS prev,t.d
  FROM bank.investment_asset a CROSS JOIN today t),
 positions AS MATERIALIZED (SELECT x.code,sum(CASE WHEN x.side='BUY' THEN x.units ELSE -x.units END) AS units,sum(x.basis_delta_minor) AS basis,sum(x.realized_minor) AS realized FROM events x GROUP BY x.code),
 totals AS (SELECT coalesce(sum(p.units*a.price),0) AS value,coalesce(sum(p.basis),0) AS basis,coalesce(sum(p.realized),0) AS realized FROM positions p JOIN assets a ON a.code=p.code),
 days AS (SELECT t.d-i AS day FROM today t CROSS JOIN generate_series(0,89) i),
 chart AS (SELECT d.day,coalesce(sum((SELECT coalesce(sum(CASE WHEN x.side='BUY' THEN x.units ELSE -x.units END),0) FROM events x WHERE x.code=a.code AND x.quote_day<=d.day)*bank.investment_price(a.code,d.day)),0) AS value
 FROM days d CROSS JOIN assets a WHERE d.day>=(SELECT min(e.quote_day) FROM events e) GROUP BY d.day)
 SELECT jsonb_build_object('scopeId',p_scope,'currency','EUR','simulated',true,'quoteDay',(SELECT d FROM today),
 'accountStatus',coalesce((SELECT status FROM account),'NOT_OPEN'),'availableMinor',coalesce((SELECT bank.pocket_balance(p_scope,id) FROM account),0)::text,
 'valueMinor',t.value::text,'basisMinor',t.basis::text,'realizedMinor',t.realized::text,'unrealizedMinor',(t.value-t.basis)::text,
 'totalTrades',(SELECT count(*) FROM events),
 'assets',(SELECT jsonb_agg(jsonb_build_object('code',a.code,'category',a.category,'risk',a.risk,'priceMinor',a.price::text,'previousMinor',a.prev::text,
 'units',coalesce(p.units,0),'basisMinor',coalesce(p.basis,0)::text,'valueMinor',(coalesce(p.units,0)*a.price)::text,
 'realizedMinor',coalesce(p.realized,0)::text,'history',(SELECT jsonb_agg(jsonb_build_object('day',d.day,'minor',bank.investment_price(a.code,d.day)::text) ORDER BY d.day) FROM days d)) ORDER BY a.code) FROM assets a LEFT JOIN positions p ON p.code=a.code),
 'history',coalesce((SELECT jsonb_agg(jsonb_build_object('day',day,'minor',value::text) ORDER BY day) FROM chart),'[]'::jsonb),
 'trades',coalesce((SELECT jsonb_agg(e.receipt ORDER BY e.seq DESC) FROM (SELECT x.seq,bank.investment_receipt(x,false) AS receipt FROM bank.investment_trade x JOIN owner o ON o.id=x.scope_id ORDER BY x.seq DESC LIMIT 50) e),'[]'::jsonb))
 FROM totals t WHERE EXISTS(SELECT 1 FROM owner);
$$;
REVOKE ALL ON FUNCTION bank.investment_price(text,date),bank.assert_investment_journal(uuid),bank.check_investment_trade(),bank.check_investment_journal(),bank.check_investment_posting(),bank.investment_receipt(bank.investment_trade,boolean),bank.execute_investment(uuid,uuid,text,text,integer,date,bigint),bank.investment_snapshot(uuid) FROM PUBLIC,wjbank_app;
GRANT EXECUTE ON FUNCTION bank.execute_investment(uuid,uuid,text,text,integer,date,bigint),bank.investment_snapshot(uuid) TO wjbank_app;

-- Include investment movements in the existing scoped and paginated statement.
CREATE OR REPLACE FUNCTION bank.query_primary_statement(
 p_scope uuid,p_from date,p_to date,p_direction text,p_operation text,
 p_min bigint,p_max bigint,p_search text,p_offset integer,p_limit integer,p_as_of timestamptz)
RETURNS TABLE(result_code text,as_of timestamptz,account_ref text,balance_minor text,
 total_count bigint,incoming_minor text,outgoing_minor text,net_minor text,
 journal_id uuid,operation_type text,amount_minor text,recorded_at timestamptz,
 transfer_id uuid,counterpart_ref text,contact_label text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 WITH args AS (
  SELECT least(coalesce(p_as_of,statement_timestamp()),statement_timestamp()) AS cutoff
  WHERE p_direction IN ('ALL','IN','OUT') AND p_operation IN ('ALL','OPENING_FUNDING','SIMULATION_FUNDING','INTERNAL_TRANSFER','REVERSAL','POCKET_DEPOSIT','POCKET_WITHDRAWAL','INVESTMENT_BUY','INVESTMENT_SELL')
   AND p_offset BETWEEN 0 AND 1000000 AND p_limit IN (25,50,1000)
   AND (p_min IS NULL OR p_min BETWEEN 0 AND 10000000000000)
   AND (p_max IS NULL OR p_max BETWEEN 0 AND 10000000000000)
   AND (p_min IS NULL OR p_max IS NULL OR p_min<=p_max)
   AND (p_from IS NULL OR p_to IS NULL OR p_from<=p_to)
   AND char_length(p_search)<=100
 ), owner AS (
  SELECT s.id FROM bank.banking_scope s WHERE s.id=p_scope AND
   ((s.kind='DEMO' AND s.expires_at>statement_timestamp()) OR
    (s.kind='REGISTERED' AND EXISTS(SELECT 1 FROM bank.registered_identity i WHERE i.scope_id=s.id AND i.enabled)))
 ), account AS (
  SELECT a.id,a.public_ref,l.id AS ledger_id FROM owner o
   JOIN bank.primary_account m ON m.scope_id=o.id
   JOIN bank.bank_account a ON a.id=m.account_id AND a.scope_id=o.id
   JOIN bank.ledger_account l ON l.scope_id=o.id AND l.bank_account_id=a.id
 ), movement AS MATERIALIZED (
  SELECT j.id,j.operation_type,j.recorded_at,
   sum(CASE p.side WHEN 'CREDIT' THEN p.amount_minor::numeric ELSE -p.amount_minor::numeric END) AS amount,
   coalesce(ts.id,tr.id) AS transfer_id,coalesce(ts.recipient_ref,tr.sender_ref) AS counterpart_ref,
   r.label AS contact_label
  FROM args x CROSS JOIN account a
   JOIN bank.journal_posting p ON p.scope_id=p_scope AND p.ledger_account_id=a.ledger_id
   JOIN bank.journal_entry j ON j.scope_id=p.scope_id AND j.id=p.journal_entry_id
   LEFT JOIN bank.internal_transfer ts ON ts.sender_scope_id=p_scope AND ts.sender_journal_id=j.id
   LEFT JOIN bank.internal_transfer tr ON tr.recipient_scope_id=p_scope AND tr.recipient_journal_id=j.id
   LEFT JOIN bank.saved_recipient r ON r.owner_scope_id=p_scope AND r.target_account_id=coalesce(ts.recipient_account_id,tr.sender_account_id)
  WHERE j.recorded_at<=x.cutoff
  GROUP BY j.id,j.operation_type,j.recorded_at,ts.id,tr.id,ts.recipient_ref,tr.sender_ref,r.label
 ), filtered AS MATERIALIZED (
  SELECT m.* FROM movement m WHERE
   (p_from IS NULL OR m.recorded_at>=p_from::timestamp AT TIME ZONE 'UTC')
   AND (p_to IS NULL OR m.recorded_at<(p_to+1)::timestamp AT TIME ZONE 'UTC')
   AND (p_direction='ALL' OR (p_direction='IN' AND m.amount>0) OR (p_direction='OUT' AND m.amount<0))
   AND (p_operation='ALL' OR m.operation_type=p_operation)
   AND (p_min IS NULL OR abs(m.amount)>=p_min) AND (p_max IS NULL OR abs(m.amount)<=p_max)
   AND (p_search='' OR strpos(lower(concat_ws(' ',m.id::text,m.operation_type,m.transfer_id::text,m.counterpart_ref,m.contact_label)),lower(p_search))>0)
 ), totals AS (
  SELECT count(*) AS n,coalesce(sum(amount) FILTER(WHERE amount>0),0) AS incoming,
    coalesce(sum(-amount) FILTER(WHERE amount<0),0) AS outgoing,coalesce(sum(amount),0) AS net FROM filtered
 ), balance AS (
  SELECT coalesce(sum(amount),0) AS amount FROM movement
 ), page AS (
  SELECT f.* FROM filtered f ORDER BY f.recorded_at DESC,f.id DESC
  OFFSET greatest(0,least(coalesce(p_offset,0),1000000)) LIMIT greatest(0,least(coalesce(p_limit,0),1000))
 )
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM owner) THEN 'SCOPE_INACTIVE'
        WHEN a.id IS NULL THEN 'ACCOUNT_NOT_OPEN' ELSE 'OK' END,
   x.cutoff,a.public_ref,b.amount::text,t.n,t.incoming::text,t.outgoing::text,t.net::text,
   p.id,p.operation_type,p.amount::text,p.recorded_at,p.transfer_id,p.counterpart_ref,p.contact_label
 FROM args x CROSS JOIN totals t CROSS JOIN balance b
 LEFT JOIN account a ON true LEFT JOIN page p ON true
 ORDER BY p.recorded_at DESC,p.id DESC;
$$;
