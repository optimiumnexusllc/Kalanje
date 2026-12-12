#!/usr/bin/env bash
# Installation d'une instance locale Kalanje sur un mini-PC Ubuntu de l'établissement.
# Prérequis : Ubuntu Server 24.04, adresse IP fixe sur le réseau de l'école, onduleur recommandé.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v docker >/dev/null || { curl -fsSL https://get.docker.com | sh; }
if [[ ! -f .env ]]; then
  cp .env.edge.example .env
  for k in DB_ADMIN_PASSWORD DB_APP_PASSWORD JWT_SECRET JWT_REFRESH_SECRET BACKUP_PASSPHRASE; do
    sed -i "s|^$k=.*|$k=$(openssl rand -base64 36 | tr -d '/+=' )|" .env
  done
  chmod 600 .env
  echo "→ Complétez .env : NODE_ID, SYNC_TOKEN, CENTRAL_URL, ENCRYPTION_KEY (identique au central), EDGE_IP."
  exit 0
fi
docker compose -f docker-compose.edge.yml up -d --build
# Démarrage automatique et sauvegarde nocturne locale
( crontab -l 2>/dev/null | grep -v kalanje-backup; echo "30 1 * * * cd $(pwd) && ops/backup.sh docker-compose.edge.yml >> /var/log/kalanje-backup.log 2>&1 # kalanje-backup" ) | crontab -
sleep 10
docker compose -f docker-compose.edge.yml exec caddy cat /data/caddy/pki/authorities/local/root.crt > kalanje-racine.crt
echo "✔ Instance locale démarrée."
echo "  Portail : https://$(grep ^EDGE_IP .env | cut -d= -f2)   Console : https://$(grep ^EDGE_IP .env | cut -d= -f2):8443"
echo "  Installez kalanje-racine.crt sur les postes de l'école (voir docs/DEPLOIEMENT.md)."
