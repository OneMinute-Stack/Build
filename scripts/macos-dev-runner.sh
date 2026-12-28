#!/bin/sh
set -eu
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
node "$script_dir/macos-dev-sign.mjs" "$1"
# Replace the runner so Tauri's normal restart/stop controls target the app itself.
exec "$@"
