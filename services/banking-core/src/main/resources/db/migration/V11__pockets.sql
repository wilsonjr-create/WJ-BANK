-- Each pocket is a separate liability ledger. Account available balance excludes reserves.
ALTER TABLE bank.ledger_account DROP CONSTRAINT ledger_account_kind_check;
ALTER TABLE bank.ledger_account ADD CONSTRAINT ledger_account_kind_check
 CHECK(kind IN ('CUSTOMER_LIABILITY','FUNDING_CLEARING','SUSPENSE','TRANSFER_CLEARING','POCKET_LIABILITY'));
ALTER TABLE bank.ledger_account DROP CONSTRAINT ledger_account_mapping_check;
ALTER TABLE bank.ledger_account ADD CONSTRAINT ledger_account_mapping_check CHECK (
 (kind='CUSTOMER_LIABILITY' AND bank_account_id IS NOT NULL) OR
 (kind IN ('FUNDING_CLEARING','SUSPENSE','TRANSFER_CLEARING','POCKET_LIABILITY') AND bank_account_id IS NULL));
ALTER TABLE bank.journal_entry DROP CONSTRAINT journal_entry_operation_type_check;
ALTER TABLE bank.journal_entry ADD CONSTRAINT journal_entry_operation_type_check
 CHECK(operation_type IN ('OPENING_FUNDING','INTERNAL_TRANSFER','REVERSAL','SIMULATION_FUNDING','POCKET_DEPOSIT','POCKET_WITHDRAWAL'));

CREATE TABLE bank.pocket (
 id uuid PRIMARY KEY, scope_id uuid NOT NULL REFERENCES bank.banking_scope(id),
 ledger_id uuid NOT NULL UNIQUE, name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 64 AND name=btrim(name) AND name !~ '[[:cntrl:]]'),
 icon text NOT NULL CHECK(icon IN ('RESERVE','TRAVEL','HOME','CAR','STUDY','GIFT','OTHER')),
 target_minor bigint NOT NULL CHECK(target_minor BETWEEN 1 AND 100000000),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 archived boolean NOT NULL DEFAULT false,
 auto_frequency text CHECK(auto_frequency IN ('DAILY','WEEKLY','MONTHLY')),
 auto_minor bigint CHECK(auto_minor BETWEEN 1 AND 100000000),
 next_due date, schedule_key uuid,
 last_run timestamptz,last_result text CHECK(last_result IN ('COMPLETED','INSUFFICIENT_FUNDS','ACCOUNT_UNAVAILABLE')),
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT pocket_scope_id_unique UNIQUE(scope_id,id),
 CONSTRAINT pocket_ledger_fk FOREIGN KEY(scope_id,ledger_id) REFERENCES bank.ledger_account(scope_id,id),
 CONSTRAINT pocket_schedule_shape CHECK (
   (auto_frequency IS NULL AND auto_minor IS NULL AND next_due IS NULL AND schedule_key IS NULL) OR
   (NOT archived AND auto_frequency IS NOT NULL AND auto_minor IS NOT NULL AND next_due IS NOT NULL AND schedule_key IS NOT NULL))
);
CREATE INDEX pocket_owner_idx ON bank.pocket(scope_id,archived,created_at,id);
CREATE INDEX pocket_due_idx ON bank.pocket(next_due,id) WHERE auto_frequency IS NOT NULL AND NOT archived;
CREATE TABLE bank.pocket_movement(
 id uuid PRIMARY KEY,scope_id uuid NOT NULL,pocket_id uuid NOT NULL,journal_id uuid NOT NULL UNIQUE,
 idempotency_key uuid NOT NULL,direction text NOT NULL CHECK(direction IN ('DEPOSIT','WITHDRAW')),
 source text NOT NULL CHECK(source IN ('MANUAL','AUTO')),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 100000000),
 recorded_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT pocket_move_scope_key UNIQUE(scope_id,idempotency_key),
 CONSTRAINT pocket_move_fk FOREIGN KEY(scope_id,pocket_id) REFERENCES bank.pocket(scope_id,id),
 CONSTRAINT pocket_move_journal_fk FOREIGN KEY(scope_id,journal_id) REFERENCES bank.journal_entry(scope_id,id),
 CONSTRAINT pocket_auto_deposit CHECK(source<>'AUTO' OR direction='DEPOSIT')
);
CREATE INDEX pocket_move_history_idx ON bank.pocket_movement(scope_id,pocket_id,recorded_at DESC,id DESC);
REVOKE ALL ON bank.pocket,bank.pocket_movement FROM PUBLIC,wjbank_app;
CREATE TRIGGER pocket_move_immutable BEFORE UPDATE OR DELETE ON bank.pocket_movement FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER pocket_no_truncate BEFORE TRUNCATE ON bank.pocket FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER pocket_move_no_truncate BEFORE TRUNCATE ON bank.pocket_movement FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE FUNCTION bank.protect_pocket_mapping() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_POCKET_MAPPING_IMMUTABLE'; END IF;
 IF OLD.id<>NEW.id OR OLD.scope_id<>NEW.scope_id OR OLD.ledger_id<>NEW.ledger_id OR OLD.created_at<>NEW.created_at OR (OLD.archived AND NOT NEW.archived) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_POCKET_MAPPING_IMMUTABLE'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER pocket_mapping_immutable BEFORE UPDATE OR DELETE ON bank.pocket FOR EACH ROW EXECUTE FUNCTION bank.protect_pocket_mapping();

-- Shape constraints recheck every posting, even after SET CONSTRAINTS IMMEDIATE.
CREATE FUNCTION bank.assert_pocket_journal(p_journal uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE m bank.pocket_movement%ROWTYPE; v_kind text; v_reserve uuid; v_current uuid;
BEGIN
 SELECT j.operation_type INTO v_kind FROM bank.journal_entry j WHERE j.id=p_journal;
 IF v_kind NOT IN ('POCKET_DEPOSIT','POCKET_WITHDRAWAL') THEN
  IF EXISTS(SELECT 1 FROM bank.journal_posting p JOIN bank.ledger_account l ON l.scope_id=p.scope_id AND l.id=p.ledger_account_id
            WHERE p.journal_entry_id=p_journal AND l.kind='POCKET_LIABILITY') THEN
   RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_POCKET_JOURNAL_UNLINKED'; END IF;
  RETURN;
 END IF;
 SELECT * INTO m FROM bank.pocket_movement x WHERE x.journal_id=p_journal;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_POCKET_JOURNAL_UNLINKED'; END IF;
 SELECT p.ledger_id INTO v_reserve FROM bank.pocket p JOIN bank.ledger_account l ON l.scope_id=p.scope_id AND l.id=p.ledger_id
 WHERE p.id=m.pocket_id AND p.scope_id=m.scope_id AND l.kind='POCKET_LIABILITY';
 SELECT l.id INTO v_current FROM bank.primary_account a JOIN bank.ledger_account l ON l.scope_id=a.scope_id AND l.bank_account_id=a.account_id
 WHERE a.scope_id=m.scope_id AND l.kind='CUSTOMER_LIABILITY';
 IF v_reserve IS NULL OR v_current IS NULL OR v_kind<>(CASE WHEN m.direction='DEPOSIT' THEN 'POCKET_DEPOSIT' ELSE 'POCKET_WITHDRAWAL' END)
   OR NOT EXISTS(SELECT 1 FROM bank.journal_entry j WHERE j.id=p_journal AND j.scope_id=m.scope_id
      AND j.created_xid=pg_current_xact_id() AND j.operation_key='pocket:'||m.idempotency_key::text)
   OR (SELECT count(*) FROM bank.journal_posting WHERE journal_entry_id=p_journal)<>2
   OR NOT EXISTS(SELECT 1 FROM bank.journal_posting p WHERE p.journal_entry_id=p_journal AND p.scope_id=m.scope_id AND p.ledger_account_id=v_current
     AND p.amount_minor=m.amount_minor AND p.side=CASE WHEN m.direction='DEPOSIT' THEN 'DEBIT' ELSE 'CREDIT' END)
   OR NOT EXISTS(SELECT 1 FROM bank.journal_posting p WHERE p.journal_entry_id=p_journal AND p.scope_id=m.scope_id AND p.ledger_account_id=v_reserve
     AND p.amount_minor=m.amount_minor AND p.side=CASE WHEN m.direction='DEPOSIT' THEN 'CREDIT' ELSE 'DEBIT' END)
   OR (SELECT coalesce(sum(CASE p.side WHEN 'CREDIT' THEN p.amount_minor::numeric ELSE -p.amount_minor::numeric END),0) FROM bank.journal_posting p WHERE p.scope_id=m.scope_id AND p.ledger_account_id=v_reserve)<0
   OR (SELECT coalesce(sum(CASE p.side WHEN 'CREDIT' THEN p.amount_minor::numeric ELSE -p.amount_minor::numeric END),0) FROM bank.journal_posting p WHERE p.scope_id=m.scope_id AND p.ledger_account_id=v_current)<0
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_POCKET_SHAPE_INVALID'; END IF;
END; $$;
CREATE FUNCTION bank.check_pocket_move_row() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN PERFORM bank.assert_pocket_journal(NEW.journal_id); RETURN NEW; END; $$;
CREATE FUNCTION bank.check_pocket_journal_row() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN PERFORM bank.assert_pocket_journal(NEW.id); RETURN NEW; END; $$;
CREATE FUNCTION bank.check_pocket_posting_row() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN PERFORM bank.assert_pocket_journal(NEW.journal_entry_id); RETURN NEW; END; $$;
CREATE CONSTRAINT TRIGGER pocket_move_must_match AFTER INSERT ON bank.pocket_movement DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_pocket_move_row();
CREATE CONSTRAINT TRIGGER pocket_journal_must_link AFTER INSERT ON bank.journal_entry DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_pocket_journal_row();
CREATE CONSTRAINT TRIGGER pocket_posting_must_match AFTER INSERT ON bank.journal_posting DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_pocket_posting_row();

CREATE FUNCTION bank.pocket_owner_active(p_scope uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM bank.banking_scope s WHERE s.id=p_scope AND
 ((s.kind='DEMO' AND s.expires_at>statement_timestamp()) OR (s.kind='REGISTERED' AND EXISTS(SELECT 1 FROM bank.registered_identity i WHERE i.scope_id=s.id AND i.enabled))));
$$;
CREATE FUNCTION bank.lock_pocket_owner(p_scope uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE v_kind text; v_expiry timestamptz;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION USING ERRCODE='25000',MESSAGE='WJBANK_POCKET_REQUIRES_READ_COMMITTED'; END IF;
 SELECT s.kind,s.expires_at INTO v_kind,v_expiry FROM bank.banking_scope s WHERE s.id=p_scope FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF v_kind='DEMO' THEN RETURN v_expiry>statement_timestamp(); END IF;
 PERFORM i.scope_id FROM bank.registered_identity i WHERE i.scope_id=p_scope AND i.enabled FOR SHARE;
 RETURN FOUND;
END; $$;
CREATE FUNCTION bank.pocket_balance(p_scope uuid,p_ledger uuid) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT coalesce(sum(CASE p.side WHEN 'CREDIT' THEN p.amount_minor::numeric ELSE -p.amount_minor::numeric END),0)
 FROM bank.journal_posting p WHERE p.scope_id=p_scope AND p.ledger_account_id=p_ledger;
$$;
CREATE FUNCTION bank.pocket_account_ledger(p_scope uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE v uuid;
BEGIN
 SELECT l.id INTO v FROM bank.primary_account m JOIN bank.bank_account a ON a.scope_id=m.scope_id AND a.id=m.account_id
 JOIN bank.ledger_account l ON l.scope_id=a.scope_id AND l.bank_account_id=a.id AND l.kind='CUSTOMER_LIABILITY'
 WHERE m.scope_id=p_scope AND a.status='ACTIVE' FOR SHARE OF a;
 RETURN v;
END; $$;

CREATE FUNCTION bank.create_pocket(p_scope uuid,p_id uuid,p_name text,p_icon text,p_target bigint) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE prior bank.pocket%ROWTYPE; v_ledger uuid:=gen_random_uuid();
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN 'SCOPE_INACTIVE'; END IF;
 IF p_id IS NULL OR p_name IS NULL OR char_length(p_name) NOT BETWEEN 1 AND 64 OR p_name<>btrim(p_name) OR p_name~'[[:cntrl:]]'
  OR p_icon IS NULL OR p_icon NOT IN ('RESERVE','TRAVEL','HOME','CAR','STUDY','GIFT','OTHER') OR p_target IS NULL OR p_target NOT BETWEEN 1 AND 100000000 THEN RETURN 'INVALID_POCKET'; END IF;
 SELECT * INTO prior FROM bank.pocket p WHERE p.id=p_id;
 IF FOUND THEN
  IF prior.scope_id=p_scope AND prior.name=p_name AND prior.icon=p_icon AND prior.target_minor=p_target AND NOT prior.archived THEN RETURN 'OK'; END IF;
  RETURN 'IDEMPOTENCY_CONFLICT';
 END IF;
 IF bank.pocket_account_ledger(p_scope) IS NULL THEN RETURN 'ACCOUNT_UNAVAILABLE'; END IF;
 IF (SELECT count(*) FROM bank.pocket p WHERE p.scope_id=p_scope)>=30 THEN RETURN 'POCKET_LIMIT'; END IF;
 INSERT INTO bank.ledger_account(id,scope_id,kind) VALUES(v_ledger,p_scope,'POCKET_LIABILITY');
 INSERT INTO bank.pocket(id,scope_id,ledger_id,name,icon,target_minor) VALUES(p_id,p_scope,v_ledger,p_name,p_icon,p_target);
 RETURN 'OK';
END; $$;
CREATE FUNCTION bank.configure_pocket(p_scope uuid,p_id uuid,p_version integer,p_name text,p_icon text,p_target bigint,p_archive boolean,
 p_frequency text,p_auto bigint,p_due date) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE prior bank.pocket%ROWTYPE; today date:=(statement_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 IF NOT bank.lock_pocket_owner(p_scope) THEN RETURN 'SCOPE_INACTIVE'; END IF;
 IF p_version IS NULL OR p_version<1 OR p_archive IS NULL OR p_name IS NULL OR char_length(p_name) NOT BETWEEN 1 AND 64
  OR p_name<>btrim(p_name) OR p_name~'[[:cntrl:]]' OR p_icon IS NULL OR p_icon NOT IN ('RESERVE','TRAVEL','HOME','CAR','STUDY','GIFT','OTHER')
  OR p_target IS NULL OR p_target NOT BETWEEN 1 AND 100000000 THEN RETURN 'INVALID_POCKET'; END IF;
 SELECT * INTO prior FROM bank.pocket p WHERE p.scope_id=p_scope AND p.id=p_id;
 IF NOT FOUND OR prior.archived THEN RETURN 'POCKET_UNAVAILABLE'; END IF;
 IF prior.version<>p_version THEN RETURN 'POCKET_VERSION_CONFLICT'; END IF;
 IF p_archive THEN
  IF bank.pocket_balance(p_scope,prior.ledger_id)<>0 THEN RETURN 'POCKET_NOT_EMPTY'; END IF;
  UPDATE bank.pocket SET archived=true,auto_frequency=NULL,auto_minor=NULL,next_due=NULL,schedule_key=NULL,version=version+1 WHERE id=p_id;
  RETURN 'OK';
 END IF;
 IF p_frequency IS NULL THEN
  IF p_auto IS NOT NULL OR p_due IS NOT NULL THEN RETURN 'INVALID_POCKET'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM bank.banking_scope s WHERE s.id=p_scope AND s.kind='REGISTERED') THEN RETURN 'POCKET_REGISTERED_ONLY'; END IF;
  IF p_frequency NOT IN ('DAILY','WEEKLY','MONTHLY') OR p_auto IS NULL OR p_auto NOT BETWEEN 1 AND 100000000 OR p_due IS NULL
    OR (p_due<today+1 AND (prior.next_due IS NULL OR p_due<>prior.next_due OR p_auto<>prior.auto_minor OR p_frequency<>prior.auto_frequency))
    OR p_due>today+366 THEN RETURN 'INVALID_POCKET'; END IF;
 END IF;
 UPDATE bank.pocket SET name=p_name,icon=p_icon,target_minor=p_target,version=version+1,
  auto_frequency=p_frequency,auto_minor=p_auto,next_due=p_due,
  schedule_key=CASE WHEN p_frequency IS NULL THEN NULL WHEN p_due=prior.next_due AND p_auto=prior.auto_minor AND p_frequency=prior.auto_frequency THEN prior.schedule_key ELSE gen_random_uuid() END
 WHERE id=p_id;
 RETURN 'OK';
END; $$;

-- Global scope lock shared with transfers and funding; balances always derived from postings.
CREATE FUNCTION bank.move_pocket_internal(p_scope uuid,p_id uuid,p_direction text,p_amount bigint,p_key uuid,p_source text)
RETURNS TABLE(result_code text,movement_id uuid,journal_id uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE prior bank.pocket_movement%ROWTYPE; v_pocket bank.pocket%ROWTYPE; v_current uuid; v_journal uuid:=gen_random_uuid(); v_move uuid:=gen_random_uuid();
BEGIN
 replayed:=false;
 IF NOT bank.lock_pocket_owner(p_scope) THEN result_code:='SCOPE_INACTIVE'; RETURN NEXT; RETURN; END IF;
 IF p_id IS NULL OR p_key IS NULL OR p_direction IS NULL OR p_direction NOT IN ('DEPOSIT','WITHDRAW') OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 100000000
  OR p_source IS NULL OR p_source NOT IN ('MANUAL','AUTO') OR (p_source='AUTO' AND p_direction<>'DEPOSIT') THEN result_code:='INVALID_POCKET'; RETURN NEXT; RETURN; END IF;
 SELECT * INTO prior FROM bank.pocket_movement m WHERE m.scope_id=p_scope AND m.idempotency_key=p_key;
 IF FOUND THEN
  IF prior.pocket_id<>p_id OR prior.direction<>p_direction OR prior.amount_minor<>p_amount OR prior.source<>p_source THEN result_code:='IDEMPOTENCY_CONFLICT'; RETURN NEXT; RETURN; END IF;
  result_code:='COMPLETED'; movement_id:=prior.id; journal_id:=prior.journal_id; replayed:=true; RETURN NEXT; RETURN;
 END IF;
 SELECT * INTO v_pocket FROM bank.pocket p WHERE p.scope_id=p_scope AND p.id=p_id AND NOT p.archived;
 IF NOT FOUND THEN result_code:='POCKET_UNAVAILABLE'; RETURN NEXT; RETURN; END IF;
 v_current:=bank.pocket_account_ledger(p_scope);
 IF v_current IS NULL THEN result_code:='ACCOUNT_UNAVAILABLE'; RETURN NEXT; RETURN; END IF;
 IF p_direction='DEPOSIT' AND bank.pocket_balance(p_scope,v_current)<p_amount THEN result_code:='INSUFFICIENT_FUNDS'; RETURN NEXT; RETURN; END IF;
 IF p_direction='WITHDRAW' AND bank.pocket_balance(p_scope,v_pocket.ledger_id)<p_amount THEN result_code:='POCKET_INSUFFICIENT_FUNDS'; RETURN NEXT; RETURN; END IF;
 INSERT INTO bank.journal_entry(id,scope_id,operation_key,operation_type) VALUES(v_journal,p_scope,'pocket:'||p_key::text,
  CASE WHEN p_direction='DEPOSIT' THEN 'POCKET_DEPOSIT' ELSE 'POCKET_WITHDRAWAL' END);
 INSERT INTO bank.journal_posting(id,scope_id,journal_entry_id,ledger_account_id,side,amount_minor) VALUES
  (gen_random_uuid(),p_scope,v_journal,v_current,CASE WHEN p_direction='DEPOSIT' THEN 'DEBIT' ELSE 'CREDIT' END,p_amount),
  (gen_random_uuid(),p_scope,v_journal,v_pocket.ledger_id,CASE WHEN p_direction='DEPOSIT' THEN 'CREDIT' ELSE 'DEBIT' END,p_amount);
 INSERT INTO bank.pocket_movement(id,scope_id,pocket_id,journal_id,idempotency_key,direction,source,amount_minor)
 VALUES(v_move,p_scope,p_id,v_journal,p_key,p_direction,p_source,p_amount);
 result_code:='COMPLETED'; movement_id:=v_move; journal_id:=v_journal; RETURN NEXT;
END; $$;
CREATE FUNCTION bank.move_pocket(p_scope uuid,p_id uuid,p_direction text,p_amount bigint,p_key uuid)
RETURNS TABLE(result_code text,movement_id uuid,journal_id uuid,replayed boolean)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT * FROM bank.move_pocket_internal(p_scope,p_id,p_direction,p_amount,p_key,'MANUAL');
$$;

-- One SQL statement: available and reserve totals share the same read snapshot.
CREATE FUNCTION bank.read_pockets(p_scope uuid)
RETURNS TABLE(result_code text,available_minor text,reserved_minor text,pocket_id uuid,name text,icon text,target_minor text,saved_minor text,
 version integer,archived boolean,auto_frequency text,auto_minor text,next_due date,last_run timestamptz,last_result text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 WITH owner AS (SELECT p_scope AS id WHERE bank.pocket_owner_active(p_scope)),
 current_ledger AS (SELECT l.id FROM owner o JOIN bank.primary_account a ON a.scope_id=o.id JOIN bank.ledger_account l ON l.scope_id=o.id AND l.bank_account_id=a.account_id AND l.kind='CUSTOMER_LIABILITY'),
 pockets AS (SELECT p.*,bank.pocket_balance(p_scope,p.ledger_id) AS saved FROM bank.pocket p JOIN owner o ON o.id=p.scope_id),
 totals AS (SELECT coalesce(sum(p.saved),0) AS reserved FROM pockets p)
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM owner) THEN 'SCOPE_INACTIVE' WHEN c.id IS NULL THEN 'ACCOUNT_NOT_OPEN' ELSE 'OK' END,
  coalesce(bank.pocket_balance(p_scope,c.id),0)::text,t.reserved::text,p.id,p.name,p.icon,p.target_minor::text,p.saved::text,
  p.version,p.archived,p.auto_frequency,p.auto_minor::text,p.next_due,p.last_run,p.last_result
 FROM totals t LEFT JOIN current_ledger c ON true LEFT JOIN pockets p ON true ORDER BY p.archived,p.created_at,p.id;
$$;
CREATE FUNCTION bank.pocket_history(p_scope uuid,p_id uuid)
RETURNS TABLE(pocket_id uuid,total_count bigint,movement_id uuid,journal_id uuid,direction text,source text,amount_minor text,recorded_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 WITH owned AS (SELECT p.id FROM bank.pocket p WHERE p.scope_id=p_scope AND p.id=p_id AND bank.pocket_owner_active(p_scope)),
 events AS (SELECT m.* FROM bank.pocket_movement m JOIN owned o ON o.id=m.pocket_id WHERE m.scope_id=p_scope),
 totals AS (SELECT count(*) AS n FROM events), recent AS (SELECT * FROM events ORDER BY recorded_at DESC,id DESC LIMIT 50)
 SELECT o.id,t.n,r.id,r.journal_id,r.direction,r.source,r.amount_minor::text,r.recorded_at
 FROM owned o CROSS JOIN totals t LEFT JOIN recent r ON true ORDER BY r.recorded_at DESC,r.id DESC;
$$;

-- The internal scheduled worker gets only due UUIDs. Each run locks one scope
-- and commits movement + advancement together; concurrent workers recheck due.
CREATE FUNCTION bank.due_pocket_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
 SELECT p.id FROM bank.pocket p JOIN bank.registered_identity i ON i.scope_id=p.scope_id AND i.enabled
 WHERE NOT p.archived AND p.auto_frequency IS NOT NULL AND p.next_due<=(statement_timestamp() AT TIME ZONE 'UTC')::date
 ORDER BY p.next_due,p.id LIMIT 20;
$$;
CREATE FUNCTION bank.run_due_pocket(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE v_scope uuid; p bank.pocket%ROWTYPE; code text; today date:=(statement_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 SELECT x.scope_id INTO v_scope FROM bank.pocket x WHERE x.id=p_id;
 IF NOT FOUND OR NOT bank.lock_pocket_owner(v_scope) THEN RETURN 'NOT_DUE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM bank.registered_identity i WHERE i.scope_id=v_scope AND i.enabled) THEN RETURN 'NOT_DUE'; END IF;
 SELECT * INTO p FROM bank.pocket x WHERE x.id=p_id AND NOT x.archived AND x.next_due<=today AND x.auto_frequency IS NOT NULL;
 IF NOT FOUND THEN RETURN 'NOT_DUE'; END IF;
 SELECT r.result_code INTO code FROM bank.move_pocket_internal(v_scope,p.id,'DEPOSIT',p.auto_minor,p.schedule_key,'AUTO') r;
 IF code NOT IN ('COMPLETED','INSUFFICIENT_FUNDS','ACCOUNT_UNAVAILABLE') THEN RAISE EXCEPTION 'WJBANK_POCKET_SCHEDULE_UNEXPECTED'; END IF;
 UPDATE bank.pocket SET last_run=statement_timestamp(),last_result=code,version=version+1,schedule_key=gen_random_uuid(),
  next_due=CASE p.auto_frequency WHEN 'DAILY' THEN today+1 WHEN 'WEEKLY' THEN today+7 ELSE (today+interval '1 month')::date END
 WHERE id=p.id;
 RETURN code;
END; $$;

REVOKE ALL ON FUNCTION bank.protect_pocket_mapping(),bank.assert_pocket_journal(uuid),bank.check_pocket_move_row(),bank.check_pocket_journal_row(),
 bank.check_pocket_posting_row(),bank.pocket_owner_active(uuid),bank.lock_pocket_owner(uuid),bank.pocket_balance(uuid,uuid),bank.pocket_account_ledger(uuid),
 bank.create_pocket(uuid,uuid,text,text,bigint),bank.configure_pocket(uuid,uuid,integer,text,text,bigint,boolean,text,bigint,date),
 bank.move_pocket_internal(uuid,uuid,text,bigint,uuid,text),bank.move_pocket(uuid,uuid,text,bigint,uuid),bank.read_pockets(uuid),bank.pocket_history(uuid,uuid),bank.due_pocket_ids(),bank.run_due_pocket(uuid) FROM PUBLIC,wjbank_app;
GRANT EXECUTE ON FUNCTION bank.pocket_owner_active(uuid),bank.create_pocket(uuid,uuid,text,text,bigint),
 bank.configure_pocket(uuid,uuid,integer,text,text,bigint,boolean,text,bigint,date),bank.move_pocket(uuid,uuid,text,bigint,uuid),
 bank.read_pockets(uuid),bank.pocket_history(uuid,uuid),bank.due_pocket_ids(),bank.run_due_pocket(uuid) TO wjbank_app;

-- Include pocket funding and releases in the existing scoped statement.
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
  WHERE p_direction IN ('ALL','IN','OUT') AND p_operation IN ('ALL','OPENING_FUNDING','SIMULATION_FUNDING','INTERNAL_TRANSFER','REVERSAL','POCKET_DEPOSIT','POCKET_WITHDRAWAL')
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
