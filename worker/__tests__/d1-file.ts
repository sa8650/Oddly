import { DatabaseSync } from "node:sqlite";

type Param = string | number | null;

export function createFileD1(file: string) {
  const raw = new DatabaseSync(file);
  raw.exec("PRAGMA foreign_keys = ON");
  raw.exec("PRAGMA journal_mode = WAL");

  const makeStmt = (sql: string, params: Param[]): any => ({
    bind(...p: unknown[]) {
      return makeStmt(sql, p.map((v) => (v === undefined ? null : (v as Param))));
    },
    async first<T = any>(): Promise<T | null> {
      return (raw.prepare(sql).get(...params) as T) ?? null;
    },
    async all<T = any>() {
      return { results: raw.prepare(sql).all(...params) as T[], success: true, meta: {} };
    },
    async run() {
      const info = raw.prepare(sql).run(...params);
      return { success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    },
  });

  const db = {
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async batch(stmts: any[]) {
      raw.exec("BEGIN IMMEDIATE");
      try {
        const out: unknown[] = [];
        for (const s of stmts) out.push(await s.run());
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

export function createMemoryR2() {
  const store = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  return {
    async put(key: string, bytes: ArrayBuffer | Uint8Array, opts?: { httpMetadata?: { contentType?: string } }) {
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      store.set(key, { bytes: data, contentType: opts?.httpMetadata?.contentType });
    },
    async get(key: string) {
      const o = store.get(key);
      if (!o) return null;
      return {
        body: o.bytes,
        httpMetadata: { contentType: o.contentType },
        arrayBuffer: async () => o.bytes.buffer.slice(o.bytes.byteOffset, o.bytes.byteOffset + o.bytes.byteLength),
      };
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
}
