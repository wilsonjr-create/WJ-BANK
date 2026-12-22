#!/usr/bin/env bash
set -euo pipefail
# Executed once by the official image when its data directory is initially empty.
psql -X -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv migrator_password WJBANK_MIGRATOR_PASSWORD
\getenv app_password WJBANK_APP_PASSWORD

CREATE ROLE wjbank_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'migrator_password';
CREATE ROLE wjbank_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'app_password';
REVOKE ALL ON DATABASE wjbank FROM PUBLIC;
GRANT CONNECT ON DATABASE wjbank TO wjbank_migrator, wjbank_app;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

CREATE SCHEMA bank AUTHORIZATION wjbank_migrator;
REVOKE ALL ON SCHEMA bank FROM PUBLIC;
GRANT USAGE ON SCHEMA bank TO wjbank_app;

ALTER DEFAULT PRIVILEGES FOR ROLE wjbank_migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER ROLE wjbank_migrator IN DATABASE wjbank SET search_path = pg_catalog, bank;
ALTER ROLE wjbank_app IN DATABASE wjbank SET search_path = pg_catalog, bank;
SQL
