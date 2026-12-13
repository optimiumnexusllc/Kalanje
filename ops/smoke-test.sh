#!/usr/bin/env bash
# Tests de fumée après installation ou mise à jour.
#   ops/smoke-test.sh central <domaine> [--insecure] [--resolve <IP>] [--port <port HTTPS>]
#   ops/smoke-test.sh edge <IP>
set -uo pipefail
MODE="${1:?central|edge}"; TARGET="${2:?domaine ou IP}"; shift 2
INSECURE=0; RESOLVE=""; PORT=443
while [[ $# -gt 0 ]]; do case "$1" in --insecure) INSECURE=1 ;; --resolve) RESOLVE="$2"; shift ;; --port) PORT="$2"; shift ;; esac; shift; done
ok=0; ko=0
pass() { printf '  ✔ %s\n' "$1"; ok=$((ok + 1)); }
fail() { printf '  ✘ %s\n' "$1"; ko=$((ko + 1)); }
has() { [[ "$1" == *"$2"* ]]; }  # pas de « curl | grep -q » : sous pipefail, SIGPIPE donne des échecs aléatoires
req() { # req <hôte> <chemin> [options curl]
  local host="$1" path="$2"; shift 2
  local opts=(--noproxy '*' -sS --max-time 20 --retry 3 --retry-delay 2 --retry-all-errors)
  (( INSECURE )) && opts+=(-k)
  [[ -n "$RESOLVE" ]] && opts+=(--resolve "$host:$PORT:$RESOLVE")
  local hp="$host"; [[ "$PORT" == 443 ]] || hp="$host:$PORT"
  curl "${opts[@]}" "$@" "https://$hp$path" 2>/dev/null
}

if [[ "$MODE" == central ]]; then
  D="$TARGET"
  has "$(req "api.$D" /api/health)" '"ok"' && pass "API : https://api.$D" || fail "API injoignable (https://api.$D/api/health)"
  has "$(req "admin.$D" /)" '<div id="root">' && pass "Console : https://admin.$D" || fail "Console injoignable"
  has "$(req "parents.$D" /)" '<div id="root">' && pass "Espace parents : https://parents.$D" || fail "Espace parents injoignable"
  has "$(req "parents.$D" /api/public/theme)" '"palette"' && pass "Marque (thème public)" || fail "Thème public indisponible"
  h=$(req "admin.$D" / -D - -o /dev/null)
  grep -qi 'strict-transport-security' <<<"$h" && pass "HSTS" || fail "HSTS absent"
  grep -qi 'content-security-policy' <<<"$h" && pass "CSP" || fail "CSP absente"
  [[ "$(req "admin.$D" /api/students -o /dev/null -w '%{http_code}')" == "401" ]] && pass "API protégée (401 sans jeton)" || fail "API non protégée"
  if (( ! INSECURE )); then
    exp=$(echo | openssl s_client -servername "admin.$D" -connect "admin.$D:$PORT" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
    [[ -n "$exp" ]] && pass "Certificat HTTPS valide jusqu'au $exp" || fail "Certificat HTTPS illisible"
  fi
else
  IP="$TARGET"; INSECURE=1
  has "$(req "$IP" /api/health)" '"ok"' && pass "API locale" || fail "API locale injoignable"
  has "$(req "$IP" /)" '<div id="root">' && pass "Espace parents : https://$IP" || fail "Espace parents local injoignable"
  has "$(curl --noproxy '*' -sk --max-time 10 "https://$IP:8443/" 2>/dev/null)" '<div id="root">' && pass "Console : https://$IP:8443" || fail "Console locale injoignable"
  has "$(curl --noproxy '*' -s --max-time 10 "http://$IP/kalanje-racine.crt" 2>/dev/null)" 'BEGIN CERTIFICATE' && pass "Certificat racine : http://$IP/kalanje-racine.crt" || fail "Certificat racine indisponible"
fi
printf '  → %d réussi(s), %d échec(s)\n' "$ok" "$ko"
(( ko == 0 ))
