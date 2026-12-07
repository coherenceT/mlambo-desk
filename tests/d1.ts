import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

type Row = Record<string, unknown>

/** A small stand-in for the D1 binding, backed by the SQLite that ships with Node. */
export class D1Shim {
  private db: DatabaseSync

  constructor() {
    this.db = new DatabaseSync(':memory:')
    this.db.exec('PRAGMA foreign_keys = ON')
  }

  migrate(...files: string[]) {
    for (const file of files) this.db.exec(readFileSync(file, 'utf8'))
  }

  prepare(sql: string) {
    return new ShimStatement(this.db, sql, [])
  }

  async batch<T>(statements: Array<{ run: () => Promise<T> }>) {
    const out: T[] = []
    for (const s of statements) out.push(await s.run())
    return out
  }

  async exec(sql: string) {
    this.db.exec(sql)
    return { count: 0, duration: 0 }
  }

  raw() {
    return this.db
  }
}

class ShimStatement {
  constructor(
    private db: DatabaseSync,
    private sql: string,
    private values: unknown[],
  ) {}

  bind(...values: unknown[]) {
    return new ShimStatement(this.db, this.sql, values)
  }

  async all<T = Row>() {
    const rows = this.db.prepare(this.sql).all(...(this.values as never[])) as T[]
    return { results: rows, success: true, meta: {} }
  }

  async first<T = Row>(): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...(this.values as never[])) as T | undefined
    return row ?? null
  }

  async run() {
    const info = this.db.prepare(this.sql).run(...(this.values as never[]))
    return {
      success: true,
      meta: { last_row_id: Number(info.lastInsertRowid), changes: Number(info.changes), duration: 0 },
    }
  }
}

export const makeEnv = () => {
  const db = new D1Shim()
  db.migrate('migrations/0001_schema.sql', 'migrations/0002_seed.sql')
  return { DB: db, ASSETS: { fetch: async () => new Response('asset') } } as never
}
