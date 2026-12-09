#!/usr/bin/env bash
# Abre um GNOME Shell de teste numa janela, com a extensão carregada a partir
# deste repositório. Feche a janela e rode de novo para ver as alterações.
# Requer: sudo dnf install mutter-devkit
set -euo pipefail

UUID="clima-agora@juliosantos73.github.io"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
EXT_DIR="$HOME/.local/share/gnome-shell/extensions/$UUID"

if ! rpm -q mutter-devkit >/dev/null 2>&1; then
    echo "Instale antes: sudo dnf install mutter-devkit" >&2
    exit 1
fi

# Garante que a pasta de extensões aponta para o código do repositório
if [ ! -L "$EXT_DIR" ]; then
    rm -rf "$EXT_DIR"
    ln -s "$REPO/$UUID" "$EXT_DIR"
fi

gnome-extensions enable "$UUID" 2>/dev/null || true

export MUTTER_DEBUG_DUMMY_MODE_SPECS="${MUTTER_DEBUG_DUMMY_MODE_SPECS:-1280x800}"
export SHELL_DEBUG=backtrace-warnings

# Mostra só as linhas relevantes (erros JS e mensagens da extensão)
dbus-run-session -- gnome-shell --devkit --wayland 2>&1 \
    | grep --line-buffered -i -E "clima|JS ERROR|JS WARNING|Extension|Stack trace|@file://"
