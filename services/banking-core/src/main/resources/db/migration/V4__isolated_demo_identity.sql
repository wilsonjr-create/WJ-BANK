-- The app may provision an isolated demo scope, but may never read or mutate
-- financial tables directly. The database owns the expiry and identifier.
CREATE FUNCTION bank.open_demo_scope()
RETURNS TABLE(scope_id uuid, expires_at timestamptz)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, bank
AS $$
    INSERT INTO bank.banking_scope AS s(id, kind, expires_at)
    VALUES (pg_catalog.gen_random_uuid(), 'DEMO', now() + interval '30 minutes')
    RETURNING s.id, s.expires_at;
$$;

REVOKE ALL ON FUNCTION bank.open_demo_scope() FROM PUBLIC, wjbank_app;
GRANT EXECUTE ON FUNCTION bank.open_demo_scope() TO wjbank_app;
