#!/bin/sh
set -eu
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js 22.18 or newer is required to run OpenHiggsfield." >&2
  echo "Download it from https://nodejs.org and then run this file again." >&2
  exit 1
fi

exec node "$SCRIPT_DIR/bootstrap.mjs" "$@"
