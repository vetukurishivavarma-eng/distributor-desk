// Minimal types for sql.js (only what sqlite.web.ts uses).
declare module 'sql.js' {
  export type SqlValue = number | string | Uint8Array | null;
  export interface Statement { bind(values: SqlValue[]): boolean; step(): boolean; getAsObject(): Record<string, SqlValue>; free(): boolean; }
  export interface Database {
    run(sql: string, params?: SqlValue[]): Database;
    exec(sql: string): { columns: string[]; values: SqlValue[][] }[];
    prepare(sql: string): Statement;
    export(): Uint8Array;
  }
  export interface SqlJsStatic { Database: new (data?: Uint8Array) => Database }
  export default function initSqlJs(config?: { locateFile?: (file: string) => string }): Promise<SqlJsStatic>;
}
