#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════
# Test de bout en bout du serveur web (Caddy) du serveur central.
#
# Lance le VRAI Caddyfile.central (autorité de certification locale à la place de Let's Encrypt),
# devant l'API réelle, et vérifie :
#   - certificats émis à la demande uniquement pour les domaines vérifiés et les établissements existants ;
#   - refus de tout autre nom (aucun certificat) ;
#   - routage /api → API, reste → portail ou console ;
#   - marque de l'établissement résolue par le nom d'hôte ;
#   - en-têtes de sécurité.
#
# Prérequis : API démarrée (API_URL), accès propriétaire à sa base (DATABASE_ADMIN_URL), curl, psql, python3.
# Usage : API_URL=http://127.0.0.1:4000 DATABASE_ADMIN_URL=postgres://… ops/test-caddy.sh
# ════════════════════════════════════════════════════════════════════
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
API_URL="${API_URL:-http://127.0.0.1:4000}"
: "${DATABASE_ADMIN_URL:?DATABASE_ADMIN_URL requis (insertion des domaines de test)}"
CADDY_VERSION="${CADDY_VERSION:-2.10.2}"
HTTP_PORT=18080; HTTPS_PORT=18443; WEB_PORT=18081; ADMIN_PORT=18082
export DOMAIN="${DOMAIN:-kalanje.com}"   # doit être celui de l API (variable DOMAIN), les noms sont résolus localement
WORK="$(mktemp -d)"
PIDS=()
cleanup() { [[ -n "${KEEP:-}" ]] && cp -r "$WORK" /tmp/caddy-test-keep; for p in "${PIDS[@]:-}"; do kill "$p" 2>/dev/null || true; done; rm -rf "$WORK"
  psql "$DATABASE_ADMIN_URL" -qAtc "DELETE FROM custom_domains WHERE domain LIKE '%.ecole-%.test'" >/dev/null 2>&1 || true; }
trap cleanup EXIT

ok=0; ko=0
pass() { echo "  ✔ $1"; ok=$((ok + 1)); }
fail() { echo "  ✘ $1"; ko=$((ko + 1)); }

# ─── Caddy ───
CADDY="${CADDY_BIN:-$(command -v caddy || true)}"
if [[ -z "$CADDY" ]]; then
  echo "→ Téléchargement de Caddy $CADDY_VERSION"
  arch=$(uname -m); [[ "$arch" == "x86_64" ]] && arch=amd64; [[ "$arch" == "aarch64" ]] && arch=arm64
  curl -fsSL "https://github.com/caddyserver/caddy/releases/download/v${CADDY_VERSION}/caddy_${CADDY_VERSION}_linux_${arch}.tar.gz" | tar -xz -C "$WORK" caddy
  CADDY="$WORK/caddy"
fi

echo "→ Validation des deux configurations"
for f in Caddyfile.central Caddyfile.edge; do
  if KALANJE_TLS_ARG=ops@kalanje.com EDGE_HOST=kalanje.ecole EDGE_IP=192.168.1.10 \
     "$CADDY" validate --adapter caddyfile --config "$ROOT/infra/caddy/$f" >/dev/null 2>&1; then pass "$f valide"; else fail "$f invalide"; fi
done

# ─── Données de test : un domaine vérifié, un non vérifié ───
SCHOOL=$(psql "$DATABASE_ADMIN_URL" -qAtc "SELECT id||'|'||slug FROM schools WHERE is_active ORDER BY created_at LIMIT 1")
SID="${SCHOOL%%|*}"; SLUG="${SCHOOL##*|}"
psql "$DATABASE_ADMIN_URL" -qAt >/dev/null <<SQL
DELETE FROM custom_domains WHERE domain LIKE '%.ecole-%.test';
INSERT INTO custom_domains (school_id, domain, verification_token, verified_at) VALUES
  ('$SID', 'parents.ecole-verifiee.test', 'jeton-test-1', now()),
  ('$SID', 'parents.ecole-non-verifiee.test', 'jeton-test-2', NULL);
SQL

# ─── Faux portail et fausse console ───
mkdir -p "$WORK/web" "$WORK/admin"; echo "PORTAIL" > "$WORK/web/index.html"; echo "CONSOLE" > "$WORK/admin/index.html"
python3 -m http.server "$WEB_PORT" --bind 127.0.0.1 -d "$WORK/web" >/dev/null 2>&1 & PIDS+=($!)
python3 -m http.server "$ADMIN_PORT" --bind 127.0.0.1 -d "$WORK/admin" >/dev/null 2>&1 & PIDS+=($!)

# ─── Caddyfile de test : le vrai, avec une autorité locale et des ports non privilégiés ───
sed "s|^\t{\$KALANJE_TLS:email} {\$KALANJE_TLS_ARG}|\t{\$KALANJE_TLS:email} {\$KALANJE_TLS_ARG}\n\tskip_install_trust\n\thttp_port $HTTP_PORT\n\thttps_port $HTTPS_PORT\n\tstorage file_system $WORK/data|" \
  "$ROOT/infra/caddy/Caddyfile.central" | sed "s|output file /data/logs/access.log|output file $WORK/access.log|" > "$WORK/Caddyfile"
API_HOSTPORT="${API_URL#http://}"
KALANJE_TLS=local_certs KALANJE_TLS_ARG='' API_UPSTREAM="$API_HOSTPORT" WEB_UPSTREAM="127.0.0.1:$WEB_PORT" ADMIN_UPSTREAM="127.0.0.1:$ADMIN_PORT" \
  "$CADDY" run --adapter caddyfile --config "$WORK/Caddyfile" > "$WORK/caddy.log" 2>&1 & PIDS+=($!)
for _ in $(seq 1 40); do curl --noproxy '*' -sk --max-time 1 "https://127.0.0.1:$HTTPS_PORT" -o /dev/null 2>/dev/null && break; sleep 0.5; done
sleep 1

get() { curl --noproxy '*' -sk --max-time 15 --resolve "$1:$HTTPS_PORT:127.0.0.1" "https://$1:$HTTPS_PORT$2" "${@:3}"; }
tls_refused() { ! curl --noproxy '*' -sk --max-time 10 --resolve "$1:$HTTPS_PORT:127.0.0.1" "https://$1:$HTTPS_PORT/" -o /dev/null 2>/dev/null; }

echo "→ Certificats à la demande"
[[ "$(get parents.ecole-verifiee.test /)" == "PORTAIL" ]] && pass "domaine vérifié : certificat émis, portail servi" || fail "domaine vérifié non servi"
tls_refused parents.ecole-non-verifiee.test && pass "domaine NON vérifié : aucun certificat" || fail "domaine non vérifié servi"
tls_refused pirate.example.test && pass "domaine inconnu : aucun certificat" || fail "domaine inconnu servi"
[[ "$(get "$SLUG.$DOMAIN" /)" == "PORTAIL" ]] && pass "sous-domaine d'établissement ($SLUG.$DOMAIN)" || fail "sous-domaine d'établissement"
tls_refused "ecole-inexistante.$DOMAIN" && pass "sous-domaine d'établissement inexistant : refusé" || fail "sous-domaine inexistant servi"

echo "→ Routage"
[[ "$(get "admin.$DOMAIN" /)" == "CONSOLE" ]] && pass "admin.$DOMAIN → console" || fail "console"
[[ "$(get "parents.$DOMAIN" /)" == "PORTAIL" ]] && pass "parents.$DOMAIN → portail" || fail "portail"
[[ "$(get "api.$DOMAIN" /api/health || true)" == *'"ok"'* ]] && pass "api.$DOMAIN → API" || fail "api"
[[ "$(get parents.ecole-verifiee.test /api/health || true)" == *'"ok"'* ]] && pass "domaine personnalisé /api → API" || fail "domaine personnalisé /api"

echo "→ Marque résolue par le nom d'hôte"
theme=$(get parents.ecole-verifiee.test /api/public/theme || true)
[[ "$theme" == *"\"slug\":\"$SLUG\""* ]] && pass "le domaine personnalisé porte la marque de l'établissement" || fail "marque non résolue : ${theme:0:120}"

echo "→ En-têtes de sécurité"
h=$(get parents.ecole-verifiee.test / -D - -o /dev/null || true)
grep -qi "strict-transport-security: max-age=63072000" <<<"$h" && pass "HSTS" || fail "HSTS absent"
grep -qi "x-content-type-options: nosniff" <<<"$h" && pass "nosniff" || fail "nosniff absent"
! grep -qi "^server:" <<<"$h" && pass "en-tête Server masqué" || fail "en-tête Server présent"

# ─── Instance locale (ports 80/443/8443 : nécessite root) ───
if [[ "${TEST_EDGE:-}" == "1" ]]; then
  echo "→ Instance locale (réseau de l'école)"
  kill "${PIDS[2]}" 2>/dev/null || true; sleep 1
  # Certains runners d'intégration continue occupent déjà 80 ou 443 (proxy sortant) : ports de repli dans ce cas.
  # Le Caddyfile de production n'est pas modifié ; seules les options globales http_port/https_port changent ici.
  EH=80; ES=443
  if command -v ss >/dev/null; then
    ss -ltnH "sport = :443" | grep -q . && ES=19443
    ss -ltnH "sport = :80" | grep -q . && EH=19080
  fi
  [[ "$ES$EH" == 44380 ]] || echo "  (ports occupés sur cette machine : HTTPS $ES, HTTP $EH)"
  SP=""; [[ $ES == 443 ]] || SP=":$ES"; HP=""; [[ $EH == 80 ]] || HP=":$EH"
  sed "s|^\tskip_install_trust|\tskip_install_trust\n\tstorage file_system $WORK/edge/caddy\n\thttp_port $EH\n\thttps_port $ES|; s|root \* /data/caddy/pki|root * $WORK/edge/caddy/pki|" \
    "$ROOT/infra/caddy/Caddyfile.edge" > "$WORK/Caddyfile.edge"
  EDGE_HOST=kalanje.ecole EDGE_IP=127.0.0.1 API_UPSTREAM="$API_HOSTPORT" WEB_UPSTREAM="127.0.0.1:$WEB_PORT" ADMIN_UPSTREAM="127.0.0.1:$ADMIN_PORT" \
    "$CADDY" run --adapter caddyfile --config "$WORK/Caddyfile.edge" > "$WORK/caddy-edge.log" 2>&1 & PIDS+=($!)
  # Démarrage de l'autorité de certification locale : attendre que le portail réponde (jusqu'à 30 s)
  for _ in $(seq 1 60); do r=$(curl --noproxy '*' -sk --max-time 1 https://127.0.0.1$SP/ 2>/dev/null || true); [[ "$r" == "PORTAIL" ]] && break; sleep 0.5; done
  sleep 1
  e() { curl --noproxy '*' --max-time 10 "$@" 2>/dev/null || true; }
  [[ "$(e -sk https://127.0.0.1$SP/)" == "PORTAIL" ]] && pass "portail sur https://<IP>" || fail "portail local"
  [[ "$(e -sk https://127.0.0.1:8443/)" == "CONSOLE" ]] && pass "console sur https://<IP>:8443" || fail "console locale"
  e -s http://127.0.0.1$HP/kalanje-racine.crt -o "$WORK/root.crt"
  openssl x509 -in "$WORK/root.crt" -noout >/dev/null 2>&1 && pass "certificat racine téléchargeable (http://<IP>/kalanje-racine.crt)" || fail "certificat racine"
  [[ "$(e -s --cacert "$WORK/root.crt" https://127.0.0.1$SP/ -o /dev/null -w '%{http_code}')" == "200" ]] && pass "HTTPS vérifié avec ce certificat" || fail "HTTPS non vérifiable"
  [[ "$(e -s -o /dev/null -w '%{http_code}' http://127.0.0.1$HP/eleves)" == "301" ]] && pass "HTTP redirigé vers HTTPS" || fail "redirection HTTP"
fi

echo "→ Résultat : $ok réussi(s), $ko échec(s)"
if (( ko > 0 )); then
  echo "--- journal Caddy ---"; tail -30 "$WORK/caddy.log"
  [[ -f "$WORK/caddy-edge.log" ]] && { echo "--- journal Caddy (instance locale) ---"; tail -30 "$WORK/caddy-edge.log"; }
  exit 1
fi
