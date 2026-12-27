import { DatabaseSync } from "node:sqlite";

type Param = string | number | null;

export function createLocalD1(): { db: any; raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON");

  const makeStmt = (sql: string, params: Param[]) => {
    const stmt = {
      bind(...p: Param[]) {
        return makeStmt(sql, p.map((v) => (v === undefined ? null : v)));
      },
      async first<T = any>(): Promise<T | null> {
        const row = raw.prepare(sql).get(...params);
        return (row as T) ?? null;
      },
      async all<T = any>() {
        return { results: raw.prepare(sql).all(...params) as T[], success: true, meta: {} };
      },
      async run() {
        const info = raw.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
      },
      _sql: sql,
      _params: params,
    };
    return stmt;
  };

  const db = {
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async batch(stmts: any[]) {
      raw.exec("BEGIN IMMEDIATE");
      try {
        const out: any[] = [];
        for (const s of stmts) {
          out.push(await s.run());
        }
        raw.exec("COMMIT");
        return out;
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
    async exec(sql: string) {
      raw.exec(sql);
    },
  };
  return { db, raw };
}
