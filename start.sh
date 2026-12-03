#!/usr/bin/env sh
# Starts Finora on macOS/Linux. Usage: ./start.sh   (add --reset to reload the demo data)
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Get the LTS version from https://nodejs.org"; exit 1
fi
exec node dist/server.cjs "$@"
