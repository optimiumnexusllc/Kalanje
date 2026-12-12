#!/bin/bash
# Exécuté une seule fois à la création du volume PostgreSQL.
# Crée le rôle applicatif restreint (soumis à la Row-Level Security, sans droit d'administration).
set -euo pipefail
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD manquant}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE kalanje_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${APP_DB_PASSWORD}';
REVOKE ALL ON DATABASE ${POSTGRES_DB} FROM PUBLIC;
GRANT CONNECT ON DATABASE ${POSTGRES_DB} TO kalanje_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
SQL
