#!/usr/bin/env bash
# Sauvegarde quotidienne de SIGTAF (timer systemd sigtaf-backup.timer, 03:00), sur le modèle de VALORIS.
# Toutes les bases (plateforme et une base par cabinet) via pg_dumpall, et les fichiers GED (volume storage),
# chiffrés aussitôt avec age pour la clé publique /opt/sigtaf/backup.pub : le serveur sait chiffrer, pas
# déchiffrer. Aucun fichier en clair n'est écrit sur le disque. Conservation 14 jours dans /opt/sigtaf/backups ;
# une copie hors du VPS reste indispensable.
# pipefail : un pg_dumpall ou un tar en échec fait échouer la sauvegarde (sinon gzip/age masqueraient l'erreur).
set -euo pipefail
cd /opt/sigtaf/app
d=$(date +%Y%m%d-%H%M)
out=/opt/sigtaf/backups
pub=/opt/sigtaf/backup.pub
[ -s "$pub" ] || { echo "Clé publique absente : $pub" >&2; exit 1; }
user=$(sed -n 's/^POSTGRES_USER=//p' .env)

docker compose exec -T sigtaf-db pg_dumpall -U "$user" --clean --if-exists | gzip | age -R "$pub" -o "$out/sigtaf-db-$d.sql.gz.age.part"
mv "$out/sigtaf-db-$d.sql.gz.age.part" "$out/sigtaf-db-$d.sql.gz.age"
docker run --rm -v sigtaf_storage:/storage:ro alpine:3 tar czf - -C /storage . | age -R "$pub" -o "$out/sigtaf-ged-$d.tar.gz.age.part"
mv "$out/sigtaf-ged-$d.tar.gz.age.part" "$out/sigtaf-ged-$d.tar.gz.age"
chmod 600 "$out"/*.age

# Un fichier vide ou tronqué ne doit pas passer pour une sauvegarde
# (la base plateforme seule, sans cabinet, pèse environ 4 Ko compressée)
[ "$(stat -c %s "$out/sigtaf-db-$d.sql.gz.age")" -gt 2000 ] || { echo "Sauvegarde anormalement petite" >&2; exit 1; }

find "$out" -type f -name "*.age" -mtime +14 -delete
echo "Sauvegarde chiffrée sigtaf-db-$d : $(du -h "$out/sigtaf-db-$d.sql.gz.age" | cut -f1), GED : $(du -h "$out/sigtaf-ged-$d.tar.gz.age" | cut -f1)"
