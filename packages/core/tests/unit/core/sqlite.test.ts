import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { applyWritePragmas, loadSqliteDatabase } from '#core/core/sqlite.js';
import { SQLITE_BUSY_TIMEOUT_MS } from '#core/core/constants.js';

describe('sqlite', () => {
  const dir = join('.gestalt-test', `sqlite-${randomUUID()}`);
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('better-sqlite3 생성자를 꺼낸다', () => {
    const Database = loadSqliteDatabase();
    const db = new Database(':memory:');
    expect(db.prepare('SELECT 1 AS one').get()).toEqual({ one: 1 });
    db.close();
  });

  it('쓰기용 pragma로 WAL과 busy_timeout, foreign_keys를 켠다', () => {
    mkdirSync(dir, { recursive: true });
    const Database = loadSqliteDatabase();
    const db = new Database(join(dir, 'a.db'));
    applyWritePragmas(db);
    expect(db.pragma('journal_mode')).toEqual([{ journal_mode: 'wal' }]);
    expect(db.pragma('busy_timeout')).toEqual([{ timeout: SQLITE_BUSY_TIMEOUT_MS }]);
    expect(db.pragma('foreign_keys')).toEqual([{ foreign_keys: 1 }]);
    db.close();
  });
});
