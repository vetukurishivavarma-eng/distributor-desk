#!/bin/sh
# Runs sync-check.mts and db-check.mts. Needs: DATABASE_URL (a THROWAWAY local Postgres) and tsx installed outside the repo:
#   mkdir /tmp/tsx && cd /tmp/tsx && npm i tsx      then: TSX=/tmp/tsx/node_modules/.bin/tsx DATABASE_URL=... scripts/db-check.sh
set -e
cd "$(dirname "$0")/.."
TMP=$(mktemp -d)
command -v cygpath >/dev/null && TMP=$(cygpath -m "$TMP") # Git Bash on Windows: Node needs a C:/ path
export STUB_FILE="$TMP/expo-sqlite.mjs"
cat > "$TMP/tsconfig.json" <<JSON
{ "compilerOptions": { "baseUrl": ".", "paths": { "expo-sqlite": ["$STUB_FILE"] }, "allowJs": true, "module": "esnext", "moduleResolution": "bundler" } }
JSON
"${TSX:-tsx}" scripts/sync-check.mts
"${TSX:-tsx}" --tsconfig "$TMP/tsconfig.json" scripts/db-check.mts
