-- A single explicit, synthetic EUR 10,000 grant per registered banking scope.
-- No API or runtime direct writes of balances. No grant for demo scopes.
ALTER TABLE bank.journal_entry DROP CONSTRAINT journal_entry_operation_type_check;
ALTER TABLE bank.journal_entry ADD CONSTRAINT journal_entry_operation_type_check
    CHECK (operation_type IN ('OPENING_FUNDING','INTERNAL_TRANSFER','REVERSAL','SIMULATION_FUNDING'));

CREATE TABLE bank.simulation_funding (
    scope_id uuid PRIMARY KEY REFERENCES bank.banking_scope(id),
    id uuid NOT NULL UNIQUE,
    account_id uuid NOT NULL,
    journal_id uuid NOT NULL UNIQUE,
    amount_minor bigint NOT NULL CHECK (amount_minor=1000000),
    currency char(3) NOT NULL DEFAULT 'EUR' CHECK (currency='EUR'),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT simulation_funding_account_fk FOREIGN KEY (scope_id,account_id) REFERENCES bank.bank_account(scope_id,id),
    CONSTRAINT simulation_funding_journal_fk FOREIGN KEY (scope_id,journal_id) REFERENCES bank.journal_entry(scope_id,id)
);
REVOKE ALL ON bank.simulation_funding FROM PUBLIC,wjbank_app;
CREATE TRIGGER simulation_funding_no_update_delete BEFORE UPDATE OR DELETE ON bank.simulation_funding
    FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER simulation_funding_no_truncate BEFORE TRUNCATE ON bank.simulation_funding
    FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();

-- The associated journal must contain exactly one clearing debit and one
-- customer liability credit, both equal to the fixed simulated grant.
CREATE FUNCTION bank.assert_simulation_funding_shape(p_journal uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE f bank.simulation_funding%ROWTYPE;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM bank.journal_entry j WHERE j.id=p_journal AND j.operation_type='SIMULATION_FUNDING') THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_SIMULATION_FUNDING_SHAPE_INVALID';
    END IF;
    SELECT * INTO f FROM bank.simulation_funding x WHERE x.journal_id=p_journal;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_SIMULATION_FUNDING_UNLINKED';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM bank.banking_scope s JOIN bank.registered_identity i ON i.scope_id=s.id
                   WHERE s.id=f.scope_id AND s.kind='REGISTERED')
       OR NOT EXISTS (SELECT 1 FROM bank.primary_account m WHERE m.scope_id=f.scope_id AND m.account_id=f.account_id)
       OR NOT EXISTS (SELECT 1 FROM bank.journal_entry j WHERE j.id=f.journal_id
           AND j.scope_id=f.scope_id AND j.created_xid=pg_current_xact_id()
           AND j.operation_key='simulation:funding:v1')
       OR (SELECT count(*) FROM bank.journal_posting p WHERE p.journal_entry_id=f.journal_id)<>2
       OR (SELECT count(*) FROM bank.journal_posting p JOIN bank.ledger_account l
           ON l.scope_id=p.scope_id AND l.id=p.ledger_account_id
           WHERE p.journal_entry_id=f.journal_id AND p.scope_id=f.scope_id AND p.amount_minor=f.amount_minor
             AND p.side='DEBIT' AND l.kind='FUNDING_CLEARING')<>1
       OR (SELECT count(*) FROM bank.journal_posting p JOIN bank.ledger_account l
           ON l.scope_id=p.scope_id AND l.id=p.ledger_account_id
           WHERE p.journal_entry_id=f.journal_id AND p.scope_id=f.scope_id AND p.amount_minor=f.amount_minor
             AND p.side='CREDIT' AND l.kind='CUSTOMER_LIABILITY' AND l.bank_account_id=f.account_id)<>1 THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_SIMULATION_FUNDING_SHAPE_INVALID';
    END IF;
END;
$$;
CREATE FUNCTION bank.check_simulation_funding_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN
    PERFORM bank.assert_simulation_funding_shape(NEW.journal_id);
    RETURN NEW;
END;
$$;
CREATE FUNCTION bank.check_simulation_funding_journal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN
    IF NEW.operation_type='SIMULATION_FUNDING' THEN
        PERFORM bank.assert_simulation_funding_shape(NEW.id);
    END IF;
    RETURN NEW;
END;
$$;
CREATE FUNCTION bank.check_simulation_funding_posting() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM bank.journal_entry j WHERE j.id=NEW.journal_entry_id AND j.operation_type='SIMULATION_FUNDING') THEN
        PERFORM bank.assert_simulation_funding_shape(NEW.journal_entry_id);
    END IF;
    RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER simulation_funding_must_match AFTER INSERT ON bank.simulation_funding
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_simulation_funding_row();
CREATE CONSTRAINT TRIGGER simulation_funding_journal_must_link AFTER INSERT ON bank.journal_entry
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_simulation_funding_journal();
CREATE CONSTRAINT TRIGGER simulation_funding_posting_must_match AFTER INSERT ON bank.journal_posting
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_simulation_funding_posting();
REVOKE ALL ON FUNCTION bank.assert_simulation_funding_shape(uuid),bank.check_simulation_funding_row(),
    bank.check_simulation_funding_journal(),bank.check_simulation_funding_posting() FROM PUBLIC,wjbank_app;

CREATE FUNCTION bank.read_simulation_funding(p_scope uuid)
RETURNS TABLE(result_code text,funding_id uuid,amount_minor text,recorded_at timestamptz,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE f bank.simulation_funding%ROWTYPE; v_status text;
BEGIN
    replayed := false;
    IF NOT EXISTS (SELECT 1 FROM bank.banking_scope s JOIN bank.registered_identity i ON i.scope_id=s.id
                   WHERE s.id=p_scope AND s.kind='REGISTERED' AND i.enabled) THEN
        result_code:='SCOPE_INACTIVE'; RETURN NEXT; RETURN;
    END IF;
    SELECT * INTO f FROM bank.simulation_funding x WHERE x.scope_id=p_scope;
    IF FOUND THEN
        result_code:='CLAIMED'; funding_id:=f.id; amount_minor:=f.amount_minor::text; recorded_at:=f.recorded_at;
        RETURN NEXT; RETURN;
    END IF;
    SELECT a.status INTO v_status FROM bank.primary_account m JOIN bank.bank_account a ON a.scope_id=m.scope_id AND a.id=m.account_id
    WHERE m.scope_id=p_scope;
    IF NOT FOUND THEN result_code:='ACCOUNT_NOT_OPEN'; RETURN NEXT; RETURN; END IF;
    IF v_status<>'ACTIVE' THEN result_code:='ACCOUNT_UNAVAILABLE'; RETURN NEXT; RETURN; END IF;
    result_code:='AVAILABLE'; amount_minor:='1000000'; RETURN NEXT;
END;
$$;

CREATE FUNCTION bank.claim_simulation_funding(p_scope uuid)
RETURNS TABLE(result_code text,funding_id uuid,amount_minor text,recorded_at timestamptz,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE
    v_grant constant bigint := 1000000;
    v_account uuid;
    v_customer uuid;
    v_clearing uuid;
    v_journal uuid:=gen_random_uuid();
    v_id uuid:=gen_random_uuid();
    f bank.simulation_funding%ROWTYPE;
BEGIN
    replayed:=false;
    IF current_setting('transaction_isolation')<>'read committed' THEN
        RAISE EXCEPTION USING ERRCODE='25000',MESSAGE='WJBANK_SIMULATION_REQUIRES_READ_COMMITTED';
    END IF;
    -- The same scope lock protocol used by V7 serializes credits and debits.
    PERFORM s.id FROM bank.banking_scope s WHERE s.id=p_scope AND s.kind='REGISTERED' FOR UPDATE;
    IF NOT FOUND THEN result_code:='SCOPE_INACTIVE'; RETURN NEXT; RETURN; END IF;
    PERFORM i.scope_id FROM bank.registered_identity i WHERE i.scope_id=p_scope AND i.enabled FOR SHARE;
    IF NOT FOUND THEN result_code:='SCOPE_INACTIVE'; RETURN NEXT; RETURN; END IF;
    SELECT * INTO f FROM bank.simulation_funding x WHERE x.scope_id=p_scope;
    IF FOUND THEN
        result_code:='CLAIMED'; funding_id:=f.id; amount_minor:=f.amount_minor::text; recorded_at:=f.recorded_at;
        replayed:=true; RETURN NEXT; RETURN;
    END IF;
    SELECT a.id,l.id INTO v_account,v_customer
    FROM bank.primary_account m JOIN bank.bank_account a ON a.scope_id=m.scope_id AND a.id=m.account_id
    JOIN bank.ledger_account l ON l.scope_id=a.scope_id AND l.bank_account_id=a.id AND l.kind='CUSTOMER_LIABILITY'
    WHERE m.scope_id=p_scope AND a.status='ACTIVE' FOR SHARE OF a;
    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM bank.primary_account m WHERE m.scope_id=p_scope) THEN
            result_code:='ACCOUNT_UNAVAILABLE';
        ELSE result_code:='ACCOUNT_NOT_OPEN'; END IF;
        RETURN NEXT; RETURN;
    END IF;

    INSERT INTO bank.ledger_account(id,scope_id,kind)
    VALUES(gen_random_uuid(),p_scope,'FUNDING_CLEARING')
    ON CONFLICT (scope_id) WHERE kind='FUNDING_CLEARING' DO NOTHING;
    SELECT l.id INTO STRICT v_clearing FROM bank.ledger_account l WHERE l.scope_id=p_scope AND l.kind='FUNDING_CLEARING';
    INSERT INTO bank.journal_entry(id,scope_id,operation_key,operation_type)
    VALUES(v_journal,p_scope,'simulation:funding:v1','SIMULATION_FUNDING');
    INSERT INTO bank.journal_posting(id,scope_id,journal_entry_id,ledger_account_id,side,amount_minor)
    VALUES(gen_random_uuid(),p_scope,v_journal,v_clearing,'DEBIT',v_grant),
          (gen_random_uuid(),p_scope,v_journal,v_customer,'CREDIT',v_grant);
    INSERT INTO bank.simulation_funding AS sf(scope_id,id,account_id,journal_id,amount_minor)
    VALUES(p_scope,v_id,v_account,v_journal,v_grant) RETURNING sf.recorded_at INTO recorded_at;
    result_code:='CLAIMED'; funding_id:=v_id; amount_minor:=v_grant::text; RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION bank.read_simulation_funding(uuid),bank.claim_simulation_funding(uuid) FROM PUBLIC,wjbank_app;
GRANT EXECUTE ON FUNCTION bank.read_simulation_funding(uuid),bank.claim_simulation_funding(uuid) TO wjbank_app;
