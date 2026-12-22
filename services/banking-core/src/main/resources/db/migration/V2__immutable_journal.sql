-- Journal and postings are append-only. Amounts are exact EUR minor units.
CREATE TABLE bank.journal_entry (
    id uuid PRIMARY KEY,
    scope_id uuid NOT NULL REFERENCES bank.banking_scope(id),
    operation_key text NOT NULL CHECK (length(operation_key) BETWEEN 1 AND 128),
    operation_type text NOT NULL CHECK (operation_type IN ('OPENING_FUNDING','INTERNAL_TRANSFER','REVERSAL')),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    created_xid xid8 NOT NULL,
    CONSTRAINT journal_scope_id_unique UNIQUE (scope_id, id),
    CONSTRAINT journal_operation_key_unique UNIQUE (scope_id, operation_key)
);

CREATE TABLE bank.journal_posting (
    id uuid PRIMARY KEY,
    scope_id uuid NOT NULL,
    journal_entry_id uuid NOT NULL,
    ledger_account_id uuid NOT NULL,
    side text NOT NULL CHECK (side IN ('DEBIT','CREDIT')),
    amount_minor bigint NOT NULL CHECK (amount_minor > 0),
    CONSTRAINT posting_journal_fk FOREIGN KEY (scope_id, journal_entry_id)
        REFERENCES bank.journal_entry(scope_id, id),
    CONSTRAINT posting_ledger_fk FOREIGN KEY (scope_id, ledger_account_id)
        REFERENCES bank.ledger_account(scope_id, id)
);
CREATE INDEX posting_journal_idx ON bank.journal_posting(scope_id, journal_entry_id);
CREATE INDEX posting_ledger_idx ON bank.journal_posting(scope_id, ledger_account_id);

CREATE FUNCTION bank.set_journal_transaction() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bank AS $$
BEGIN
    NEW.created_xid := pg_current_xact_id();
    RETURN NEW;
END;
$$;
CREATE TRIGGER journal_assign_transaction
BEFORE INSERT ON bank.journal_entry FOR EACH ROW
EXECUTE FUNCTION bank.set_journal_transaction();

CREATE FUNCTION bank.assert_posting_in_original_transaction() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bank AS $$
DECLARE original_xid xid8;
BEGIN
    SELECT created_xid INTO original_xid FROM bank.journal_entry
    WHERE scope_id = NEW.scope_id AND id = NEW.journal_entry_id;
    IF original_xid IS NULL OR original_xid <> pg_current_xact_id() THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'WJBANK_LEDGER_ENTRY_CLOSED';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER posting_entry_open_transaction
BEFORE INSERT ON bank.journal_posting FOR EACH ROW
EXECUTE FUNCTION bank.assert_posting_in_original_transaction();

CREATE FUNCTION bank.assert_journal_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bank AS $$
DECLARE
    posting_count bigint;
    distinct_accounts bigint;
    debit_total numeric;
    credit_total numeric;
BEGIN
    SELECT count(*), count(DISTINCT ledger_account_id),
           COALESCE(sum(amount_minor) FILTER (WHERE side = 'DEBIT'), 0),
           COALESCE(sum(amount_minor) FILTER (WHERE side = 'CREDIT'), 0)
    INTO posting_count, distinct_accounts, debit_total, credit_total
    FROM bank.journal_posting WHERE scope_id = NEW.scope_id AND journal_entry_id = NEW.id;
    IF posting_count < 2 OR distinct_accounts < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'WJBANK_LEDGER_UNBALANCED';
    END IF;
    RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER journal_must_balance
AFTER INSERT ON bank.journal_entry
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION bank.assert_journal_balanced();

CREATE FUNCTION bank.reject_ledger_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, bank AS $$
BEGIN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'WJBANK_LEDGER_IMMUTABLE';
END;
$$;
CREATE TRIGGER journal_no_update_delete BEFORE UPDATE OR DELETE ON bank.journal_entry
FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER posting_no_update_delete BEFORE UPDATE OR DELETE ON bank.journal_posting
FOR EACH ROW EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER journal_no_truncate BEFORE TRUNCATE ON bank.journal_entry
FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();
CREATE TRIGGER posting_no_truncate BEFORE TRUNCATE ON bank.journal_posting
FOR EACH STATEMENT EXECUTE FUNCTION bank.reject_ledger_mutation();

REVOKE ALL ON bank.journal_entry, bank.journal_posting FROM PUBLIC, wjbank_app;
REVOKE ALL ON FUNCTION bank.set_journal_transaction(), bank.assert_posting_in_original_transaction(),
    bank.assert_journal_balanced(), bank.reject_ledger_mutation() FROM PUBLIC, wjbank_app;
