// Upload a new APK; every installed phone offers it on next open.
// Usage (from server/): node --env-file=.env publish-apk.mjs ../path/to/app.apk <versionCode> <version>
import { readFileSync } from 'node:fs';
import pg from 'pg';
const [file, code, version] = process.argv.slice(2);
if (!file || !(+code > 0) || !version) throw new Error('usage: publish-apk.mjs <apk> <versionCode> <version>');
const apk = readFileSync(file);
if (apk.subarray(0, 2).toString() !== 'PK') throw new Error('not an APK');
const u = new URL(process.env.DATABASE_URL);
u.searchParams.delete('channel_binding'); u.searchParams.delete('sslmode');
const db = new pg.Client({ connectionString: u.toString(), ssl: true });
await db.connect();
await db.query(`INSERT INTO desk_app(id, version_code, version, apk) VALUES (1, $1, $2, $3)
  ON CONFLICT (id) DO UPDATE SET version_code = $1, version = $2, apk = $3, at = now()`, [+code, version, apk]);
await db.end();
console.log(`published ${version} (${code}), ${(apk.length / 1e6).toFixed(1)} MB`);
