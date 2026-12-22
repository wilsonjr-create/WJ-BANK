-- All scopes and account identifiers represent a simulation, never live financial accounts.
CREATE TABLE bank.banking_scope (
    id uuid PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('REGISTERED', 'DEMO')),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz,
    CONSTRAINT scope_expiration_check CHECK (
        (kind = 'REGISTERED' AND expires_at IS NULL)
        OR (kind = 'DEMO' AND expires_at IS NOT NULL AND expires_at > created_at)
    )
);

CREATE TABLE bank.bank_account (
    id uuid PRIMARY KEY,
    scope_id uuid NOT NULL REFERENCES bank.banking_scope(id),
    public_ref text NOT NULL UNIQUE CHECK (public_ref ~ '^WJ-SIM-[A-Z0-9-]{8,64}$'),
    currency char(3) NOT NULL DEFAULT 'EUR' CHECK (currency = 'EUR'),
    status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'FROZEN', 'CLOSED')),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT bank_account_scope_id_unique UNIQUE (scope_id, id)
);

CREATE TABLE bank.ledger_account (
    id uuid PRIMARY KEY,
    scope_id uuid NOT NULL REFERENCES bank.banking_scope(id),
    bank_account_id uuid,
    kind text NOT NULL CHECK (kind IN ('CUSTOMER_LIABILITY', 'FUNDING_CLEARING', 'SUSPENSE')),
    currency char(3) NOT NULL DEFAULT 'EUR' CHECK (currency = 'EUR'),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ledger_account_scope_id_unique UNIQUE (scope_id, id),
    CONSTRAINT ledger_bank_account_unique UNIQUE (scope_id, bank_account_id),
    CONSTRAINT ledger_bank_account_fk FOREIGN KEY (scope_id, bank_account_id)
        REFERENCES bank.bank_account(scope_id, id),
    CONSTRAINT ledger_account_mapping_check CHECK (
        (kind = 'CUSTOMER_LIABILITY' AND bank_account_id IS NOT NULL)
        OR (kind IN ('FUNDING_CLEARING','SUSPENSE') AND bank_account_id IS NULL)
    )
);
CREATE UNIQUE INDEX ledger_funding_per_scope_idx ON bank.ledger_account(scope_id)
WHERE kind = 'FUNDING_CLEARING';

CREATE INDEX scope_demo_expiration_idx ON bank.banking_scope(expires_at)
WHERE kind = 'DEMO';
-- No runtime privileges on financial tables until authorized access paths exist.
REVOKE ALL ON bank.banking_scope, bank.bank_account, bank.ledger_account FROM PUBLIC, wjbank_app;
