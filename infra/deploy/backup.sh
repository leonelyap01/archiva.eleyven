#!/usr/bin/env bash
# Sauvegarde quotidienne d’ARCHIVA (timer systemd sigtaf-backup.timer, 03:00), sur le modèle de VALORIS.
# Toutes les bases (plateforme et une base par cabinet) via pg_dumpall, et les fichiers GED (volume storage),
# chiffrés aussitôt avec age pour la clé publique /opt/sigtaf/backup.pub : le serveur sait chiffrer, pas
# déchiffrer. Aucun fichier en clair n'est écrit sur le disque.
#
# Conservation : 14 jours localement dans /opt/sigtaf/backups + réplication hors site (deux sites, CDC v2.2) :
#   - BACKUP_RCLONE_REMOTE  (ex. s3-offsite:archiva-backups — S3, B2, OVH, Scaleway, Wasabi, SFTP via rclone)
#   - BACKUP_RSYNC_TARGET   (ex. backup@site2.example:/srv/archiva-backups — copie SSH via rsync)
#   - BACKUP_REMOTE_RETENTION_DAYS (défaut : 90 jours hors site)
#   - BACKUP_REQUIRE_OFFSITE=true  (échoue si aucune cible hors site n'est configurée)
#
# pipefail : un pg_dumpall ou un tar en échec fait échouer la sauvegarde (sinon gzip/age masqueraient l'erreur).
set -euo pipefail
cd /opt/sigtaf/app
d=$(date +%Y%m%d-%H%M)
out=/opt/sigtaf/backups
pub=/opt/sigtaf/backup.pub
mkdir -p "$out"
[ -s "$pub" ] || { echo "Clé publique absente : $pub" >&2; exit 1; }

env_val() {
  sed -n "s/^$1=//p" .env | tr -d '\r"' | tail -n 1
}

user=$(env_val POSTGRES_USER)
rclone_remote=$(env_val BACKUP_RCLONE_REMOTE)
rsync_target=$(env_val BACKUP_RSYNC_TARGET)
remote_days=$(env_val BACKUP_REMOTE_RETENTION_DAYS)
remote_days=${remote_days:-90}
require_offsite=$(env_val BACKUP_REQUIRE_OFFSITE)

db_file="$out/sigtaf-db-$d.sql.gz.age"
ged_file="$out/sigtaf-ged-$d.tar.gz.age"
sha_file="$out/sigtaf-$d.sha256"

docker compose exec -T sigtaf-db pg_dumpall -U "$user" --clean --if-exists | gzip | age -R "$pub" -o "${db_file}.part"
mv "${db_file}.part" "$db_file"
docker run --rm -v sigtaf_storage:/storage:ro alpine:3 tar czf - -C /storage . | age -R "$pub" -o "${ged_file}.part"
mv "${ged_file}.part" "$ged_file"
chmod 600 "$db_file" "$ged_file"

# Un fichier vide ou tronqué ne doit pas passer pour une sauvegarde
# (la base plateforme seule, sans cabinet, pèse environ 4 Ko compressée)
[ "$(stat -c %s "$db_file")" -gt 2000 ] || { echo "Sauvegarde anormalement petite" >&2; exit 1; }

# Empreintes SHA-256 des archives chiffrées (contrôle d'intégrité local et hors site).
(cd "$out" && sha256sum "$(basename "$db_file")" "$(basename "$ged_file")" > "$sha_file")
chmod 600 "$sha_file"

# --- Réplication hors site (deux sites distincts) ----------------------------------------------
offsite_done=0
if [ -n "$rclone_remote" ]; then
  command -v rclone >/dev/null 2>&1 || { echo "rclone requis pour BACKUP_RCLONE_REMOTE=$rclone_remote" >&2; exit 1; }
  rclone copy --checksum "$db_file" "$rclone_remote/"
  rclone copy --checksum "$ged_file" "$rclone_remote/"
  rclone copy --checksum "$sha_file" "$rclone_remote/"
  rclone delete --min-age "${remote_days}d" "$rclone_remote/" || true
  offsite_done=1
  echo "Copie hors site (rclone) vérifiée → $rclone_remote (rétention ${remote_days} j)"
fi

if [ -n "$rsync_target" ]; then
  command -v rsync >/dev/null 2>&1 || { echo "rsync requis pour BACKUP_RSYNC_TARGET=$rsync_target" >&2; exit 1; }
  rsync -az --checksum --chmod=F600 "$db_file" "$ged_file" "$sha_file" "$rsync_target/"
  offsite_done=1
  echo "Copie hors site (rsync) vérifiée → $rsync_target"
fi

if [ "$offsite_done" -eq 0 ]; then
  if [ "$require_offsite" = "true" ]; then
    echo "ERREUR : aucune destination hors site configurée (BACKUP_RCLONE_REMOTE ou BACKUP_RSYNC_TARGET)" >&2
    exit 1
  else
    echo "AVERTISSEMENT : aucune copie hors site configurée (définir BACKUP_RCLONE_REMOTE ou BACKUP_RSYNC_TARGET dans .env)" >&2
  fi
fi

# Purge locale au-delà de 14 jours.
find "$out" -type f \( -name "*.age" -o -name "*.sha256" \) -mtime +14 -delete
echo "Sauvegarde chiffrée sigtaf-db-$d : $(du -h "$db_file" | cut -f1), GED : $(du -h "$ged_file" | cut -f1)"
