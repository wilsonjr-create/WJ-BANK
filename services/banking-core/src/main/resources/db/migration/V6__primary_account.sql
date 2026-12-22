-- One primary current account per scope, without restricting future products.
CREATE TABLE bank.primary_account (
    scope_id uuid PRIMARY KEY REFERENCES bank.banking_scope(id),
    account_id uuid NOT NULL UNIQUE,
    CONSTRAINT primary_account_scope_fk FOREIGN KEY (scope_id, account_id)
        REFERENCES bank.bank_account(scope_id, id)
);
REVOKE ALL ON bank.primary_account FROM PUBLIC, wjbank_app;

-- No row means an inactive/unknown identity. A row with a null account_id
-- means an active identity that has not opened its primary account.
-- Balance is the credit-minus-debit sum of the customer liability ledger.
CREATE FUNCTION bank.read_primary_account(p_scope uuid)
RETURNS TABLE(account_id uuid, public_ref text, currency text, status text, balance_minor numeric)
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, bank, pg_temp
AS $$
    SELECT a.id, a.public_ref, a.currency::text, a.status,
           CASE WHEN a.id IS NULL THEN NULL ELSE COALESCE((
               SELECT sum(CASE p.side WHEN 'CREDIT' THEN p.amount_minor::numeric
                                ELSE -p.amount_minor::numeric END)
               FROM bank.journal_posting p
               WHERE p.scope_id = s.id AND p.ledger_account_id = l.id
           ), 0) END
    FROM bank.banking_scope s
    LEFT JOIN bank.primary_account m ON m.scope_id = s.id
    LEFT JOIN bank.bank_account a ON a.scope_id = s.id AND a.id = m.account_id
    LEFT JOIN bank.ledger_account l ON l.scope_id = s.id AND l.bank_account_id = a.id
    WHERE s.id = p_scope AND (
        (s.kind = 'DEMO' AND s.expires_at > statement_timestamp())
        OR (s.kind = 'REGISTERED' AND EXISTS (
            SELECT 1 FROM bank.registered_identity i WHERE i.scope_id = s.id AND i.enabled
        ))
    );
$$;

-- Opening, mapping, and synthetic demo funding are one atomic operation.
-- Serialize opening requests for the same scope. Registered accounts start
-- at zero; a demo receives exactly 2,485,090 synthetic EUR cents once.
CREATE FUNCTION bank.ensure_primary_account(p_scope uuid)
RETURNS TABLE(account_id uuid, public_ref text, currency text, status text, balance_minor numeric)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, bank, pg_temp
AS $$
DECLARE
    scope_kind text;
    scope_expiry timestamptz;
    new_account uuid;
    customer_ledger uuid;
    clearing_ledger uuid;
    opening_entry uuid;
    demo_minor constant bigint := 2485090;
BEGIN
    SELECT s.kind, s.expires_at INTO scope_kind, scope_expiry
    FROM bank.banking_scope s WHERE s.id = p_scope FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;
    IF scope_kind = 'DEMO' AND scope_expiry <= statement_timestamp() THEN RETURN; END IF;
    IF scope_kind = 'REGISTERED' THEN
        PERFORM 1 FROM bank.registered_identity i WHERE i.scope_id = p_scope AND i.enabled FOR SHARE;
        IF NOT FOUND THEN RETURN; END IF;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM bank.primary_account m WHERE m.scope_id = p_scope) THEN
        new_account := pg_catalog.gen_random_uuid();
        customer_ledger := pg_catalog.gen_random_uuid();

        INSERT INTO bank.bank_account(id, scope_id, public_ref)
        VALUES (new_account, p_scope, 'WJ-SIM-' || upper(new_account::text));

        INSERT INTO bank.ledger_account(id, scope_id, bank_account_id, kind)
        VALUES (customer_ledger, p_scope, new_account, 'CUSTOMER_LIABILITY');

        INSERT INTO bank.primary_account(scope_id, account_id)
        VALUES (p_scope, new_account);

        IF scope_kind = 'DEMO' THEN
            INSERT INTO bank.ledger_account(id, scope_id, kind)
            VALUES (pg_catalog.gen_random_uuid(), p_scope, 'FUNDING_CLEARING')
            ON CONFLICT (scope_id) WHERE kind = 'FUNDING_CLEARING' DO NOTHING;
            SELECT l.id INTO STRICT clearing_ledger FROM bank.ledger_account l
            WHERE l.scope_id = p_scope AND l.kind = 'FUNDING_CLEARING';

            opening_entry := pg_catalog.gen_random_uuid();
            INSERT INTO bank.journal_entry(id, scope_id, operation_key, operation_type)
            VALUES (opening_entry, p_scope, 'account:opening:primary', 'OPENING_FUNDING');
            INSERT INTO bank.journal_posting(id, scope_id, journal_entry_id, ledger_account_id, side, amount_minor)
            VALUES
              (pg_catalog.gen_random_uuid(), p_scope, opening_entry, clearing_ledger, 'DEBIT', demo_minor),
              (pg_catalog.gen_random_uuid(), p_scope, opening_entry, customer_ledger, 'CREDIT', demo_minor);
        END IF;
    END IF;

    RETURN QUERY SELECT r.account_id, r.public_ref, r.currency, r.status, r.balance_minor
    FROM bank.read_primary_account(p_scope) r;
END;
$$;

REVOKE ALL ON FUNCTION bank.read_primary_account(uuid), bank.ensure_primary_account(uuid) FROM PUBLIC, wjbank_app;
GRANT EXECUTE ON FUNCTION bank.read_primary_account(uuid), bank.ensure_primary_account(uuid) TO wjbank_app;

-- Deferred balance triggers may run at transaction commit after the opening
-- function has returned to the restricted runtime role. Their read-only
-- validation must still run with the migration owner's table permissions.
ALTER FUNCTION bank.assert_journal_balanced() SECURITY DEFINER;
ALTER FUNCTION bank.assert_journal_balanced() SET search_path TO pg_catalog, bank, pg_temp;
ALTER FUNCTION bank.assert_journal_balanced_on_posting() SECURITY DEFINER;
ALTER FUNCTION bank.assert_journal_balanced_on_posting() SET search_path TO pg_catalog, bank, pg_temp;
