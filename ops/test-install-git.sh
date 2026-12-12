#!/usr/bin/env bash
# shellcheck disable=SC2034  # variables lues par les fonctions de install.sh chargées dynamiquement
# Test du cycle de vie git de l'installateur et de kalanjectl (sans Docker, quelques secondes).
# (Pas de « commande | grep -q » : sous pipefail, SIGPIPE rendrait le test aléatoire.)
# Dépôt factice avec versions publiées : clonage (canaux stable et main), mise à jour, « déjà à jour »,
# modification locale préservée, conversion d'une installation copiée, --ref, clone courant, update --check.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
ok=0; ko=0
pass() { echo "  ✔ $1"; ok=$((ok + 1)); }
fail() { echo "  ✘ $1"; ko=$((ko + 1)); }
G=(-c user.name=test -c user.email=test@kalanje.test)
commit() { echo "$1" > "$T/src/$1.txt"; git -C "$T/src" add -A; git "${G[@]}" -C "$T/src" commit -qm "$2"; }

git init -q -b main "$T/src"
mkdir -p "$T/src/ops"; cp "$ROOT/install.sh" "$ROOT/docker-compose.yml" "$T/src/"; cp "$ROOT"/ops/* "$T/src/ops/"
git -C "$T/src" add -A; git "${G[@]}" -C "$T/src" commit -qm "version initiale"; git -C "$T/src" tag v1.0.0
commit a "fonction A"; git -C "$T/src" tag v1.1.0
commit b "fonction B (non publiée)"
git clone -q --bare "$T/src" "$T/origin.git"
push() { git -C "$T/src" push -q "$T/origin.git" main --tags; }

lib() { KALANJE_INSTALL_LIB=1 source "$ROOT/install.sh"; trap - ERR; set +e; REPO_URL="$T/origin.git"; }
desc() { git -C "$1" describe --tags --always 2>/dev/null; }

echo "→ Clonage"
( lib; DIR="$T/i1"; CHANNEL=stable; fetch_source >/dev/null 2>&1; [[ "$(desc "$DIR")" == v1.1.0 ]] ) && pass "canal stable : dernière version publiée (v1.1.0)" || fail "canal stable"
( lib; DIR="$T/i2"; CHANNEL=main; fetch_source >/dev/null 2>&1; [[ -f "$DIR/b.txt" ]] ) && pass "canal main : branche de développement" || fail "canal main"
( lib; DIR="$T/i4"; REF=v1.0.0; fetch_source >/dev/null 2>&1; [[ "$(desc "$DIR")" == v1.0.0 ]] ) && pass "--ref v1.0.0 : version précise" || fail "--ref"

echo "→ Mise à jour"
commit c "fonction C"; git -C "$T/src" tag v1.2.0; push
( lib; DIR="$T/i1"; CHANNEL=stable; fetch_source >/dev/null 2>&1; [[ "$(desc "$DIR")" == v1.2.0 ]] ) && pass "nouvelle version publiée : v1.1.0 → v1.2.0" || fail "mise à jour"
( lib; DIR="$T/i1"; CHANNEL=stable; out=$(fetch_source 2>&1); [[ "$out" == *"Déjà à jour"* ]] ) && pass "réexécution : déjà à jour" || fail "déjà à jour"
echo bricolage >> "$T/i2/a.txt"
( lib; DIR="$T/i2"; CHANNEL=main; out=$(fetch_source 2>&1); [[ "$out" == *"Modifications locales"* ]] && grep -q bricolage "$DIR/a.txt" ) && pass "modification locale préservée (mise à jour ignorée)" || fail "modification locale"

echo "→ Conversion et clone courant"
mkdir -p "$T/i3"; cp -r "$T/src/ops" "$T/src/install.sh" "$T/i3/"; echo "SECRET=abc" > "$T/i3/.env"
( lib; DIR="$T/i3"; CHANNEL=stable; fetch_source >/dev/null 2>&1; [[ -d "$DIR/.git" && "$(desc "$DIR")" == v1.2.0 && "$(cat "$DIR/.env")" == SECRET=abc ]] ) && pass "installation copiée convertie en dépôt git, .env intact" || fail "conversion"
git clone -q "$T/origin.git" "$T/clone"
( KALANJE_INSTALL_LIB=1 source "$T/clone/install.sh"; trap - ERR; set +e; DIR_SET=0; SOURCE=""; detect_in_place; [[ "$DIR" == "$T/clone" && $IN_PLACE == 1 ]] ) && pass "lancé depuis un clone : le clone devient l'installation" || fail "clone courant"

echo "→ kalanjectl update --check"
sed "s|^CONF=/etc/kalanje.conf|CONF=$T/conf|; s|^STATE_DIR=/var/lib/kalanje|STATE_DIR=$T/state|" "$ROOT/ops/kalanjectl" > "$T/kctl"
conf() { printf 'KALANJE_DIR=%s\nKALANJE_MODE=central\nKALANJE_CHANNEL=%s\n' "$1" "$2" > "$T/conf"; }
conf "$T/i4" stable; bash "$T/kctl" update --check >/dev/null 2>&1; [[ $? == 10 ]] && pass "v1.0.0 : mise à jour disponible (code 10)" || fail "check disponible"
conf "$T/i1" stable; out=$(bash "$T/kctl" update --check 2>&1); [[ "$out" == *"Déjà à jour"* ]] && pass "v1.2.0 : déjà à jour sur le canal stable" || fail "check à jour"
commit d "fonction D (développement)"; push
conf "$T/i1" stable; bash "$T/kctl" update --check >/dev/null 2>&1; [[ $? == 0 ]] && pass "canal stable : un commit non publié est ignoré" || fail "stable ignore main"
conf "$T/i1" main; bash "$T/kctl" update --check >/dev/null 2>&1; [[ $? == 10 ]] && pass "canal main : le commit de développement est proposé" || fail "main propose"

echo "→ Résultat : $ok réussi(s), $ko échec(s)"
(( ko == 0 ))
