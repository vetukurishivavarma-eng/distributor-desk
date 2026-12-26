#!/bin/sh
# Build the Uttamam Retail app for the browser into server/retail-web, served at /retail. Run after changing apps/uttamam-retail.
set -e
cd "$(dirname "$0")/../apps/uttamam-retail"
[ -d node_modules ] || npm ci --no-audit --no-fund
rm -rf ../../server/retail-web
npx expo export -p web --clear --output-dir ../../server/retail-web
echo "shop website built into server/retail-web"
