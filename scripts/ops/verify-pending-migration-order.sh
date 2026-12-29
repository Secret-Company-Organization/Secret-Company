#!/usr/bin/env bash
# Prova que aplicar APENAS as migrations pendentes (scripts/ops/pending-migrations.txt), uma a uma, em ordem
# e em transação, sobre um banco que já tem todas as demais, produz o MESMO schema do replay completo.
# As 3 primeiras (reconciliações) são no-op em produção e ficam na base do teste: sem elas o banco não replica do zero
# (esse é exatamente o gap que elas fecham); as demais são aplicadas isoladamente.
# Local e descartável (stack Supabase local). Nunca toca produção. Uso: SUPABASE_BIN=... scripts/ops/verify-pending-migration-order.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
SB="${SUPABASE_BIN:-supabase}"
DBC="supabase_db_$(grep -m1 '"project_id"' supabase/config.jsonc | sed 's/.*: *"\(.*\)".*/\1/')"
dump() { docker exec "$DBC" pg_dump -U postgres -s --no-owner -n public -n sc_private -n private postgres | grep -vE '^(--|SET |SELECT pg_catalog|\\(un)?restrict)' | sed '/^$/d'; }
while read -r f; do [ -f "supabase/migrations/$f" ] || { echo "ausente: $f"; exit 1; }; done < scripts/ops/pending-migrations.txt
echo "== A. replay completo"; $SB db reset --local >/dev/null 2>&1; dump > /tmp/schema_full.sql; wc -l < /tmp/schema_full.sql
echo "== B. base sem as pendentes + pendentes aplicadas isoladamente, em ordem"
PEND=$(mktemp); tail -n +4 scripts/ops/pending-migrations.txt > "$PEND"
STASH=$(mktemp -d); while read -r f; do mv "supabase/migrations/$f" "$STASH/"; done < "$PEND"
trap 'mv "$STASH"/* supabase/migrations/ 2>/dev/null || true' EXIT
$SB db reset --local >/dev/null 2>&1 || { echo "FALHA: a base sem as pendentes não replica"; exit 1; }
mv "$STASH"/* supabase/migrations/; trap - EXIT
while read -r f; do
  docker exec -i "$DBC" psql -U postgres -1 -q -v ON_ERROR_STOP=1 -d postgres < "supabase/migrations/$f" >/dev/null && echo "   ok  $f" || { echo "FALHOU $f"; exit 1; }
done < "$PEND"
dump > /tmp/schema_pending.sql
if diff -q /tmp/schema_full.sql /tmp/schema_pending.sql >/dev/null; then echo "OK: schema idêntico ao replay completo"; else echo "DIVERGE:"; diff /tmp/schema_full.sql /tmp/schema_pending.sql | head -30; exit 1; fi
$SB db reset --local >/dev/null 2>&1; echo "stack restaurado ao estado final"
