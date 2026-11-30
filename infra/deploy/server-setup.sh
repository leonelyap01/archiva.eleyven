#!/usr/bin/env bash
# Préparation du VPS pour ARCHIVA (à exécuter en root sur le serveur ; idempotent, ne touche pas à VALORIS).
#   - dossiers /opt/sigtaf/{app,caddy/sites,backups}, réseau Docker « sigtaf_edge » partagé avec le Caddy ;
#   - /opt/sigtaf/app/.env : secrets générés ici, jamais transmis (n'est jamais réécrit s'il existe) ;
#   - identifiants de l'opérateur plateforme dans /root/sigtaf-acces.txt (lecture root uniquement) ;
#   - sauvegarde quotidienne chiffrée (timer systemd sigtaf-backup.timer, 03:00).
set -euo pipefail
DOMAIN="${ARCHIVA_DOMAIN:-archiva.eleyven.com}"
BASE=/opt/sigtaf
APP="$BASE/app"

install -d -m 755 "$BASE" "$APP" "$BASE/caddy" "$BASE/caddy/sites"
install -d -m 700 "$BASE/backups"
docker network inspect sigtaf_edge >/dev/null 2>&1 || docker network create sigtaf_edge >/dev/null

if [ ! -f "$APP/.env" ]; then
  umask 077
  admin_pw="$(openssl rand -base64 18 | tr '+/' '-_')"
  cat > "$APP/.env" <<EOF
# Secrets ARCHIVA (production). Généré par server-setup.sh le $(date -u +%F). Ne pas commiter.
POSTGRES_USER=sigtaf
POSTGRES_PASSWORD=$(openssl rand -hex 24)
POSTGRES_DB=sigtaf
ROOT_DOMAIN=$DOMAIN
APP_BASE_URL=https://$DOMAIN
CORS_ORIGIN=https://$DOMAIN
PUBLIC_API_URL=https://$DOMAIN/api
PLATFORM_ADMIN_EMAIL=admin@$DOMAIN
PLATFORM_ADMIN_PASSWORD=$admin_pw
JWT_ACCESS_SECRET=$(openssl rand -base64 48 | tr '+/' '-_' | tr -d '=\n')
DATA_ENCRYPTION_KEY=$(openssl rand -base64 48 | tr '+/' '-_' | tr -d '=\n')
APP_TIMEZONE=Africa/Abidjan
# Courrier : sans SMTP_HOST, les e-mails sont capturés par le conteneur sigtaf-mail (voir docker-compose.yml).
SMTP_FROM="ARCHIVA <no-reply@$DOMAIN>"
# IA : désactivée (aucune donnée ne quitte le serveur). Pour l'activer : AI_PROVIDER=anthropic et AI_API_KEY.
AI_PROVIDER=none
EOF
  cat > /root/sigtaf-acces.txt <<EOF
ARCHIVA — console plateforme : https://$DOMAIN/plateforme/login
Opérateur : admin@$DOMAIN
Mot de passe initial : $admin_pw
(À changer après la première connexion. Fichier lisible par root uniquement.)
EOF
  chmod 600 "$APP/.env" /root/sigtaf-acces.txt
  echo "Secrets créés : $APP/.env ; accès opérateur : /root/sigtaf-acces.txt"
else
  echo "$APP/.env déjà présent : conservé"
fi

# Sauvegardes chiffrées pour la même clé publique que VALORIS (la clé secrète reste hors du serveur).
if [ ! -s "$BASE/backup.pub" ] && [ -s /opt/valoris/backup.pub ]; then cp /opt/valoris/backup.pub "$BASE/backup.pub"; fi

cat > /etc/systemd/system/sigtaf-backup.service <<'EOF'
[Unit]
Description=Sauvegarde chiffrée d’ARCHIVA (bases et fichiers GED)
After=docker.service

[Service]
Type=oneshot
ExecStart=/opt/sigtaf/app/infra/deploy/backup.sh
EOF
cat > /etc/systemd/system/sigtaf-backup.timer <<'EOF'
[Unit]
Description=Sauvegarde quotidienne d’ARCHIVA

[Timer]
OnCalendar=*-*-* 03:00:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now sigtaf-backup.timer >/dev/null
echo "Préparation terminée."
