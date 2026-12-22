-- All transfers are synthetic and between registered primary EUR accounts.
-- Each customer owns a separate, balanced journal; both legs commit together.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM bank.journal_entry WHERE operation_type='INTERNAL_TRANSFER') THEN
        RAISE EXCEPTION 'WJBANK_EXISTING_TRANSFER_REQUIRES_RECONCILIATION';
    END IF;
END;
$$;

ALTER TABLE bank.ledger_account DROP CONSTRAINT ledger_account_kind_check;
ALTER TABLE bank.ledger_account ADD CONSTRAINT ledger_account_kind_check
    CHECK (kind IN ('CUSTOMER_LIABILITY','FUNDING_CLEARING','SUSPENSE','TRANSFER_CLEARING'));
ALTER TABLE bank.ledger_account DROP CONSTRAINT ledger_account_mapping_check;
ALTER TABLE bank.ledger_account ADD CONSTRAINT ledger_account_mapping_check CHECK (
    (kind='CUSTOMER_LIABILITY' AND bank_account_id IS NOT NULL) OR
    (kind IN ('FUNDING_CLEARING','SUSPENSE','TRANSFER_CLEARING') AND bank_account_id IS NULL)
);
CREATE UNIQUE INDEX ledger_transfer_per_scope_idx ON bank.ledger_account(scope_id)
    WHERE kind='TRANSFER_CLEARING';

CREATE TABLE bank.internal_transfer (
    id uuid PRIMARY KEY,
    sender_scope_id uuid NOT NULL,
    recipient_scope_id uuid NOT NULL,
    sender_account_id uuid NOT NULL,
    recipient_account_id uuid NOT NULL,
    sender_ref text NOT NULL CHECK (sender_ref ~ '^WJ-SIM-[A-Z0-9-]{8,64}$'),
    recipient_ref text NOT NULL CHECK (recipient_ref ~ '^WJ-SIM-[A-Z0-9-]{8,64}$'),
    idempotency_key uuid NOT NULL,
    amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 100000000),
    currency char(3) NOT NULL DEFAULT 'EUR' CHECK (currency='EUR'),
    sender_journal_id uuid NOT NULL UNIQUE,
    recipient_journal_id uuid NOT NULL UNIQUE,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT transfer_distinct_scopes CHECK (sender_scope_id <> recipient_scope_id),
    CONSTRAINT transfer_distinct_journals CHECK (sender_journal_id <> recipient_journal_id),
    CONSTRAINT transfer_sender_key UNIQUE (sender_scope_id,idempotency_key),
    CONSTRAINT transfer_sender_account_fk FOREIGN KEY (sender_scope_id,sender_account_id) REFERENCES bank.bank_account(scope_id,id),
    CONSTRAINT transfer_recipient_account_fk FOREIGN KEY (recipient_scope_id,recipient_account_id) REFERENCES bank.bank_account(scope_id,id),
    CONSTRAINT transfer_sender_journal_fk FOREIGN KEY (sender_scope_id,sender_journal_id) REFERENCES bank.journal_entry(scope_id,id),
    CONSTRAINT transfer_recipient_journal_fk FOREIGN KEY (recipient_scope_id,recipient_journal_id) REFERENCES bank.journal_entry(scope_id,id)
);
REVOKE ALL ON bank.internal_transfer FROM PUBLIC,wjbank_app;
CREATE TRIGGER transfer_no_update_delete BEFORE UPDATE OR DELETE ON bank.internal_transfer
    FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER transfer_no_truncate BEFORE TRUNCATE ON bank.internal_transfer
    FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();

-- Validate both linked journals and their exact four postings. Recheck when
-- a posting is appended, even if the transfer constraint was made immediate.
CREATE FUNCTION bank.assert_transfer_shape(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp
AS $$
DECLARE t bank.internal_transfer%ROWTYPE;
BEGIN
    SELECT * INTO STRICT t FROM bank.internal_transfer x WHERE x.id=p_id;
    IF (SELECT count(*) FROM bank.banking_scope s WHERE s.id IN (t.sender_scope_id,t.recipient_scope_id) AND s.kind='REGISTERED') <> 2
       OR (SELECT count(*) FROM bank.journal_entry j
           WHERE j.id IN (t.sender_journal_id,t.recipient_journal_id)
             AND j.operation_type='INTERNAL_TRANSFER' AND j.created_xid=pg_current_xact_id()) <> 2
       OR (SELECT count(*) FROM bank.internal_transfer x
           WHERE x.sender_journal_id IN (t.sender_journal_id,t.recipient_journal_id)
              OR x.recipient_journal_id IN (t.sender_journal_id,t.recipient_journal_id)) <> 1
       OR (SELECT count(*) FROM bank.journal_posting p WHERE p.journal_entry_id=t.sender_journal_id) <> 2
       OR (SELECT count(*) FROM bank.journal_posting p WHERE p.journal_entry_id=t.recipient_journal_id) <> 2
       OR (SELECT count(*) FROM bank.journal_posting p JOIN bank.ledger_account l
           ON l.scope_id=p.scope_id AND l.id=p.ledger_account_id
           WHERE p.amount_minor=t.amount_minor AND (
               (p.journal_entry_id=t.sender_journal_id AND p.side='DEBIT' AND l.kind='CUSTOMER_LIABILITY' AND l.bank_account_id=t.sender_account_id)
               OR (p.journal_entry_id=t.sender_journal_id AND p.side='CREDIT' AND l.kind='TRANSFER_CLEARING')
               OR (p.journal_entry_id=t.recipient_journal_id AND p.side='DEBIT' AND l.kind='TRANSFER_CLEARING')
               OR (p.journal_entry_id=t.recipient_journal_id AND p.side='CREDIT' AND l.kind='CUSTOMER_LIABILITY' AND l.bank_account_id=t.recipient_account_id)
           )) <> 4
       OR NOT EXISTS (
           SELECT 1 FROM bank.journal_posting p JOIN bank.ledger_account l
           ON l.scope_id=p.scope_id AND l.id=p.ledger_account_id
           WHERE p.journal_entry_id=t.sender_journal_id AND p.side='DEBIT' AND l.kind='CUSTOMER_LIABILITY' AND l.bank_account_id=t.sender_account_id
       )
       OR NOT EXISTS (
           SELECT 1 FROM bank.journal_posting p JOIN bank.ledger_account l
           ON l.scope_id=p.scope_id AND l.id=p.ledger_account_id
           WHERE p.journal_entry_id=t.recipient_journal_id AND p.side='CREDIT' AND l.kind='CUSTOMER_LIABILITY' AND l.bank_account_id=t.recipient_account_id
       ) THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='WJBANK_TRANSFER_SHAPE_INVALID';
    END IF;
END;
$$;
CREATE FUNCTION bank.check_transfer_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN
    PERFORM bank.assert_transfer_shape(NEW.id);
    RETURN NEW;
END;
$$;
CREATE FUNCTION bank.check_transfer_journal(p_journal uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
DECLARE t_id uuid; n bigint;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM bank.journal_entry j WHERE j.id=p_journal AND j.operation_type='INTERNAL_TRANSFER') THEN
        RETURN;
    END IF;
    SELECT count(*) INTO n FROM bank.internal_transfer t
    WHERE t.sender_journal_id=p_journal OR t.recipient_journal_id=p_journal;
    IF n<>1 THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='WJBANK_TRANSFER_JOURNAL_UNLINKED';
    END IF;
    SELECT t.id INTO STRICT t_id FROM bank.internal_transfer t
    WHERE t.sender_journal_id=p_journal OR t.recipient_journal_id=p_journal;
    PERFORM bank.assert_transfer_shape(t_id);
END;
$$;
CREATE FUNCTION bank.check_transfer_journal_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN
    IF NEW.operation_type='INTERNAL_TRANSFER' THEN PERFORM bank.check_transfer_journal(NEW.id); END IF;
    RETURN NEW;
END;
$$;
CREATE FUNCTION bank.check_transfer_posting_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
BEGIN
    PERFORM bank.check_transfer_journal(NEW.journal_entry_id);
    RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER transfer_must_match AFTER INSERT ON bank.internal_transfer
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_transfer_row();
CREATE CONSTRAINT TRIGGER transfer_journal_must_link AFTER INSERT ON bank.journal_entry
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_transfer_journal_insert();
CREATE CONSTRAINT TRIGGER transfer_posting_must_match AFTER INSERT ON bank.journal_posting
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bank.check_transfer_posting_insert();
REVOKE ALL ON FUNCTION bank.assert_transfer_shape(uuid),bank.check_transfer_row(),
    bank.check_transfer_journal(uuid),bank.check_transfer_journal_insert(),bank.check_transfer_posting_insert() FROM PUBLIC,wjbank_app;

-- Only callable by the trusted service. Sender is derived from the session.
-- WJ-SIM reference locates the recipient but never grants access to their data.
CREATE FUNCTION bank.execute_internal_transfer(p_sender uuid,p_recipient_ref text,p_amount bigint,p_key uuid)
RETURNS TABLE(result_code text,transfer_id uuid,recipient_ref text,amount_minor text,recorded_at timestamptz,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp
AS $$
DECLARE
    v_recipient uuid;
    v_sender_account uuid;
    v_recipient_account uuid;
    v_sender_ref text;
    v_sender_customer uuid;
    v_recipient_customer uuid;
    v_sender_clearing uuid;
    v_recipient_clearing uuid;
    v_sj uuid := gen_random_uuid();
    v_rj uuid := gen_random_uuid();
    v_id uuid := gen_random_uuid();
    v_balance numeric;
    v_prior bank.internal_transfer%ROWTYPE;
BEGIN
    replayed := false;
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION USING ERRCODE='25000',MESSAGE='WJBANK_TRANSFER_REQUIRES_READ_COMMITTED';
    END IF;
    IF p_key IS NULL OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 100000000
       OR p_recipient_ref IS NULL OR p_recipient_ref !~ '^WJ-SIM-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$' THEN
        result_code := 'INVALID_TRANSFER'; RETURN NEXT; RETURN;
    END IF;

    -- Resolve the destination before locking, then lock all involved scopes in
    -- ascending UUID order. Re-read the account and authorization under locks.
    SELECT a.scope_id INTO v_recipient FROM bank.bank_account a
    JOIN bank.primary_account m ON m.scope_id=a.scope_id AND m.account_id=a.id
    WHERE a.public_ref=p_recipient_ref;
    PERFORM s.id FROM bank.banking_scope s
      WHERE s.id=p_sender OR s.id=v_recipient ORDER BY s.id FOR UPDATE;
    PERFORM i.scope_id FROM bank.registered_identity i JOIN bank.banking_scope s ON s.id=i.scope_id
      WHERE i.scope_id=p_sender AND s.kind='REGISTERED' AND i.enabled FOR SHARE OF i;
    IF NOT FOUND THEN result_code := 'SENDER_INACTIVE'; RETURN NEXT; RETURN; END IF;

    SELECT * INTO v_prior FROM bank.internal_transfer t
    WHERE t.sender_scope_id=p_sender AND t.idempotency_key=p_key;
    IF FOUND THEN
        IF v_prior.recipient_ref<>p_recipient_ref OR v_prior.amount_minor<>p_amount THEN
            result_code := 'IDEMPOTENCY_CONFLICT'; RETURN NEXT; RETURN;
        END IF;
        result_code := 'COMPLETED'; transfer_id := v_prior.id;
        recipient_ref := v_prior.recipient_ref; amount_minor := v_prior.amount_minor::text;
        recorded_at := v_prior.recorded_at; replayed := true; RETURN NEXT; RETURN;
    END IF;

    SELECT a.id,a.public_ref,l.id INTO v_sender_account,v_sender_ref,v_sender_customer
    FROM bank.primary_account m JOIN bank.bank_account a ON a.scope_id=m.scope_id AND a.id=m.account_id
    JOIN bank.ledger_account l ON l.scope_id=a.scope_id AND l.bank_account_id=a.id AND l.kind='CUSTOMER_LIABILITY'
    WHERE m.scope_id=p_sender AND a.status='ACTIVE' FOR SHARE OF a;
    IF NOT FOUND THEN result_code := 'SENDER_ACCOUNT_UNAVAILABLE'; RETURN NEXT; RETURN; END IF;
    IF v_recipient=p_sender THEN result_code := 'SELF_TRANSFER'; RETURN NEXT; RETURN; END IF;
    IF v_recipient IS NULL THEN result_code := 'RECIPIENT_UNAVAILABLE'; RETURN NEXT; RETURN; END IF;
    SELECT a.id,l.id INTO v_recipient_account,v_recipient_customer
    FROM bank.primary_account m JOIN bank.bank_account a ON a.scope_id=m.scope_id AND a.id=m.account_id
    JOIN bank.ledger_account l ON l.scope_id=a.scope_id AND l.bank_account_id=a.id AND l.kind='CUSTOMER_LIABILITY'
    JOIN bank.banking_scope s ON s.id=a.scope_id AND s.kind='REGISTERED'
    JOIN bank.registered_identity i ON i.scope_id=s.id AND i.enabled
    WHERE m.scope_id=v_recipient AND a.public_ref=p_recipient_ref AND a.status='ACTIVE'
    FOR SHARE OF a,i;
    IF NOT FOUND THEN result_code := 'RECIPIENT_UNAVAILABLE'; RETURN NEXT; RETURN; END IF;

    -- With both scopes locked, a competing supported debit cannot observe
    -- this customer's pre-transfer balance and spend it again.
    SELECT COALESCE(sum(CASE p.side WHEN 'CREDIT' THEN p.amount_minor::numeric ELSE -p.amount_minor::numeric END),0)
      INTO v_balance FROM bank.journal_posting p WHERE p.scope_id=p_sender AND p.ledger_account_id=v_sender_customer;
    IF v_balance<p_amount THEN result_code := 'INSUFFICIENT_FUNDS'; RETURN NEXT; RETURN; END IF;

    INSERT INTO bank.ledger_account(id,scope_id,kind)
    VALUES (gen_random_uuid(),p_sender,'TRANSFER_CLEARING'),(gen_random_uuid(),v_recipient,'TRANSFER_CLEARING')
    ON CONFLICT (scope_id) WHERE kind='TRANSFER_CLEARING' DO NOTHING;
    SELECT l.id INTO STRICT v_sender_clearing FROM bank.ledger_account l WHERE l.scope_id=p_sender AND l.kind='TRANSFER_CLEARING';
    SELECT l.id INTO STRICT v_recipient_clearing FROM bank.ledger_account l WHERE l.scope_id=v_recipient AND l.kind='TRANSFER_CLEARING';

    INSERT INTO bank.journal_entry(id,scope_id,operation_key,operation_type)
    VALUES (v_sj,p_sender,'transfer:'||v_id::text,'INTERNAL_TRANSFER'),
           (v_rj,v_recipient,'transfer:'||v_id::text,'INTERNAL_TRANSFER');
    INSERT INTO bank.journal_posting(id,scope_id,journal_entry_id,ledger_account_id,side,amount_minor)
    VALUES (gen_random_uuid(),p_sender,v_sj,v_sender_customer,'DEBIT',p_amount),
           (gen_random_uuid(),p_sender,v_sj,v_sender_clearing,'CREDIT',p_amount),
           (gen_random_uuid(),v_recipient,v_rj,v_recipient_clearing,'DEBIT',p_amount),
           (gen_random_uuid(),v_recipient,v_rj,v_recipient_customer,'CREDIT',p_amount);
    INSERT INTO bank.internal_transfer AS tr(id,sender_scope_id,recipient_scope_id,sender_account_id,recipient_account_id,
        sender_ref,recipient_ref,idempotency_key,amount_minor,sender_journal_id,recipient_journal_id)
    VALUES(v_id,p_sender,v_recipient,v_sender_account,v_recipient_account,v_sender_ref,p_recipient_ref,p_key,p_amount,v_sj,v_rj)
    RETURNING tr.recorded_at INTO recorded_at;

    result_code := 'COMPLETED'; transfer_id := v_id; recipient_ref := p_recipient_ref;
    amount_minor := p_amount::text; RETURN NEXT;
END;
$$;

-- Read-only bounded statement; scope is independently authorized again.
CREATE FUNCTION bank.read_primary_statement(p_scope uuid)
RETURNS TABLE(journal_id uuid,operation_type text,amount_minor numeric,recorded_at timestamptz,transfer_id uuid,counterpart_ref text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,bank,pg_temp AS $$
    SELECT j.id,j.operation_type,
           sum(CASE p.side WHEN 'CREDIT' THEN p.amount_minor::numeric ELSE -p.amount_minor::numeric END),
           j.recorded_at,t.id,CASE WHEN t.sender_scope_id=p_scope THEN t.recipient_ref
                                  WHEN t.recipient_scope_id=p_scope THEN t.sender_ref ELSE NULL END
    FROM bank.read_primary_account(p_scope) a
    JOIN bank.ledger_account l ON l.scope_id=p_scope AND l.bank_account_id=a.account_id
    JOIN bank.journal_posting p ON p.scope_id=l.scope_id AND p.ledger_account_id=l.id
    JOIN bank.journal_entry j ON j.scope_id=p.scope_id AND j.id=p.journal_entry_id
    LEFT JOIN bank.internal_transfer t ON (t.sender_scope_id=p_scope AND t.sender_journal_id=j.id)
                                       OR (t.recipient_scope_id=p_scope AND t.recipient_journal_id=j.id)
    GROUP BY j.id,j.operation_type,j.recorded_at,t.id,t.sender_scope_id,t.recipient_scope_id,t.recipient_ref,t.sender_ref
    ORDER BY j.recorded_at DESC,j.id DESC LIMIT 50;
$$;
REVOKE ALL ON FUNCTION bank.execute_internal_transfer(uuid,text,bigint,uuid),bank.read_primary_statement(uuid) FROM PUBLIC,wjbank_app;
GRANT EXECUTE ON FUNCTION bank.execute_internal_transfer(uuid,text,bigint,uuid),bank.read_primary_statement(uuid) TO wjbank_app;
