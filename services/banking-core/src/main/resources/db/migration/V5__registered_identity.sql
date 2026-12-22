-- Synthetic registered identities use distinct permanent REGISTERED scopes.
-- Passwords are hashed by the application; only a bcrypt hash is accepted.
CREATE TABLE bank.registered_identity (
    scope_id uuid PRIMARY KEY REFERENCES bank.banking_scope(id),
    username text NOT NULL UNIQUE CHECK (
        username ~ '^[a-z0-9][a-z0-9._-]{3,31}$'
    ),
    password_hash text NOT NULL CHECK (
        password_hash ~ '^\$2[aby]\$12\$[./A-Za-z0-9]{53}$'
    ),
    enabled boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON bank.registered_identity FROM PUBLIC, wjbank_app;

CREATE FUNCTION bank.create_registered_identity(p_username text, p_password_hash text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
DECLARE new_scope uuid := pg_catalog.gen_random_uuid();
BEGIN
    INSERT INTO bank.banking_scope(id, kind, expires_at)
    VALUES (new_scope, 'REGISTERED', NULL);
    INSERT INTO bank.registered_identity(scope_id, username, password_hash)
    VALUES (new_scope, p_username, p_password_hash);
    RETURN new_scope;
END;
$$;

CREATE FUNCTION bank.find_registered_identity(p_username text)
RETURNS TABLE(scope_id uuid, password_hash text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
    SELECT i.scope_id, i.password_hash
    FROM bank.registered_identity AS i
    JOIN bank.banking_scope AS s ON s.id = i.scope_id AND s.kind = 'REGISTERED'
    WHERE i.username = p_username AND i.enabled;
$$;

REVOKE ALL ON FUNCTION bank.create_registered_identity(text, text),
    bank.find_registered_identity(text) FROM PUBLIC, wjbank_app;
GRANT EXECUTE ON FUNCTION bank.create_registered_identity(text, text),
    bank.find_registered_identity(text) TO wjbank_app;
