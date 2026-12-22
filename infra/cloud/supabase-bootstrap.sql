\set ON_ERROR_STOP on
-- Manual, exclusivamente para projeto Supabase novo de simulacao.
-- Execute por psql como administrador autorizado; sem credenciais em arquivos.
-- Nao execute em banco local, de producao ou existente.
BEGIN;
DO $$
BEGIN
 IF current_database()<>'postgres' OR current_setting('server_version_num')::integer/10000<>17
 OR to_regnamespace('bank') IS NOT NULL
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('wjbank_app','wjbank_migrator'))
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='supabase_admin')
 THEN RAISE EXCEPTION 'WRONG_OR_NONEMPTY_TARGET'; END IF;
END
$$;
CREATE ROLE wjbank_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE wjbank_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
-- A role administrativa que executa o script deve ter permissao de provisionamento.
GRANT wjbank_migrator TO CURRENT_USER;
CREATE SCHEMA bank AUTHORIZATION wjbank_migrator;
REVOKE ALL ON SCHEMA bank FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA bank TO wjbank_app;
ALTER DEFAULT PRIVILEGES FOR ROLE wjbank_migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER ROLE wjbank_migrator IN DATABASE postgres SET search_path = pg_catalog, bank;
ALTER ROLE wjbank_app IN DATABASE postgres SET search_path = pg_catalog, bank;
GRANT CONNECT ON DATABASE postgres TO wjbank_migrator,wjbank_app;
-- Nao remova grants globais gerenciados automaticamente. Se PUBLIC permitir
-- TEMP/CREATE, a configuracao ainda nao satisfaz a politica local: STOP.
DO $$
BEGIN
 IF has_database_privilege('wjbank_app',current_database(),'TEMP')
 OR has_database_privilege('wjbank_app',current_database(),'CREATE')
 OR has_schema_privilege('wjbank_app','public','CREATE')
 OR has_schema_privilege('wjbank_app','bank','CREATE')
 OR has_schema_privilege('anon','bank','USAGE')
 OR has_schema_privilege('authenticated','bank','USAGE')
 OR has_schema_privilege('service_role','bank','USAGE')
 THEN RAISE EXCEPTION 'MANAGED_PRIVILEGE_REVIEW_REQUIRED'; END IF;
END
$$;
\password wjbank_migrator
\password wjbank_app
COMMIT;
