#!/bin/sh
# Build the website (same app, browser build) into server/web, which the server serves at /web. Run before pushing to main.
set -e
cd "$(dirname "$0")/.."
rm -rf server/web
npx expo export -p web --clear --output-dir server/web # --clear: a cached build keeps the old version number
# the SQLite engine the website runs in the page (src/sqlite.web.ts loads it from /web/sql-wasm.wasm)
cp node_modules/sql.js/dist/sql-wasm.wasm server/web/
echo "website built into server/web"
