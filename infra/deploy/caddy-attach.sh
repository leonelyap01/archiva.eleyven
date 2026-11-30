#!/usr/bin/env bash
# Branche ARCHIVA sur le Caddy de VALORIS (en root sur le serveur ; idempotent).
#   1re fois : installe /opt/valoris/app/docker-compose.override.yml puis recrée le conteneur Caddy
#              (coupure de quelques secondes pour VALORIS) ;
#   ensuite  : simple rechargement de la configuration, sans coupure.
# La configuration est validée dans un conteneur jetable avant d'être appliquée.
set -euo pipefail
SRC=/opt/sigtaf/app/infra/deploy/caddy
VALORIS=/opt/valoris/app
CADDY=valoris-caddy-1

install -m 644 "$SRC/Caddyfile.hub" /opt/sigtaf/caddy/Caddyfile.hub
install -m 644 "$SRC/sigtaf.caddy" /opt/sigtaf/caddy/sites/sigtaf.caddy

site=$(sed -n 's/^SITE_ADDRESS=//p' "$VALORIS/.env" 2>/dev/null | tr -d '"' || true)
docker run --rm --network none -e "SITE_ADDRESS=${site:-:80}" \
  -v "$VALORIS/deploy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -v /opt/sigtaf/caddy/Caddyfile.hub:/etc/caddy/Caddyfile.hub:ro \
  -v /opt/sigtaf/caddy/sites:/etc/caddy/sites:ro \
  caddy:2 caddy validate --config /etc/caddy/Caddyfile.hub --adapter caddyfile >/dev/null 2>&1 \
  || { echo "Configuration Caddy invalide : rien n'a été modifié" >&2; exit 1; }

if docker inspect "$CADDY" --format '{{json .Config.Cmd}}' | grep -q Caddyfile.hub; then
  docker exec "$CADDY" caddy reload --config /etc/caddy/Caddyfile.hub --adapter caddyfile
  echo "Caddy rechargé (sans coupure)."
else
  [ -f "$VALORIS/docker-compose.override.yml" ] && cp "$VALORIS/docker-compose.override.yml" "$VALORIS/docker-compose.override.yml.bak-$(date +%Y%m%d%H%M)"
  install -m 644 "$SRC/valoris-override.yml" "$VALORIS/docker-compose.override.yml"
  (cd "$VALORIS" && docker compose up -d --no-deps caddy)
  echo "Caddy recréé avec la configuration partagée."
fi
