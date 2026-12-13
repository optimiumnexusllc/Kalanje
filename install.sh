#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════════════════
#  Kalanjɛ — installateur tout-en-un (installation, mise à jour, mise en service)
#
#  ① Une seule commande (le script clone lui-même le dépôt dans /opt/kalanje) :
#    curl -fsSL https://raw.githubusercontent.com/optimiumnexusllc/Kalanje/main/install.sh | sudo bash -s -- \
#      central --domain kalanje.com --email ops@kalanje.com --admin admin@kalanje.com
#
#  ② Ou depuis un clone git (le clone devient l'installation) :
#    sudo git clone https://github.com/optimiumnexusllc/Kalanje.git /opt/kalanje
#    cd /opt/kalanje && sudo ./install.sh central --domain kalanje.com --email ops@kalanje.com --admin admin@kalanje.com
#
#  ③ Assistant interactif : sudo ./install.sh   (sans argument)
#
#  Instance locale d'un établissement (commande fournie par la console › Synchronisation) :
#    curl -fsSL …/install.sh | sudo bash -s -- edge --central https://api.kalanje.com --code KJ-XXXX-XXXX-XXXX-XXXX
#
#  Mises à jour : sudo kalanjectl update   (ou automatiques : --auto-update)
#
#  De bout en bout : contrôles (système, mémoire, disque, ports, DNS) · Docker · durcissement facultatif ·
#  dépôt git (clonage, mise à jour, version stable ou main) · secrets générés · enrôlement automatique (instance
#  locale) · images publiées ou compilation · démarrage · migrations · super-administrateur · sauvegardes
#  chiffrées · surveillance et auto-réparation · mises à jour automatiques facultatives · tests de fumée ·
#  historique. IDEMPOTENT : le relancer met à jour sans toucher aux secrets ni aux données.
#
#  Aide : install.sh --help        Simulation : install.sh … --dry-run
# ════════════════════════════════════════════════════════════════════════════════════════
set -Eeuo pipefail

INSTALLER_VERSION="2.0.0"
REPO_URL="${KALANJE_REPO_URL:-https://github.com/optimiumnexusllc/Kalanje.git}"
LOG_FILE="/var/log/kalanje-install.log"
CONF_FILE="/etc/kalanje.conf"
STATE_DIR="/var/lib/kalanje"
HISTORY_FILE="$STATE_DIR/history.log"

# ─── Options ───
MODE=""; DIR="/opt/kalanje"; DIR_SET=0; REF=""; SOURCE=""; CHANNEL=""; AUTO_UPDATE=""; IN_PLACE=0; PREV_COMMIT=""
DOMAIN=""; ACME_EMAIL=""; ADMIN_EMAIL=""; TLS="acme"
CENTRAL=""; CODE=""; EDGE_IP=""; EDGE_HOST="kalanje.ecole"; MODEM=""
HTTP_PORT=""; HTTPS_PORT=""; IMAGES="auto"; IMAGES_SET=0; REGISTRY="ghcr.io/optimiumnexusllc"
HARDEN=0; SSH_USER=""; SSH_PORT="22"
YES=0; DRY_RUN=0; SKIP_DNS=0; NO_SYSTEMD=0
SMS_URL=""; SMS_TOKEN=""; SMS_SENDER=""; SMS_SENDER_API_URL=""
SMTP_HOST=""; SMTP_PORT=""; SMTP_USER=""; SMTP_PASS=""

usage() {
  cat <<'TXT'
Kalanjɛ — installateur tout-en-un (installation, mise à jour, mise en service)

  install.sh                         assistant interactif
  install.sh central --domain <domaine> --email <email ACME> --admin <email super-admin> [options]
  install.sh edge    --central <https://api.domaine> --code <KJ-…> [--ip <IP>] [options]

  Lancé depuis un clone git, ce clone devient l'installation (sinon le dépôt est cloné dans --dir).

Serveur central
  --domain D            Domaine principal (DNS : D, admin.D, api.D, parents.D et *.D vers ce serveur)
  --email E             Adresse pour Let's Encrypt
  --admin E             E-mail du premier super-administrateur (mot de passe provisoire généré)
  --tls acme|internal   acme (défaut, Let's Encrypt) ou internal (préproduction, autorité locale)
  --http-port N, --https-port N   Ports publics du serveur central (défaut 80 et 443 ; autres ports : derrière
                        un autre proxy ou avec --tls internal, Let's Encrypt exigeant 80 et 443)
  --sms-url U --sms-token T --sms-sender S     Passerelle SMS (HTTP)
  --sms-sender-api U    API d'enregistrement des noms d'expéditeur du fournisseur (facultatif)
  --smtp-host H --smtp-port P --smtp-user U --smtp-pass P

Instance locale
  --central URL         URL de l'API du serveur central (ex. https://api.kalanje.com)
  --code KJ-…           Code d'enrôlement (console › Synchronisation › Enrôler)
  --ip IP               IP fixe du serveur sur le réseau de l'école (détectée sinon)
  --modem PORT          Modem GSM / clé 3G (ex. /dev/ttyUSB0) : SMS aux familles pendant une coupure d’Internet (détecté sinon)
  --host NOM            Nom local (défaut : kalanje.ecole)

Commun
  --dir D               Répertoire d'installation (défaut : installation existante, clone courant ou /opt/kalanje)
  --channel C           stable (dernière version publiée vX.Y.Z, défaut) ou main (développement)
  --ref R               Version précise : étiquette (v1.2.0), branche ou commit (prioritaire sur --channel)
  --auto-update         Mises à jour automatiques hebdomadaires (dimanche 03:30, sauvegarde et retour arrière)
  --no-auto-update      Les désactiver (défaut : activées sur une instance locale, désactivées sur le central)
  --source CHEMIN       Utiliser une copie locale du code au lieu de git (tests, réseau coupé)
  --images auto|pull|build   Images publiées (pull), compilation locale (build) ou auto (défaut)
  --harden --ssh-user U [--ssh-port P]   Durcir le serveur (pare-feu, SSH par clé, fail2ban, mises à jour)
  --skip-dns-check      Ne pas vérifier les enregistrements DNS
  --no-systemd          Ne pas installer les tâches planifiées (conteneurs, tests)
  --yes                 Aucune question
  --dry-run             Afficher ce qui serait fait, sans rien modifier
  --version             Version de l'installateur
TXT
}

# ─── Affichage ───
if [[ -t 1 ]]; then B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; C=$'\e[36m'; D=$'\e[2m'; N=$'\e[0m'; else B=; G=; Y=; R=; C=; D=; N=; fi
STEP=0
step() { STEP=$((STEP + 1)); printf '\n%s[%02d] %s%s\n' "$B$C" "$STEP" "$*" "$N"; }
ok()   { printf '  %s✔%s %s\n' "$G" "$N" "$*"; }
info() { printf '  %s·%s %s\n' "$D" "$N" "$*"; }
warn() { printf '  %s⚠ %s%s\n' "$Y" "$*" "$N"; }
die()  { printf '\n%s✘ %s%s\n' "$R" "$*" "$N" >&2; exit 1; }
run()  { if (( DRY_RUN )); then printf '  %s[simulation]%s %s\n' "$D" "$N" "$*"; else "$@"; fi; }
on_error() {
  local code=$? line=${1:-?}
  printf '\n%s✘ Échec à l’étape %s (ligne %s, code %s).%s\n' "$R" "$STEP" "$line" "$code" "$N" >&2
  history_log "échec (étape $STEP, ligne $line)"
  printf '  Journal complet : %s\n  Diagnostic     : kalanjectl doctor   (ou %s/ops/kalanjectl doctor)\n  L’installateur peut être relancé sans risque : il reprend là où il s’est arrêté.\n' "$LOG_FILE" "$DIR" >&2
  exit "$code"
}
trap 'on_error $LINENO' ERR

ask() { # ask "Question" VAR [défaut]
  local q="$1" var="$2" def="${3:-}" ans=""
  if (( YES )) || [[ ! -r /dev/tty ]]; then printf -v "$var" '%s' "$def"; return; fi
  read -r -p "  ? $q${def:+ [$def]} : " ans </dev/tty || true
  printf -v "$var" '%s' "${ans:-$def}"
}
rand() { openssl rand -base64 48 | tr -d '/+=\n' | cut -c1-"${1:-48}"; }

# ─── Lecture des options ───
parse_args() {
  if [[ $# -eq 0 ]]; then WIZARD=1; return; fi
  case "$1" in
    central|edge) MODE="$1"; shift ;; -h|--help) usage; exit 0 ;; --version) echo "$INSTALLER_VERSION"; exit 0 ;;
    -*) ;;  # options sans mode : installation existante (mode relu) ou assistant
    *) usage; die "Premier argument attendu : central ou edge" ;;
  esac
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --domain) DOMAIN="${2,,}"; shift ;; --email) ACME_EMAIL="$2"; shift ;; --admin) ADMIN_EMAIL="${2,,}"; shift ;;
      --tls) TLS="$2"; TLS_SET=1; shift ;; --http-port) HTTP_PORT="$2"; shift ;; --https-port) HTTPS_PORT="$2"; shift ;; --central) CENTRAL="${2%/}"; shift ;; --code) CODE="${2^^}"; shift ;;
      --ip) EDGE_IP="$2"; shift ;; --modem) MODEM="$2"; shift ;; --host) EDGE_HOST="$2"; shift ;; --dir) DIR="$2"; DIR_SET=1; shift ;; --ref) REF="$2"; shift ;; --channel) CHANNEL="$2"; shift ;;
      --auto-update) AUTO_UPDATE=1 ;; --no-auto-update) AUTO_UPDATE=0 ;;
      --source) SOURCE="$2"; shift ;; --images) IMAGES="$2"; IMAGES_SET=1; shift ;; --registry) REGISTRY="$2"; shift ;;
      --harden) HARDEN=1 ;; --ssh-user) SSH_USER="$2"; shift ;; --ssh-port) SSH_PORT="$2"; shift ;;
      --sms-url) SMS_URL="$2"; shift ;; --sms-token) SMS_TOKEN="$2"; shift ;; --sms-sender) SMS_SENDER="$2"; shift ;;
      --sms-sender-api) SMS_SENDER_API_URL="$2"; shift ;;
      --smtp-host) SMTP_HOST="$2"; shift ;; --smtp-port) SMTP_PORT="$2"; shift ;; --smtp-user) SMTP_USER="$2"; shift ;; --smtp-pass) SMTP_PASS="$2"; shift ;;
      --skip-dns-check) SKIP_DNS=1 ;; --no-systemd) NO_SYSTEMD=1 ;; --yes|-y) YES=1 ;; --dry-run) DRY_RUN=1 ;;
      -h|--help) usage; exit 0 ;;
      *) die "Option inconnue : $1 (voir --help)" ;;
    esac
    shift
  done
  [[ "$TLS" =~ ^(acme|internal)$ ]] || die "--tls : acme ou internal"
  [[ "$IMAGES" =~ ^(auto|pull|build)$ ]] || die "--images : auto, pull ou build"
  [[ -z "$CHANNEL" || "$CHANNEL" =~ ^(stable|main)$ ]] || die "--channel : stable ou main"
  [[ -n "$MODE" ]] || WIZARD=1
}
WIZARD=0; TLS_SET=0

# ─── Assistant interactif (installateur lancé sans argument) ───
wizard() {
  [[ -r /dev/tty ]] || { usage; die "Aucun terminal : précisez les options (voir --help)"; }
  printf '%sAssistant d’installation de Kalanjɛ%s\n' "$B" "$N"
  local m yn
  ask "Installer le serveur central (1) ou l'instance locale d'un établissement (2)" m 1
  if [[ "$m" == 2 || "$m" == edge ]]; then
    MODE=edge
    ask "URL de l'API du serveur central" CENTRAL "https://api.kalanje.com"
    ask "Code d'enrôlement (console › Synchronisation › Enrôler)" CODE; CODE="${CODE^^}"
    ask "Mises à jour automatiques (recommandé dans un établissement) o/n" yn o; [[ "$yn" =~ ^[oOyY] ]] && AUTO_UPDATE=1 || AUTO_UPDATE=0
  else
    MODE=central
    ask "Domaine principal (ex. kalanje.com)" DOMAIN; DOMAIN="${DOMAIN,,}"
    ask "E-mail pour les certificats HTTPS" ACME_EMAIL "ops@$DOMAIN"
    ask "E-mail du super-administrateur" ADMIN_EMAIL "admin@$DOMAIN"
    ask "Certificats : acme (Let's Encrypt, production) ou internal (préproduction)" TLS acme
    ask "URL de la passerelle SMS (vide pour plus tard)" SMS_URL ""
    [[ -z "$SMS_URL" ]] || ask "Jeton de la passerelle SMS" SMS_TOKEN ""
    ask "Durcir le serveur (pare-feu, SSH par clé, fail2ban) o/n" yn n
    if [[ "$yn" =~ ^[oOyY] ]]; then HARDEN=1; ask "Utilisateur SSH (sudo, avec clé)" SSH_USER "${SUDO_USER:-}"; fi
    ask "Mises à jour automatiques hebdomadaires o/n" yn n; [[ "$yn" =~ ^[oOyY] ]] && AUTO_UPDATE=1 || AUTO_UPDATE=0
  fi
}

# ─── Configuration persistante, emplacement, version ───
load_conf() { # valeurs de l'installation existante, sauf options explicites
  [[ -r "$CONF_FILE" ]] || return 0
  local k v
  while IFS='=' read -r k v; do
    case "$k" in
      KALANJE_DIR) (( DIR_SET )) || { DIR="$v"; DIR_SET=2; } ;;
      KALANJE_MODE) [[ -n "$MODE" ]] || MODE="$v" ;;
      KALANJE_CHANNEL) [[ -n "$CHANNEL" ]] || CHANNEL="$v" ;;
      KALANJE_AUTO_UPDATE) [[ -n "$AUTO_UPDATE" ]] || AUTO_UPDATE="$v" ;;
      KALANJE_IMAGES) (( IMAGES_SET )) || IMAGES="$v" ;;
      KALANJE_REPO) [[ -n "${KALANJE_REPO_URL:-}" ]] || REPO_URL="$v" ;;
    esac
  done < "$CONF_FILE"
}

detect_in_place() { # lancé depuis un clone git : ce clone devient l'installation
  (( DIR_SET )) && { (( DIR_SET == 2 )) && info "Installation existante : $DIR (pour installer ailleurs : --dir)"; return 0; }
  [[ -z "$SOURCE" ]] || return 0
  local self="${BASH_SOURCE[0]:-}"
  [[ -n "$self" && -f "$self" ]] || return 0
  local root; root=$(cd "$(dirname "$self")" && pwd)
  if [[ -d "$root/.git" && -f "$root/docker-compose.yml" && -f "$root/ops/kalanjectl" ]]; then
    DIR="$root"; IN_PLACE=1
  fi
}

origin_url() { if [[ -d "$DIR/.git" ]]; then git -C "$DIR" remote get-url origin 2>/dev/null || echo "$REPO_URL"; else echo "$REPO_URL"; fi; }

resolve_ref() { # --ref explicite, sinon canal : stable = dernière étiquette vX.Y.Z publiée, main = branche main
  case "$REF" in stable|latest) CHANNEL=stable; REF="" ;; esac
  [[ -n "$REF" ]] && return 0
  CHANNEL="${CHANNEL:-stable}"
  if [[ "$CHANNEL" == main ]]; then REF=main; return 0; fi
  local tag; tag=$(git ls-remote --tags --refs "$(origin_url)" 'v*' 2>/dev/null | awk -F/ '{print $NF}' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1 || true)
  if [[ -n "$tag" ]]; then REF="$tag"; info "Canal stable : dernière version publiée $tag"
  else REF=main; info "Canal stable : aucune version publiée pour l'instant, branche main"; fi
}

history_log() { # date|opération|depuis|vers|résultat
  (( DRY_RUN )) && return 0
  mkdir -p "$STATE_DIR"
  printf '%s|%s|%s|%s|%s\n' "$(date -Is)" "${KALANJE_ACTION:-installation}" "${PREV_COMMIT:--}" \
    "$(git -C "$DIR" describe --tags --always 2>/dev/null || echo "${REF:-?}")" "$1" >> "$HISTORY_FILE" 2>/dev/null || true
}

COMPOSE_FILE=""
compose() { (cd "$DIR" && docker compose -f "$COMPOSE_FILE" "$@"); }
set_env() { # set_env CLÉ VALEUR : remplace ou ajoute, sans jamais afficher la valeur
  local k="$1" v="$2" f="$DIR/.env"
  if (( DRY_RUN )); then info "[simulation] .env : $k=…"; return; fi
  touch "$f"; chmod 600 "$f"
  if grep -q "^$k=" "$f"; then
    local esc; esc=$(printf '%s' "$v" | sed -e 's/[\/&|]/\\&/g')
    sed -i "s|^$k=.*|$k=$esc|" "$f"
  else printf '%s=%s\n' "$k" "$v" >> "$f"; fi
}
get_env() { [[ -f "$DIR/.env" ]] && grep -E "^$1=" "$DIR/.env" | tail -1 | cut -d= -f2- || true; }
ensure_secret() { # génère un secret seulement s'il est absent : relancer l'installateur ne casse rien
  local k="$1" gen="$2"
  if [[ -z "$(get_env "$k")" ]]; then set_env "$k" "$($gen)"; info "$k généré"; else info "$k conservé"; fi
}
gen_pw() { rand 40; }
gen_key() { openssl rand -base64 32; }

# ─── 1. Contrôles préalables ───
preflight() {
  step "Contrôles préalables"
  (( DRY_RUN )) || [[ $EUID -eq 0 ]] || die "Exécutez en root (sudo)."
  [[ -r /etc/os-release ]] && . /etc/os-release
  case "${ID:-}" in
    ubuntu|debian) ok "Système : ${PRETTY_NAME:-$ID}" ;;
    *) warn "Système non testé (${PRETTY_NAME:-inconnu}) : Ubuntu 22.04/24.04 ou Debian 12 recommandés" ;;
  esac
  local arch; arch=$(uname -m)
  [[ "$arch" =~ ^(x86_64|aarch64|arm64)$ ]] && ok "Architecture : $arch" || die "Architecture non prise en charge : $arch"
  local mem_mb; mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
  local need=1800; [[ $MODE == central ]] && need=3800
  (( mem_mb >= need )) && ok "Mémoire : ${mem_mb} Mo" || warn "Mémoire : ${mem_mb} Mo (recommandé : $((need / 1000 + 1)) Go). La compilation locale peut échouer : préférez --images pull."
  local parent; parent=$(dirname "$DIR"); mkdir -p "$parent" 2>/dev/null || true
  local free_gb; free_gb=$(df -Pk "$parent" | awk 'NR==2 {print int($4/1048576)}')
  (( free_gb >= 15 )) && ok "Disque libre : ${free_gb} Go" || warn "Disque libre : ${free_gb} Go (recommandé : 20 Go et plus)"
  [[ -n "$HTTP_PORT" ]] || HTTP_PORT="$(get_env KALANJE_HTTP_PORT)"; HTTP_PORT="${HTTP_PORT:-80}"
  [[ -n "$HTTPS_PORT" ]] || HTTPS_PORT="$(get_env KALANJE_HTTPS_PORT)"; HTTPS_PORT="${HTTPS_PORT:-443}"
  [[ "$HTTP_PORT$HTTPS_PORT" =~ ^[0-9]+$ ]] && (( HTTP_PORT > 0 && HTTP_PORT < 65536 && HTTPS_PORT > 0 && HTTPS_PORT < 65536 )) || die "Ports invalides : --http-port / --https-port"
  [[ $MODE == edge ]] && { HTTP_PORT=80; HTTPS_PORT=443; }
  local ports=("$HTTP_PORT" "$HTTPS_PORT"); [[ $MODE == edge ]] && ports+=(8443)
  for p in "${ports[@]}"; do
    local used=""; command -v ss >/dev/null && used=$(ss -ltnpH "sport = :$p" 2>/dev/null || true)
    if [[ -n "$used" ]]; then
      if [[ "$used" =~ docker-proxy|caddy ]]; then info "Port $p : déjà utilisé par Kalanjɛ (mise à jour)"
      else die "Port $p occupé par un autre service ($(ss -ltnpH "sport = :$p" | awk '{print $NF}' | head -1)). Libérez-le puis relancez."; fi
    else ok "Port $p libre"; fi
  done
  # Installation existante : paramètres relus dans .env (relancer sans argument = mise à jour ou réparation)
  if [[ $MODE == central ]]; then
    [[ -n "$DOMAIN" ]] || DOMAIN="$(get_env DOMAIN)"
    [[ -n "$ACME_EMAIL" ]] || ACME_EMAIL="$(get_env ACME_EMAIL)"
    if (( ! TLS_SET )) && [[ "$(get_env KALANJE_TLS)" == local_certs ]]; then TLS=internal; fi
    [[ -n "$ADMIN_EMAIL" || -z "$(get_env DOMAIN)" ]] || ADMIN_EMAIL="admin@$DOMAIN"   # super-administrateur existant : inchangé
  else
    [[ -n "$CENTRAL" ]] || CENTRAL="$(get_env CENTRAL_URL)"
    [[ -n "$EDGE_IP" ]] || EDGE_IP="$(get_env EDGE_IP)"
    [[ -z "$(get_env EDGE_HOST)" ]] || EDGE_HOST="$(get_env EDGE_HOST)"
  fi
  if [[ $MODE == central ]]; then
    [[ -n "$DOMAIN" ]] || ask "Domaine principal (ex. kalanje.com)" DOMAIN
    [[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || die "Domaine invalide : '$DOMAIN'"
    [[ -n "$ACME_EMAIL" ]] || ask "E-mail pour les certificats HTTPS" ACME_EMAIL "ops@$DOMAIN"
    [[ -n "$ADMIN_EMAIL" ]] || ask "E-mail du super-administrateur" ADMIN_EMAIL "admin@$DOMAIN"
    [[ "$ADMIN_EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || die "E-mail du super-administrateur invalide"
    COMPOSE_FILE="docker-compose.yml"
  else
    [[ -n "$CENTRAL" ]] || ask "URL de l'API du serveur central" CENTRAL "https://api.kalanje.com"
    [[ "$CENTRAL" =~ ^https:// ]] || die "--central doit commencer par https://"
    if [[ -z "$CODE" && -z "$(get_env NODE_ID)" ]]; then ask "Code d'enrôlement (KJ-…)" CODE; CODE="${CODE^^}"; fi
    [[ -z "$CODE" || "$CODE" =~ ^KJ(-[A-Z0-9]{4}){4}$ ]] || die "Code d'enrôlement invalide (format KJ-XXXX-XXXX-XXXX-XXXX)"
    if [[ -z "$EDGE_IP" ]]; then EDGE_IP=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if ($i=="src") print $(i+1)}' | head -1); fi
    [[ "$EDGE_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Adresse IP locale introuvable : précisez --ip"
    ok "Adresse sur le réseau de l'école : $EDGE_IP (à fixer dans le routeur : réservation DHCP)"
    detect_modem
    COMPOSE_FILE="docker-compose.edge.yml"
  fi
}

# Modem GSM / clé 3G pour prévenir les familles par SMS pendant une coupure d'Internet
detect_modem() {
  [[ -n "$MODEM" ]] || MODEM="$(get_env KALANJE_MODEM_DEVICE)"
  if [[ -z "$MODEM" ]]; then
    local c
    for c in /dev/serial/by-id/*; do
      [[ -e "$c" ]] || continue
      if [[ "$c" =~ (Huawei|HUAWEI|ZTE|SIMCOM|SimTech|Quectel|Sierra|modem|Modem|GSM) ]]; then MODEM="$c"; break; fi
    done
    [[ -n "$MODEM" ]] || for c in /dev/ttyUSB0 /dev/ttyACM0; do [[ -e "$c" ]] && { MODEM="$c"; break; }; done
  fi
  if [[ -n "$MODEM" ]]; then
    [[ -e "$MODEM" ]] || die "Modem introuvable : $MODEM"
    ok "Modem GSM : $MODEM (dans la console : Canaux de communication › Modem GSM local › /dev/kalanje-modem)"
  else
    info "Aucun modem GSM détecté (facultatif : --modem /dev/ttyUSB0 pour les SMS hors connexion)"
  fi
}

# ─── 2. DNS (serveur central) ───
public_ip() {
  local ip=""
  for u in https://api.ipify.org https://ifconfig.me https://icanhazip.com; do ip=$(curl -fsS4 --max-time 6 "$u" 2>/dev/null | tr -d '[:space:]') && [[ "$ip" =~ ^[0-9.]+$ ]] && break; ip=""; done
  printf '%s' "${ip:-$(hostname -I 2>/dev/null | awk '{print $1}')}"
}
dns_check() {
  [[ $MODE == central ]] || return 0
  step "Vérification des enregistrements DNS"
  if (( SKIP_DNS )); then info "ignorée (--skip-dns-check)"; return; fi
  if [[ $TLS == internal ]]; then info "ignorée (--tls internal : préproduction)"; return; fi
  local ip; ip=$(public_ip); info "Adresse publique de ce serveur : ${ip:-inconnue}"
  local bad=0 probe; probe="verif-$(rand 6 | tr '[:upper:]' '[:lower:]').$DOMAIN"
  for h in "$DOMAIN" "admin.$DOMAIN" "api.$DOMAIN" "parents.$DOMAIN" "$probe"; do
    local got; got=$(getent ahostsv4 "$h" 2>/dev/null | awk 'NR==1 {print $1}')
    local label="$h"; [[ "$h" == "$probe" ]] && label="*.$DOMAIN (établissements)"
    if [[ -n "$got" && "$got" == "$ip" ]]; then ok "$label → $got"; else warn "$label → ${got:-introuvable} (attendu : $ip)"; bad=1; fi
  done
  if (( bad )); then
    cat <<TXT

  Créez chez votre fournisseur de domaine ces enregistrements de type A (TTL 300) :
      $DOMAIN            A   $ip
      admin.$DOMAIN      A   $ip
      api.$DOMAIN        A   $ip
      parents.$DOMAIN    A   $ip
      *.$DOMAIN          A   $ip      (un environnement par établissement)
  puis relancez l'installateur (ou ajoutez --skip-dns-check pour passer outre).
TXT
    die "DNS incomplet : les certificats HTTPS ne pourraient pas être émis."
  fi
}

# ─── 3. Paquets et Docker ───
install_packages() {
  step "Paquets système et Docker"
  if command -v apt-get >/dev/null; then
    run env DEBIAN_FRONTEND=noninteractive apt-get update -qq
    run env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ca-certificates curl git openssl jq cron iproute2 tzdata >/dev/null
    ok "Outils système"
  fi
  if ! command -v docker >/dev/null; then
    info "Installation de Docker (dépôt officiel)…"
    if (( DRY_RUN )); then info "[simulation] curl -fsSL https://get.docker.com | sh"; else curl -fsSL https://get.docker.com | sh >/dev/null; fi
  fi
  (( DRY_RUN )) || docker compose version >/dev/null 2>&1 || die "Plugin « docker compose » absent"
  run systemctl enable --now docker >/dev/null 2>&1 || true
  ok "Docker $( (docker version --format '{{.Server.Version}}' 2>/dev/null) || echo '?') et Compose"
  # L'heure exacte est indispensable à la double authentification (codes TOTP)
  if command -v timedatectl >/dev/null; then run timedatectl set-ntp true >/dev/null 2>&1 || true; ok "Synchronisation de l'heure (NTP) activée"; fi
}

harden() {
  (( HARDEN )) || return 0
  step "Durcissement du serveur"
  [[ -n "$SSH_USER" ]] || die "--harden nécessite --ssh-user (utilisateur sudo disposant d'une clé SSH)"
  local extra=""; [[ $MODE == edge ]] && extra="8443"
  run env EXTRA_PORTS="$extra" bash "$DIR/ops/harden-vps.sh" "$SSH_USER" "$SSH_PORT"
  ok "Pare-feu, SSH par clé, fail2ban, mises à jour de sécurité automatiques"
}

# ─── 4. Code source ───
checkout_ref() {
  if (( DRY_RUN )); then info "[simulation] git checkout $REF"; return 0; fi
  if git -C "$DIR" show-ref --verify --quiet "refs/remotes/origin/$REF"; then git -C "$DIR" checkout --quiet --force -B "$REF" "origin/$REF"
  elif git -C "$DIR" show-ref --verify --quiet "refs/tags/$REF"; then git -C "$DIR" checkout --quiet --force --detach "refs/tags/$REF"
  else git -C "$DIR" checkout --quiet --force --detach "$REF" || die "Version introuvable : $REF"; fi
}

fetch_source() {
  # Un dépôt cloné par un autre utilisateur (sudo ./install.sh) doit rester utilisable par root
  (( DRY_RUN )) || git config --global --get-all safe.directory 2>/dev/null | grep -qxF "$DIR" || git config --global --add safe.directory "$DIR" 2>/dev/null || true
  resolve_ref
  step "Code de la plateforme ($REF, dépôt $(origin_url))"
  if [[ -n "$SOURCE" && "$(readlink -f "$SOURCE")" == "$(readlink -f "$DIR" 2>/dev/null)" ]]; then
    ok "Code déjà en place ($DIR)"
  elif [[ -n "$SOURCE" ]]; then
    run mkdir -p "$DIR"
    if (( ! DRY_RUN )); then tar -C "$SOURCE" --exclude=node_modules --exclude=.git --exclude=dist --exclude=.env -cf - . | tar -C "$DIR" -xf -; fi
    ok "Copié depuis $SOURCE (sans git : mises à jour par --source)"
  elif [[ -d "$DIR/.git" ]]; then
    PREV_COMMIT=$(git -C "$DIR" describe --tags --always 2>/dev/null || true)
    run git -C "$DIR" fetch --quiet --tags --force --prune origin
    if [[ -n "$(git -C "$DIR" status --porcelain --untracked-files=no 2>/dev/null)" ]]; then
      warn "Modifications locales dans $DIR : code conservé tel quel (git -C $DIR stash pour les mettre de côté, puis relancer)"
    else
      checkout_ref
    fi
    local now; now=$(git -C "$DIR" describe --tags --always 2>/dev/null || echo "$REF")
    if [[ "$now" == "$PREV_COMMIT" ]]; then ok "Déjà à jour : $now$( (( IN_PLACE )) && echo ' (clone courant)')"
    else ok "Version : $now (précédente : ${PREV_COMMIT:-aucune})"; fi
  elif [[ -d "$DIR" && -n "$(ls -A "$DIR" 2>/dev/null)" ]]; then
    # Ancienne installation sans git (copie) : conversion en dépôt git ; .env et données conservés
    local tmp; tmp=$(mktemp -d)
    run git clone --quiet --no-checkout "$REPO_URL" "$tmp/depot"
    run mv "$tmp/depot/.git" "$DIR/.git"
    run git -C "$DIR" fetch --quiet --tags origin
    checkout_ref
    ok "Installation convertie en dépôt git ($REPO_URL)"
  else
    run git clone --quiet "$REPO_URL" "$DIR"
    checkout_ref
    ok "Dépôt cloné : $REPO_URL → $DIR ($(git -C "$DIR" describe --tags --always 2>/dev/null || echo "$REF"))"
  fi
  (( DRY_RUN )) || chmod 755 "$DIR/install.sh" "$DIR"/ops/*.sh "$DIR/ops/kalanjectl" 2>/dev/null || true
}

# ─── 5. Configuration et secrets ───
version_tag() { if [[ "$REF" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then echo "${REF#v}"; else echo "$REF" | tr '/' '-'; fi; }

configure() {
  step "Configuration et secrets"
  (( DRY_RUN )) || { umask 077; touch "$DIR/.env"; chmod 600 "$DIR/.env"; }
  set_env KALANJE_REGISTRY "$REGISTRY"
  set_env KALANJE_VERSION "$(version_tag)"
  for k in DB_ADMIN_PASSWORD DB_APP_PASSWORD JWT_SECRET JWT_REFRESH_SECRET BACKUP_PASSPHRASE; do ensure_secret "$k" gen_pw; done
  if [[ $MODE == central ]]; then
    ensure_secret ENCRYPTION_KEY gen_key
    set_env DOMAIN "$DOMAIN"; set_env ACME_EMAIL "$ACME_EMAIL"
    set_env KALANJE_HTTP_PORT "$HTTP_PORT"; set_env KALANJE_HTTPS_PORT "$HTTPS_PORT"
    [[ $HTTPS_PORT == 443 || $TLS == internal ]] || warn "Port HTTPS $HTTPS_PORT : Let's Encrypt ne pourra délivrer les certificats que si un proxy en amont relaie les ports 80 et 443"
    if [[ $TLS == internal ]]; then set_env KALANJE_TLS local_certs; set_env KALANJE_TLS_ARG ""; else set_env KALANJE_TLS email; set_env KALANJE_TLS_ARG "$ACME_EMAIL"; fi
    [[ -n "$(get_env MFA_REQUIRED_ROLES)" ]] || set_env MFA_REQUIRED_ROLES "SUPER_ADMIN,SCHOOL_ADMIN"
    if [[ -n "$SMS_URL" ]]; then set_env SMS_PROVIDER http; set_env SMS_HTTP_URL "$SMS_URL"; fi
    [[ -z "$SMS_TOKEN" ]] || set_env SMS_HTTP_TOKEN "$SMS_TOKEN"
    [[ -z "$SMS_SENDER" ]] || set_env SMS_SENDER "$SMS_SENDER"
    [[ -z "$SMS_SENDER_API_URL" ]] || set_env SMS_SENDER_API_URL "$SMS_SENDER_API_URL"
    [[ -z "$SMTP_HOST" ]] || { set_env SMTP_HOST "$SMTP_HOST"; set_env SMTP_PORT "${SMTP_PORT:-587}"; set_env SMTP_USER "$SMTP_USER"; set_env SMTP_PASS "$SMTP_PASS"; }
    [[ -n "$(get_env SMS_PROVIDER)" ]] || { set_env SMS_PROVIDER console; warn "Aucune passerelle SMS : les SMS sont journalisés, pas envoyés (option --sms-url)"; }
  else
    set_env EDGE_IP "$EDGE_IP"; set_env EDGE_HOST "$EDGE_HOST"; set_env CENTRAL_URL "$CENTRAL"
    [[ -z "$MODEM" ]] || set_env KALANJE_MODEM_DEVICE "$MODEM"
    if [[ -n "$CODE" ]]; then enroll; else ok "Instance déjà enrôlée ($(get_env NODE_ID))"; fi
  fi
  ok "Fichier $DIR/.env (droits 600, jamais affiché)"
}

enroll() {
  info "Enrôlement auprès de $CENTRAL…"
  if (( DRY_RUN )); then info "[simulation] POST $CENTRAL/api/sync/enroll"; return; fi
  local res code
  res=$(curl -sS --max-time 30 -w '\n%{http_code}' -H 'Content-Type: application/json' -d "{\"code\":\"$CODE\"}" "$CENTRAL/api/sync/enroll") || die "Serveur central injoignable ($CENTRAL). Vérifiez l'accès Internet de l'établissement."
  code=$(tail -1 <<<"$res"); res=$(sed '$d' <<<"$res")
  [[ "$code" == "200" ]] || die "Enrôlement refusé ($code) : $(jq -r '.error // .' <<<"$res" 2>/dev/null)"
  [[ -n "$(jq -r '.encryptionKey // empty' <<<"$res")" ]] || die "Le serveur central n'a pas de clé de chiffrement (ENCRYPTION_KEY) : corrigez-le avant d'enrôler une instance."
  set_env NODE_ID "$(jq -r .nodeId <<<"$res")"
  set_env SYNC_TOKEN "$(jq -r .syncToken <<<"$res")"
  set_env ENCRYPTION_KEY "$(jq -r .encryptionKey <<<"$res")"
  set_env CENTRAL_URL "$(jq -r .centralUrl <<<"$res")"
  ok "Instance enrôlée pour : $(jq -r '.school.name' <<<"$res")"
}

# ─── 6. Images et démarrage ───
images() {
  step "Images des applications"
  local svc=(api web admin)
  if [[ $IMAGES != build ]]; then
    if (( DRY_RUN )); then info "[simulation] docker compose pull ${svc[*]}"; ok "simulation"; return; fi
    if compose pull --quiet "${svc[@]}" 2>>"$LOG_FILE"; then ok "Images publiées téléchargées ($REGISTRY, version $(get_env KALANJE_VERSION))"; return; fi
    [[ $IMAGES == pull ]] && die "Images introuvables pour la version $(get_env KALANJE_VERSION) (--images build pour compiler)"
    warn "Images publiées indisponibles pour cette version : compilation locale (5 à 15 minutes)"
  fi
  run compose build --pull "${svc[@]}" >>"$LOG_FILE" 2>&1
  ok "Images compilées localement"
}

wait_healthy() {
  (( DRY_RUN )) && return 0
  local t=0
  printf '  · Attente de l’API'
  until [[ "$(compose exec -T api wget -qO- http://127.0.0.1:4000/api/health 2>/dev/null || true)" == *'"ok"'* ]]; do
    t=$((t + 3)); printf '.'; sleep 3
    (( t < 240 )) || { echo; compose logs --tail 40 api >&2; die "L'API ne répond pas après 4 minutes (voir les journaux ci-dessus)"; }
  done
  echo; ok "API opérationnelle (migrations de la base appliquées)"
}

start() {
  step "Démarrage de la plateforme"
  (( DRY_RUN )) && info "[simulation] docker compose up -d --remove-orphans"
  (( DRY_RUN )) || compose up -d --remove-orphans >>"$LOG_FILE" 2>&1
  wait_healthy
  (( DRY_RUN )) || compose ps --format '  {{.Service}}\t{{.Status}}' 2>/dev/null || true
}

CREDENTIALS=""
super_admin() {
  [[ $MODE == central ]] || return 0
  step "Super-administrateur"
  (( DRY_RUN )) && { info "[simulation] création de $ADMIN_EMAIL"; return; }
  local n; n=$(compose exec -T db psql -U kalanje -d kalanje -Atc "SELECT count(*) FROM users WHERE role = 'SUPER_ADMIN'")
  if [[ "$n" != "0" ]]; then ok "Déjà présent ($n compte(s)) : aucun changement"; return; fi
  local out; out=$(compose exec -T api node dist/cli/create-super-admin.js "$ADMIN_EMAIL" 2>&1) || die "Création impossible : $out"
  local pw; pw=$(grep -oE 'une seule fois\) : .*' <<<"$out" | sed 's/.*: //')
  CREDENTIALS="/root/kalanje-identifiants.txt"
  umask 077
  printf 'Kalanjɛ — identifiants initiaux (%s)\nConsole : https://admin.%s\nSuper-administrateur : %s\nMot de passe provisoire : %s\n(à changer à la première connexion ; double authentification exigée ensuite)\n\nSupprimez ce fichier après usage : shred -u %s\n' \
    "$(date -Is)" "$DOMAIN" "$ADMIN_EMAIL" "$pw" "$CREDENTIALS" > "$CREDENTIALS"
  ok "$ADMIN_EMAIL créé ; mot de passe provisoire dans $CREDENTIALS (lisible par root uniquement)"
}

# ─── 7. Exploitation automatisée ───
system_integration() {
  step "Exploitation automatisée"
  run ln -sf "$DIR/ops/kalanjectl" /usr/local/bin/kalanjectl
  if (( ! DRY_RUN )); then
    mkdir -p "$STATE_DIR"
    printf 'KALANJE_DIR=%s\nKALANJE_MODE=%s\nKALANJE_COMPOSE=%s\nKALANJE_CHANNEL=%s\nKALANJE_AUTO_UPDATE=%s\nKALANJE_IMAGES=%s\nKALANJE_REPO=%s\n' \
      "$DIR" "$MODE" "$COMPOSE_FILE" "${CHANNEL:-stable}" "$AUTO_UPDATE" "$IMAGES" "$(origin_url)" > "$CONF_FILE"
  fi
  ok "Commande kalanjectl installée (status, update, backup, restore, doctor, smoke…)"
  if (( NO_SYSTEMD )) || ! command -v systemctl >/dev/null || [[ ! -d /run/systemd/system ]]; then warn "systemd absent : tâches planifiées non installées"; return; fi
  local backup_time='01:30'; [[ $MODE == central ]] && backup_time='02:15'
  unit() { if (( DRY_RUN )); then info "[simulation] /etc/systemd/system/$1"; else cat > "/etc/systemd/system/$1"; fi; }
  unit kalanje.service <<UNIT
[Unit]
Description=Kalanjɛ (plateforme scolaire)
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target
[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=$DIR
ExecStart=/usr/bin/docker compose -f $COMPOSE_FILE up -d --remove-orphans
ExecStop=/usr/bin/docker compose -f $COMPOSE_FILE stop
TimeoutStartSec=600
[Install]
WantedBy=multi-user.target
UNIT
  unit kalanje-backup.service <<UNIT
[Unit]
Description=Kalanjɛ — sauvegarde chiffrée
[Service]
Type=oneshot
ExecStart=/usr/local/bin/kalanjectl backup
UNIT
  unit kalanje-backup.timer <<UNIT
[Unit]
Description=Kalanjɛ — sauvegarde quotidienne
[Timer]
OnCalendar=*-*-* $backup_time
RandomizedDelaySec=10m
Persistent=true
[Install]
WantedBy=timers.target
UNIT
  unit kalanje-health.service <<UNIT
[Unit]
Description=Kalanjɛ — surveillance et auto-réparation
[Service]
Type=oneshot
ExecStart=/usr/local/bin/kalanjectl health --repair
UNIT
  unit kalanje-health.timer <<UNIT
[Unit]
Description=Kalanjɛ — surveillance toutes les 5 minutes
[Timer]
OnBootSec=3min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
UNIT
  if (( ! DRY_RUN )); then
    cat > /etc/logrotate.d/kalanje <<'ROT'
/var/log/kalanje*.log {
  weekly
  rotate 8
  compress
  missingok
  notifempty
}
ROT
    systemctl daemon-reload
    systemctl enable kalanje.service kalanje-backup.timer kalanje-health.timer >/dev/null 2>&1
    systemctl start kalanje-backup.timer kalanje-health.timer
  fi
  ok "Démarrage automatique, sauvegarde chiffrée quotidienne ($backup_time), surveillance toutes les 5 min"
  if [[ "$AUTO_UPDATE" == 1 ]]; then
    unit kalanje-update.service <<UNIT
[Unit]
Description=Kalanjɛ — mise à jour automatique (sauvegarde, mise à jour, tests, retour arrière si échec)
After=network-online.target docker.service
Wants=network-online.target
[Service]
Type=oneshot
ExecStart=/usr/local/bin/kalanjectl update --auto
TimeoutStartSec=3600
UNIT
    unit kalanje-update.timer <<UNIT
[Unit]
Description=Kalanjɛ — mise à jour automatique hebdomadaire
[Timer]
OnCalendar=Sun *-*-* 03:30
RandomizedDelaySec=45m
Persistent=true
[Install]
WantedBy=timers.target
UNIT
    (( DRY_RUN )) || { systemctl daemon-reload; systemctl enable --now kalanje-update.timer >/dev/null 2>&1; }
    ok "Mises à jour automatiques : chaque dimanche vers 03:30 (canal ${CHANNEL:-stable}), avec sauvegarde et retour arrière"
  else
    if (( ! DRY_RUN )) && [[ -f /etc/systemd/system/kalanje-update.timer ]]; then
      systemctl disable --now kalanje-update.timer >/dev/null 2>&1 || true
      rm -f /etc/systemd/system/kalanje-update.timer /etc/systemd/system/kalanje-update.service; systemctl daemon-reload
    fi
    info "Mises à jour automatiques désactivées (manuelles : kalanjectl update ; activer : --auto-update)"
  fi
}

edge_finish() {
  [[ $MODE == edge ]] || return 0
  step "Réseau de l'école et première synchronisation"
  (( DRY_RUN )) && return 0
  local t=0
  until compose exec -T caddy test -f /data/caddy/pki/authorities/local/root.crt 2>/dev/null; do sleep 2; t=$((t + 2)); (( t < 60 )) || break; done
  compose exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > "$DIR/kalanje-racine.crt" 2>/dev/null && ok "Certificat racine de l'école : http://$EDGE_IP/kalanje-racine.crt"
  t=0; printf '  · Première synchronisation'
  until [[ "$(compose exec -T db psql -U kalanje -d kalanje -Atc "SELECT value FROM sync_state WHERE key = 'last_success_at'" 2>/dev/null)" =~ ^20 ]]; do
    printf '.'; sleep 5; t=$((t + 5)); (( t < 180 )) || { echo; warn "Pas encore synchronisée (connexion Internet ?) : elle se fera automatiquement dès que possible"; return 0; }
  done
  echo; ok "Données de l'établissement synchronisées : la plateforme fonctionne désormais même sans Internet"
}

smoke() {
  step "Tests de fumée"
  (( DRY_RUN )) && { info "[simulation] ops/smoke-test.sh"; return; }
  if [[ $MODE == central ]]; then
    local extra=(--port "${HTTPS_PORT:-443}"); [[ $TLS == internal ]] && extra+=(--insecure --resolve 127.0.0.1)
    bash "$DIR/ops/smoke-test.sh" central "$DOMAIN" "${extra[@]}" || die "Tests de fumée en échec (voir ci-dessus)"
  else
    bash "$DIR/ops/smoke-test.sh" edge "$EDGE_IP" || die "Tests de fumée en échec (voir ci-dessus)"
  fi
}

summary() {
  local line; line=$(printf '═%.0s' {1..78})
  printf '\n%s%s%s\n' "$G" "$line" "$N"
  printf '%s  Kalanjɛ est installé et opérationnel.%s\n\n' "$B" "$N"
  if [[ $MODE == central ]]; then
    local P=""; [[ "${HTTPS_PORT:-443}" == 443 ]] || P=":$HTTPS_PORT"
    printf '  Console d’administration : https://admin.%s%s\n' "$DOMAIN" "$P"
    printf '  Espace parents           : https://parents.%s%s   (et https://<établissement>.%s%s)\n' "$DOMAIN" "$P" "$DOMAIN" "$P"
    printf '  API (mobile, instances)  : https://api.%s%s\n' "$DOMAIN" "$P"
    [[ -n "$CREDENTIALS" ]] && printf '  Identifiants initiaux    : %s\n' "$CREDENTIALS"
    printf '\n  Ensuite : connectez-vous, activez la double authentification, créez les établissements,\n  puis la marque (Personnalisation) et les instances locales (Synchronisation › Enrôler).\n'
  else
    printf '  Espace parents (réseau de l’école) : https://%s   ou https://%s\n' "$EDGE_IP" "$EDGE_HOST"
    printf '  Console (réseau de l’école)        : https://%s:8443\n' "$EDGE_IP"
    printf '  Certificat à installer sur chaque poste : http://%s/kalanje-racine.crt\n' "$EDGE_IP"
    printf '\n  Pensez à réserver l’adresse %s dans le routeur (DHCP) et à brancher le mini-PC sur un onduleur.\n' "$EDGE_IP"
  fi
  printf '\n  Version      : %s (canal %s)   Mises à jour automatiques : %s\n' "$(git -C "$DIR" describe --tags --always 2>/dev/null || echo "$REF")" "${CHANNEL:-stable}" "$([[ "$AUTO_UPDATE" == 1 ]] && echo 'activées (dimanche 03:30)' || echo 'désactivées')"
  printf '  Exploitation : kalanjectl status | update [--check] | rollback | backup | restore | doctor | history\n'
  printf '  Code         : %s (dépôt git)   Secrets : %s/.env (root)   Journal : %s\n' "$DIR" "$DIR" "$LOG_FILE"
  printf '%s%s%s\n' "$G" "$line" "$N"
}

main() {
  parse_args "$@"
  load_conf
  (( WIZARD )) && [[ -z "$MODE" ]] && wizard
  [[ -n "$MODE" ]] || { usage; die "Précisez central ou edge"; }
  [[ -n "$AUTO_UPDATE" ]] || { [[ $MODE == edge ]] && AUTO_UPDATE=1 || AUTO_UPDATE=0; }
  detect_in_place
  if (( ! DRY_RUN )); then mkdir -p "$(dirname "$LOG_FILE")"; exec > >(tee -a "$LOG_FILE") 2>&1; fi
  printf '%sKalanjɛ — installateur tout-en-un %s · mode %s%s%s\n' "$B" "$INSTALLER_VERSION" "$MODE" "$( (( DRY_RUN )) && echo ' · SIMULATION' )" "$N"
  preflight
  dns_check
  install_packages
  fetch_source
  harden
  configure
  images
  start
  super_admin
  system_integration
  edge_finish
  smoke
  history_log "succès"
  summary
}

# KALANJE_INSTALL_LIB=1 : charger les fonctions sans exécuter (tests automatisés)
[[ "${KALANJE_INSTALL_LIB:-}" == 1 ]] || main "$@"
