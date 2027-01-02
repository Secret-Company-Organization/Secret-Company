#!/usr/bin/env bash
# Prepara uma sessão Claude Code Cloud nova para homologação local isolada (sem produção, sem custo):
# Docker daemon + Supabase CLI + stack Supabase local (Postgres 17, GoTrue com MFA TOTP, PostgREST,
# Storage). Idempotente. Uso: scripts/ops/cloud-bootstrap.sh   (depois: node tests/homologation/order22-postgrest-mfa.mjs)
set -euo pipefail
cd "$(dirname "$0")/../.."
TOOLS=${SC_TOOLS_DIR:-/tmp/tools}
if ! docker info >/dev/null 2>&1; then
  command -v dockerd >/dev/null || { echo "dockerd ausente: ambiente sem Docker"; exit 1; }
  (nohup dockerd >/tmp/dockerd.log 2>&1 &)
  for _ in $(seq 1 30); do docker info >/dev/null 2>&1 && break; sleep 1; done
fi
docker info >/dev/null 2>&1 || { echo "Docker daemon não subiu (ver /tmp/dockerd.log)"; exit 1; }
if [ ! -x "$TOOLS/node_modules/.bin/supabase" ]; then
  mkdir -p "$TOOLS" && (cd "$TOOLS" && npm i supabase >/dev/null 2>&1)
fi
SB="$TOOLS/node_modules/.bin/supabase"
echo "supabase CLI $($SB --version) | docker $(docker --version | cut -d' ' -f3 | tr -d ,)"
# Serviços opcionais excluídos para economizar RAM/rede (a homologação não usa).
"$SB" start -x studio,imgproxy,vector,logflare,edge-runtime,inbucket,postgres-meta,mailpit 2>&1 | tail -3
echo "stack local no ar: API http://127.0.0.1:54321 | DB postgresql://postgres:postgres@127.0.0.1:54322/postgres"
echo "export SUPABASE_BIN=$SB   # para scripts/ops/rehearse-deploy-backup-restore.sh"
# Sonda de saúde do GoTrue: loopback NUNCA deve passar por proxy. Um 403 aqui vem do proxy do sandbox
# (HTTP(S)_PROXY sem 127.0.0.1 em NO_PROXY), não do GoTrue — ver docs/v37-release-report.md §2.
code=$(curl -s --noproxy '*' -o /dev/null -w '%{http_code}' http://127.0.0.1:54321/auth/v1/health -H 'apikey: x' || true)
[ "$code" = 200 ] && echo "GoTrue saudável (HTTP 200, sonda direta)" || echo "AVISO: sonda GoTrue HTTP $code — se 403, o tráfego de loopback está passando pelo proxy; use NO_PROXY=127.0.0.1,localhost"
