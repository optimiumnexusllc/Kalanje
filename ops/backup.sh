#!/usr/bin/env bash
# Sauvegarde chiffrée (AES-256) de la base et des fichiers joints, avec rotation.
# Usage : ops/backup.sh [docker-compose.yml|docker-compose.edge.yml]
# Cron conseillé :  15 2 * * *  cd /opt/kalanje && ops/backup.sh >> /var/log/kalanje-backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
COMPOSE_FILE="${1:-docker-compose.yml}"
set -a; source .env; set +a
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE manquant dans .env}"
DEST="${BACKUP_DIR:-/var/backups/kalanje}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"
STAMP="$(date +%Y%m%d-%H%M%S)"
umask 077
mkdir -p "$DEST"

echo "[$(date -Is)] Sauvegarde de la base…"
docker compose -f "$COMPOSE_FILE" exec -T db pg_dump -U kalanje -d kalanje --format=custom --compress=6 \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE -out "$DEST/db-$STAMP.dump.enc"

echo "[$(date -Is)] Sauvegarde des fichiers joints…"
docker compose -f "$COMPOSE_FILE" exec -T api tar -C /data -czf - uploads \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE -out "$DEST/uploads-$STAMP.tar.gz.enc"

sha256sum "$DEST"/*-"$STAMP".* > "$DEST/SHA256SUMS-$STAMP"
find "$DEST" -type f -mtime +"$KEEP_DAYS" -delete

# Copie hors site facultative (rclone configuré vers un stockage externe)
if [[ -n "${RCLONE_REMOTE:-}" ]] && command -v rclone >/dev/null; then
  rclone copy "$DEST" "$RCLONE_REMOTE" --include "*-$STAMP*"
fi
echo "[$(date -Is)] Sauvegarde terminée : $DEST (*-$STAMP)"
