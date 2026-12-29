#!/usr/bin/env bash
# Ensaio EXECUTÁVEL de implantação + backup + restauração + rollback no stack Supabase local
# (descartável). Nada toca produção. Pré-requisito: `supabase start` já rodando (ver
# scripts/ops/cloud-bootstrap.sh). Uso: scripts/ops/rehearse-deploy-backup-restore.sh
# Fluxo: (1) estado "pré-deploy" = migrations até a anterior à última; (2) dados sintéticos;
# (3) backup lógico completo; (4) implantação (migration up); (5) checagem pós-deploy;
# (6) rollback = restauração do backup em banco novo + prova de equivalência com o pré-deploy.
set -euo pipefail
cd "$(dirname "$0")/../.."
SB="${SUPABASE_BIN:-supabase}"
DBC="supabase_db_$(grep -m1 '"project_id"' supabase/config.jsonc | sed 's/.*: *"\(.*\)".*/\1/')"
psqlc() { docker exec -i "$DBC" psql -U postgres -At -v ON_ERROR_STOP=1 "$@"; }
LAST=$(ls supabase/migrations | tail -1 | cut -d_ -f1)
PREV=$(ls supabase/migrations | tail -2 | head -1 | cut -d_ -f1)
echo "== 1. estado pré-deploy (migrations até $PREV)"
$SB db reset --local --version "$PREV" >/dev/null 2>&1
psqlc -d postgres -c "select count(*) from supabase_migrations.schema_migrations" | sed 's/^/   migrations aplicadas: /'
psqlc -d postgres -c "select pronargs from pg_proc where proname='sc_my_checkout_simulate'" | sed 's/^/   sc_my_checkout_simulate args (pré): /'
echo "== 2. dados sintéticos"
psqlc -d postgres -c "insert into auth.users(id,instance_id,aud,role,email) values ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','rb@hml.test') on conflict do nothing; insert into public.sc_payment_intents(user_id,purpose,amount_cents,provider,provider_reference,status,metadata) values ('00000000-0000-0000-0000-0000000000a1','wallet_topup',1234,'simulator','rb-1','succeeded','{}')"
PRE_SUM=$(psqlc -d postgres -c "select md5(string_agg(t::text, '|' order by id)) from public.sc_payment_intents t")
echo "   checksum pré-deploy sc_payment_intents: $PRE_SUM"
echo "== 3. backup lógico (pg_dump formato custom, schemas public/sc_private/private/auth/storage + migrations)"
BK=/tmp/sc-backup-$(date +%s).dump
docker exec "$DBC" pg_dump -U postgres -Fc --no-owner -n public -n sc_private -n private -n auth -n storage -n supabase_migrations postgres > "$BK"
echo "   $(du -h "$BK" | cut -f1)  sha256 $(sha256sum "$BK" | cut -d' ' -f1)"
docker exec -i "$DBC" pg_restore -l < "$BK" >/dev/null && echo "   catálogo do dump legível (integridade ok)"
echo "== 4. implantação (migration $LAST)"
$SB migration up --local 2>&1 | grep -iE "applying|error" || true
psqlc -d postgres -c "select pronargs from pg_proc where proname='sc_my_checkout_simulate'" | sed 's/^/   sc_my_checkout_simulate args (pós): /'
psqlc -d postgres -c "select operating_mode from sc_financial_system_config" | sed 's/^/   operating_mode pós-deploy: /'
echo "== 5. rollback: restaurar o backup em banco NOVO e provar equivalência com o pré-deploy"
psqlc -d postgres -c "drop database if exists rb_restore" -c "create database rb_restore"
RERR=$(docker exec -i "$DBC" pg_restore -U supabase_admin -d rb_restore --no-owner < "$BK" 2>&1 | grep -E "^pg_restore: error" | grep -v 'schema "public" already exists' || true)
[ -z "$RERR" ] && echo "   restauração sem erros (exceto o schema public pré-existente, benigno)" || { echo "$RERR"; echo "FALHA: erros na restauração"; exit 1; }
POST_SUM=$(psqlc -d rb_restore -c "select md5(string_agg(t::text, '|' order by id)) from public.sc_payment_intents t")
PRE_N=$(psqlc -d postgres -c "select count(*) from supabase_migrations.schema_migrations where version <> '$LAST'" )
POST_N=$(psqlc -d rb_restore -c "select count(*) from supabase_migrations.schema_migrations")
HAS=$(psqlc -d rb_restore -c "select count(*) from supabase_migrations.schema_migrations where version='$LAST'")
echo "   checksum restaurado: $POST_SUM | migrations restauradas: $POST_N (pré-deploy: $PRE_N) | última migration ($LAST) presente: $HAS"
[ "$PRE_SUM" = "$POST_SUM" ] && [ "$POST_N" = "$PRE_N" ] && [ "$HAS" = "0" ] \
  && echo "OK: restauração reproduz exatamente o estado pré-deploy (rollback validado)" \
  || { echo "FALHA: restauração diverge do pré-deploy"; exit 1; }
psqlc -d postgres -c "drop database rb_restore" >/dev/null
echo "== 6. religando o stack ao estado final (todas as migrations)"
$SB db reset --local >/dev/null 2>&1 && echo "   stack local no estado final ($LAST)"
