#!/usr/bin/env bash
# Déploie ARCHIVA sur le VPS (https://archiva.eleyven.com) depuis ce poste, dans Git Bash :
#   bash infra/deploy/deploy.sh
# Envoie le code du dernier commit (HEAD : les modifications non commitées ne partent pas), prépare le
# serveur si besoin (server-setup.sh, idempotent), reconstruit et relance les conteneurs (détaché de SSH,
# journal : /opt/sigtaf/build.log), puis branche le site sur le Caddy partagé avec VALORIS.
# Les secrets restent sur le serveur (/opt/sigtaf/app/.env) ; les données dans les volumes Docker.
set -euo pipefail
HOST="${ARCHIVA_HOST:-root@78.24.248.105}"
cd "$(git rev-parse --show-toplevel)"
REV="$(git rev-parse --short HEAD)"
[ -z "$(git status --porcelain --untracked-files=no)" ] || echo "Attention : modifications non commitées ignorées, seul $REV est déployé."

echo "Envoi de $REV vers $HOST…"
git archive --format=tar.gz HEAD | ssh -o BatchMode=yes "$HOST" "set -e; install -d /opt/sigtaf/app; cd /opt/sigtaf/app \
  && find . -mindepth 1 -maxdepth 1 ! -name .env -exec rm -rf {} + \
  && tar xzf - --no-same-owner \
  && sed -i 's/\r$//' infra/deploy/*.sh infra/deploy/caddy/* infra/postgres/init/*.sql \
  && chmod +x infra/deploy/*.sh && cp infra/deploy/docker-compose.prod.yml docker-compose.yml && echo $REV > REVISION"

ssh -o BatchMode=yes "$HOST" "bash /opt/sigtaf/app/infra/deploy/server-setup.sh"

echo "Reconstruction (plusieurs minutes)…"
ssh -o BatchMode=yes "$HOST" "cd /opt/sigtaf/app && nohup sh -c 'docker compose up -d --build > /opt/sigtaf/build.log 2>&1; echo FIN:\$? >> /opt/sigtaf/build.log' </dev/null >/dev/null 2>&1 &"
ssh -o BatchMode=yes -o ServerAliveInterval=15 "$HOST" \
  'for i in $(seq 1 180); do grep -q "^FIN:" /opt/sigtaf/build.log && break; sleep 10; done; tail -3 /opt/sigtaf/build.log; cd /opt/sigtaf/app && docker compose ps --format "{{.Service}} {{.Status}}"'

ssh -o BatchMode=yes "$HOST" "bash /opt/sigtaf/app/infra/deploy/caddy-attach.sh"
echo "Déployé : $REV"
