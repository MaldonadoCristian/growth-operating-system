#!/bin/sh
# Creates the runtime role used by the API. It never owns tables and never bypasses RLS.
set -eu
psql -v ON_ERROR_STOP=1 -v app_pw="${APP_DB_PASSWORD}" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
SELECT format('CREATE ROLE creative_os_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'creative_os_app') \gexec
SQL
