import { createRequire } from 'node:module';
import { SQLITE_BUSY_TIMEOUT_MS } from './constants.js';

const require = createRequire(import.meta.url);

/** better-sqlite3에서 쓰는 메서드만 적은 타입. @types/better-sqlite3는 devDependency라 배포 d.ts가 그 타입을 참조하지 않게 하고, 부르는 쪽(store, peer state, code-graph storage)이 넓은 제네릭 타입에 묶이지 않게 직접 둔다 */
export interface SqliteStatement {
  run(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
}

export interface SqliteDatabase {
  pragma(source: string): unknown;
  exec(source: string): unknown;
  prepare(source: string): SqliteStatement;
  transaction(fn: () => void): () => void;
  close(): void;
}

export type SqliteConstructor = new (
  path: string,
  options?: { readonly?: boolean; fileMustExist?: boolean },
) => SqliteDatabase;

/**
 * better-sqlite3의 Database 생성자를 꺼낸다. 네이티브 모듈이라 import 시점이 아니라 부를 때 읽는다.
 * 설치가 깨졌으면 여기서 던지므로 부르는 쪽이 JSONL 같은 대체 경로로 넘어갈 수 있다
 */
export function loadSqliteDatabase(): SqliteConstructor {
  const mod = require('better-sqlite3') as SqliteConstructor | { default?: SqliteConstructor };
  if (typeof mod === 'function') return mod;
  if (typeof mod.default === 'function') return mod.default;
  throw new Error('better-sqlite3 did not export a Database constructor');
}

/** 쓰기용 연결의 기본 pragma. WAL로 읽는 쪽이 쓰기에 막히지 않게 하고 잠금이 겹치면 잠깐 기다린다 */
export function applyWritePragmas(db: SqliteDatabase): void {
  db.pragma('journal_mode = WAL');
  db.pragma(`busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS}`);
  db.pragma('foreign_keys = ON');
}
