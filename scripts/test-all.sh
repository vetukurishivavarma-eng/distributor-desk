#!/bin/sh
# Every check, side by side (about a minute). Prints one line per check, and the end of the log only for one that fails.
# Needs PG_BASE = a THROWAWAY Postgres without a database name (postgres://postgres:postgres@127.0.0.1:5432) and tsx
# (TSX=path, or on the PATH). Each run makes its own new databases there; nothing existing is touched. Never point it at live data.
cd "$(dirname "$0")/.." || exit 1
case "$PG_BASE" in postgres://*@127.0.0.1:*|postgres://*@localhost:*) ;; *) echo "PG_BASE must be a local throwaway Postgres"; exit 1;; esac
export PGSSLMODE=disable
LOGS=$(mktemp -d); RUN="t$(date +%s)$$"
(cd server && node --input-type=module -e "
import pg from 'pg'; const c = new pg.Client({ connectionString: '$PG_BASE/postgres' }); await c.connect();
for (const n of ['data', 'auth', 'admin', 'mail', 'retail']) await c.query('CREATE DATABASE ${RUN}_' + n); await c.end();") || { echo "FAILED  could not make the test databases"; exit 1; }
start() { n=$1; shift; ( if "$@" >"$LOGS/$n.log" 2>&1; then echo ok; else echo bad; fi >"$LOGS/$n.res" ) & }
db() { export DATABASE_URL="$PG_BASE/${RUN}_$1"; }
website() { # the website and the phone app must be the same version
  v=$(node -p "require('./app.json').expo.version"); grep -qF "$v" server/web/_expo/static/js/web/*.js || { echo "server/web is not built for $v: run scripts/build-web.sh"; return 1; }
}
shopweb() { # the shop's website and its Android app must be the same version
  v=$(node -p "require('./apps/uttamam-retail/app.json').expo.version"); grep -qF "$v" server/retail-web/_expo/static/js/web/*.js || { echo "server/retail-web is not built for $v: run scripts/build-retail-web.sh"; return 1; }
}
start types npx tsc --noEmit
start logic npm test
start statement node --experimental-strip-types scripts/statement-check.mts
start website website
db data; start data sh scripts/db-check.sh
db auth; start logins node server/check-auth.mjs
db admin; start admin node server/check-admin.mjs
db mail; start bankmail node server/check-bankmail.mjs
db retail; start retail node server/check-retail.mjs
start shop sh -c 'npx tsc --noEmit -p apps/uttamam-retail && node --experimental-strip-types --test apps/uttamam-retail/retail.test.ts'
start shopweb shopweb
wait
BAD=0
for n in types logic statement website data logins admin bankmail retail shop shopweb; do
  if [ "$(cat "$LOGS/$n.res")" = ok ]; then echo "ok      $n"; else echo "FAILED  $n"; tail -30 "$LOGS/$n.log"; BAD=1; fi
done
rm -rf "$LOGS"
exit $BAD
