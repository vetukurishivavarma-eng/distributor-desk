// Phone: expo-sqlite. (The website uses sqlite.web.ts: same API, sql.js in the page, saved in the browser.)
import * as SQLite from 'expo-sqlite';
export type DB = SQLite.SQLiteDatabase;
export const openDatabaseSync = (name: string): DB => SQLite.openDatabaseSync(name);
/** Resolves when the database can be used (immediately on the phone). */
export const ready = Promise.resolve();
