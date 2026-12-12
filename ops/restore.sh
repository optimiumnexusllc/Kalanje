#!/usr/bin/env bash
# Restauration d'une sauvegarde chiffrée. ATTENTION : remplace les données actuelles.
# Usage : ops/restore.sh /var/backups/kalanje/db-AAAAMMJJ-HHMMSS.dump.enc [uploads-….tar.gz.enc] [compose-file]
set -euo pipefail
cd "$(dirname "$0")/.."
DB_FILE="${1:?fichier db-*.dump.enc}"; UP_FILE="${2:-}"; COMPOSE_FILE="${3:-docker-compose.yml}"
set -a; source .env; set +a
if [[ "${KALANJE_YES:-}" != 1 ]]; then   # KALANJE_YES=1 : confirmation déjà donnée (kalanjectl rollback --with-data)
  read -r -p "Restaurer $DB_FILE et écraser la base actuelle ? Tapez RESTAURER : " ok
  [[ "$ok" == "RESTAURER" ]] || { echo "Annulé."; exit 1; }
fi
docker compose -f "$COMPOSE_FILE" stop api
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$DB_FILE" \
  | docker compose -f "$COMPOSE_FILE" exec -T db pg_restore -U kalanje -d kalanje --clean --if-exists --no-owner
if [[ -n "$UP_FILE" ]]; then
  docker compose -f "$COMPOSE_FILE" start api && sleep 3
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$UP_FILE" | docker compose -f "$COMPOSE_FILE" exec -T api tar -C /data -xzf -
fi
docker compose -f "$COMPOSE_FILE" start api
echo "Restauration terminée. Vérifiez l'intégrité du journal d'audit dans la console (Journal d’audit → Vérifier)."
