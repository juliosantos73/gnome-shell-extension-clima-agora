#!/usr/bin/env bash
# Abre um GNOME Shell de teste numa janela, com uma cópia temporária do código
# deste repositório. A extensão instalada na sua sessão não é alterada.
# Feche a janela e rode de novo para ver as alterações.
# Requer: sudo dnf install mutter-devkit
set -euo pipefail

UUID="clima-agora@juliosantos73.github.io"
REPO="$(cd "$(dirname "$0")/.." && pwd)"

if ! rpm -q mutter-devkit >/dev/null 2>&1; then
    echo "Instale antes: sudo dnf install mutter-devkit" >&2
    exit 1
fi

# Cópia, e não link: desinstalar ou atualizar uma extensão pelo GNOME apaga os
# arquivos da pasta dela, e um link levaria isso até o repositório.
DATA="$(mktemp -d)"
trap 'rm -rf "$DATA"' EXIT
mkdir -p "$DATA/gnome-shell/extensions"
cp -r "$REPO/$UUID" "$DATA/gnome-shell/extensions/"
glib-compile-schemas "$DATA/gnome-shell/extensions/$UUID/schemas"

gnome-extensions enable "$UUID" 2>/dev/null || true

export XDG_DATA_HOME="$DATA"
export MUTTER_DEBUG_DUMMY_MODE_SPECS="${MUTTER_DEBUG_DUMMY_MODE_SPECS:-1280x800}"
export SHELL_DEBUG=backtrace-warnings

# Mostra só as linhas relevantes (erros JS e mensagens da extensão)
dbus-run-session -- gnome-shell --devkit --wayland 2>&1 \
    | grep --line-buffered -i -E "clima|JS ERROR|JS WARNING|Extension|Stack trace|@file://" || true
