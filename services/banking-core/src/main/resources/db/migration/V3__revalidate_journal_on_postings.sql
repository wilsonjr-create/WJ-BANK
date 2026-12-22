-- V1 and V2 are immutable migration history. Close the early-constraint-check
-- gap by scheduling a balance check on every posting INSERT as well.
-- Existing financial rows are never rewritten by this migration.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM bank.journal_entry AS j
        LEFT JOIN bank.journal_posting AS p
          ON p.scope_id = j.scope_id AND p.journal_entry_id = j.id
        GROUP BY j.scope_id, j.id
        HAVING count(p.id) < 2
            OR count(DISTINCT p.ledger_account_id) < 2
            OR COALESCE(sum(p.amount_minor) FILTER (WHERE p.side = 'DEBIT'), 0) <= 0
            OR COALESCE(sum(p.amount_minor) FILTER (WHERE p.side = 'DEBIT'), 0)
                <> COALESCE(sum(p.amount_minor) FILTER (WHERE p.side = 'CREDIT'), 0)
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'WJBANK_EXISTING_LEDGER_UNBALANCED';
    END IF;
END;
$$;

CREATE FUNCTION bank.assert_journal_balanced_on_posting() RETURNS trigger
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
    FROM bank.journal_posting
    WHERE scope_id = NEW.scope_id AND journal_entry_id = NEW.journal_entry_id;

    IF posting_count < 2 OR distinct_accounts < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'WJBANK_LEDGER_UNBALANCED';
    END IF;
    RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER posting_must_balance
AFTER INSERT ON bank.journal_posting
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION bank.assert_journal_balanced_on_posting();

REVOKE ALL ON FUNCTION bank.assert_journal_balanced_on_posting() FROM PUBLIC, wjbank_app;
