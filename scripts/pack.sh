#!/usr/bin/env bash
# Gera em dist/ o pacote para enviar ao extensions.gnome.org
set -euo pipefail
cd "$(dirname "$0")/.."
UUID="clima-agora@juliosantos73.github.io"
mkdir -p dist
gnome-extensions pack --force --out-dir=dist \
    --extra-source=card.js --extra-source=forecast.js --extra-source=http.js --extra-source=sky.js \
    --extra-source="$PWD/LICENSE" "$UUID"
echo "Pacote: dist/$UUID.shell-extension.zip"
