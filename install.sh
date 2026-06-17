#!/usr/bin/env bash
# mcp-setup-tool — convenience wrapper. Just runs the Node CLI. Node 16+ required.
#
#   ./install.sh            # interactive
#   ./install.sh --dry-run  # preview the merged config, write nothing
#   ./install.sh --list     # list all known servers (free + pro) and exit
#   ./install.sh --check    # scan your CURRENT config for rot
#
# Most people will just use:  npx mcp-setup-tool
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is not installed. Install Node 16+ from https://nodejs.org and re-run." >&2
  exit 1
fi

exec node "$DIR/install.js" "$@"
