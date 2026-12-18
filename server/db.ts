// D1-compatible database abstraction + Node.js SQLite (node:sqlite) adapter with sequential migration runner

export interface D1RunResult {
  success: boolean;
  meta: {
    changes: number;
    last_row_id: number;
  };
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }>;
  run(): Promise<D1RunResult>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatement;
  exec(query: string): Promise<unknown>;
}

export async function createNodeSqliteAdapter(
  dbFilePath: string,
  migrations: Array<{ name: string; sql: string }>,
): Promise<D1DatabaseLike> {
  const { DatabaseSync } = await import('node:sqlite');
  const fs = await import('node:fs');
  const path = await import('node:path');

  const dir = path.dirname(dbFilePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbFilePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS _local_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  // If DB was initialized in an earlier version before _local_migrations existed,
  // detect whether users table already exists and mark 0001_init.sql as applied.
  const existingUsersTable = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'`)
    .get() as { name?: string } | undefined;

  if (existingUsersTable?.name === 'users') {
    db.prepare(
      `INSERT OR IGNORE INTO _local_migrations (name, applied_at) VALUES (?, ?)`,
    ).run('0001_init.sql', new Date().toISOString());
  }

  for (const migration of migrations) {
    const applied = db
      .prepare(`SELECT name FROM _local_migrations WHERE name = ?`)
      .get(migration.name) as { name?: string } | undefined;
    if (applied) continue;

    db.exec(migration.sql);
    db.prepare(
      `INSERT INTO _local_migrations (name, applied_at) VALUES (?, ?)`,
    ).run(migration.name, new Date().toISOString());
  }

  const makeStatement = (query: string, boundValues: unknown[] = []): D1PreparedStatement => {
    const stmt = db.prepare(query);
    return {
      bind(...values: unknown[]) {
        return makeStatement(query, values);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const row = stmt.get(...(boundValues as Array<string | number | null>)) as
          | Record<string, unknown>
          | undefined;
        if (!row) return null;
        if (colName) {
          return (row[colName] as T) ?? null;
        }
        return row as T;
      },
      async all<T = Record<string, unknown>>() {
        const rows = stmt.all(...(boundValues as Array<string | number | null>)) as T[];
        return { results: rows, success: true };
      },
      async run(): Promise<D1RunResult> {
        const info = stmt.run(...(boundValues as Array<string | number | null>));
        return {
          success: true,
          meta: {
            changes: Number(info.changes ?? 0),
            last_row_id: Number(info.lastInsertRowid ?? 0),
          },
        };
      },
    };
  };

  return {
    prepare(query: string) {
      return makeStatement(query);
    },
    async exec(query: string) {
      db.exec(query);
    },
  };
}
