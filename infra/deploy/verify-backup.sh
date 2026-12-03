#!/usr/bin/env bash
# Vérification d'intégrité des sauvegardes chiffrées (locale et hors site, CDC ARCHIVA v2.2).
# Contrôle :
#  1. Présence d'une sauvegarde récente (< 30 h) ;
#  2. Correspondance des empreintes SHA-256 ;
#  3. Présence de la même archive sur le site distant (si BACKUP_RCLONE_REMOTE est configuré) ;
#  4. Optionnel : test complet de déchiffrement + gzip -t si la clé privée AGE_KEY_FILE est fournie (hors serveur prod).
set -euo pipefail
out=${BACKUP_DIR:-/opt/sigtaf/backups}
latest_sha=$(ls -1t "$out"/sigtaf-*.sha256 2>/dev/null | head -n 1 || true)
[ -n "$latest_sha" ] || { echo "Aucun manifeste .sha256 trouvé dans $out" >&2; exit 1; }

age_hours=$(( ( $(date +%s) - $(stat -c %Y "$latest_sha") ) / 3600 ))
echo "Dernière sauvegarde : $(basename "$latest_sha") (il y a ${age_hours} h)"
[ "$age_hours" -le 30 ] || { echo "ALERTE : sauvegarde trop ancienne (${age_hours} h > 30 h)" >&2; exit 1; }

(cd "$out" && sha256sum -c "$(basename "$latest_sha")")

if [ -n "${BACKUP_RCLONE_REMOTE:-}" ] && command -v rclone >/dev/null 2>&1; then
  rclone check --one-way "$out" "$BACKUP_RCLONE_REMOTE/" --include "$(basename "$latest_sha" .sha256)*"
  echo "Réplication hors site confirmée : $BACKUP_RCLONE_REMOTE"
fi

if [ -n "${AGE_KEY_FILE:-}" ] && [ -s "${AGE_KEY_FILE:-}" ]; then
  stamp=$(basename "$latest_sha" .sha256 | sed 's/^sigtaf-//')
  age -d -i "$AGE_KEY_FILE" "$out/sigtaf-db-$stamp.sql.gz.age" | gzip -t
  age -d -i "$AGE_KEY_FILE" "$out/sigtaf-ged-$stamp.tar.gz.age" | tar tzf - >/dev/null
  echo "Déchiffrement et intégrité des archives DB + GED vérifiés avec succès."
fi
