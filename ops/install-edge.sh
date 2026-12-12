#!/usr/bin/env bash
# Remplacé par l'installateur tout-en-un. Usage conservé pour compatibilité :
#   ops/install-edge.sh --central https://api.kalanje.com --code KJ-XXXX-XXXX-XXXX-XXXX
set -euo pipefail
exec bash "$(dirname "$0")/../install.sh" edge --source "$(cd "$(dirname "$0")/.." && pwd)" --dir "$(cd "$(dirname "$0")/.." && pwd)" "$@"
