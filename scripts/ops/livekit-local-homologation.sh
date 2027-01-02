#!/usr/bin/env bash
# Sobe LiveKit LOCAL (docker, host network, chaves de desenvolvimento) e roda a homologação de mídia da Ordem 29.
# Pré-requisitos: stack Supabase local (cloud-bootstrap.sh), supabase db reset --local, dependências em /tmp/lk:
#   mkdir -p /tmp/lk && cd /tmp/lk && echo '{"private":true,"type":"module"}' > package.json &&
#   npm i livekit-server-sdk@2.20.1 @supabase/supabase-js@2.57.0 @livekit/rtc-node
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH=/tmp/tools/node_modules/.bin:$PATH
docker rm -f lk-test >/dev/null 2>&1 || true
docker run -d --name lk-test --network host -e LIVEKIT_CONFIG="$(cat scripts/ops/livekit-local.yaml)" \
  livekit/livekit-server --bind 127.0.0.1 --node-ip 127.0.0.1 >/dev/null
sleep 3
node tests/homologation/order29-livekit-local.mjs
status=$?
docker rm -f lk-test >/dev/null 2>&1 || true
exit $status
