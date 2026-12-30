#!/usr/bin/env bash
# Ordem 25 — parametrização inicial comercial, SOMENTE em banco local isolado (simulação).
# Idempotente. Recusa qualquer host que não seja loopback. Nunca usar contra produção.
set -euo pipefail
DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
case "$DB_URL" in
  *@127.0.0.1:*|*@localhost:*) ;;
  *) echo "recusado: DB_URL não é loopback (ambiente não isolado)" >&2; exit 2 ;;
esac
psql "$DB_URL" -v ON_ERROR_STOP=1 -q -At <<'SQL'
select set_config('sc.allow_commercial_seed', 'on', false);
select sc_private.sc_seed_initial_commercial_config();
select sc_private.sc_seed_business_holidays();
SQL
