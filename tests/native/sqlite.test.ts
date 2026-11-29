import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { EventStore } from '../../src/events/store.js';
import { CodeGraphStore } from '../../src/code-graph/storage.js';
import { NodeKind } from '../../src/code-graph/types.js';
import { PeerState } from '../../src/peer/state.js';

// CI native 잡이 아키텍처와 Node 버전마다 이 디렉토리만 돈다. better-sqlite3는 바인딩이
// 아키텍처마다 따로 깨져서(11.x는 Node 24, 13.x는 darwin-arm64) 실제로 여는 것까지 본다
const require = createRequire(import.meta.url);

interface RawDatabase {
  pragma(sql: string, options?: { simple: boolean }): unknown;
  exec(sql: string): void;
  prepare(sql: string): { run(...args: unknown[]): unknown; get(...args: unknown[]): unknown };
  close(): void;
}
type RawDatabaseConstructor = new (path: string, options?: { readonly?: boolean }) => RawDatabase;

const Database = require('better-sqlite3') as RawDatabaseConstructor;

const created: string[] = [];

function dbPath(name: string): string {
  const path = `.gestalt-test/native-${name}-${randomUUID()}.db`;
  created.push(path);
  return path;
}

afterEach(() => {
  for (const path of created.splice(0)) {
    for (const suffix of ['', '-wal', '-shm', '.jsonl']) {
      rmSync(`${path}${suffix}`, { force: true });
    }
  }
});

describe('better-sqlite3 네이티브 바인딩', () => {
  it('파일 DB를 열고 쓰고 닫은 뒤 다시 열어 읽는다', () => {
    const path = dbPath('raw');

    const db = new Database(path);
    expect(db.pragma('journal_mode = WAL', { simple: true })).toBe('wal');
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
    db.prepare('INSERT INTO t (name) VALUES (?)').run('native');
    db.close();

    const reopened = new Database(path, { readonly: true });
    expect(reopened.prepare('SELECT name FROM t WHERE id = 1').get()).toEqual({ name: 'native' });
    reopened.close();
  });
});

describe('better-sqlite3를 쓰는 저장소', () => {
  it('EventStore가 JSONL로 넘어가지 않고 sqlite 파일에 이벤트를 쓴다', () => {
    const path = dbPath('events');

    // EventStore는 better-sqlite3 로드가 실패하면 경고만 남기고 JSONL로 넘어간다.
    // append와 조회만 보면 바인딩이 깨져도 통과하므로 sqlite 파일을 직접 열어 확인한다
    const store = new EventStore(path);
    const event = store.append('native', 'smoke', 'native.smoke', { ok: true });
    expect(store.getByAggregate('native', 'smoke')).toHaveLength(1);
    store.close();

    expect(existsSync(`${path}.jsonl`)).toBe(false);
    const db = new Database(path, { readonly: true });
    expect(db.prepare('SELECT event_type FROM events WHERE id = ?').get(event.id)).toEqual({
      event_type: 'native.smoke',
    });
    db.close();
  });

  it('CodeGraphStore가 노드를 쓰고 다시 열어 읽는다', () => {
    const path = dbPath('code-graph');

    const store = new CodeGraphStore(path);
    store.upsertNode({
      id: 'function:src/native.ts:smoke',
      kind: NodeKind.Function,
      name: 'smoke',
      filePath: 'src/native.ts',
      isTest: false,
      updatedAt: Date.now(),
    });
    store.close();

    const reopened = new CodeGraphStore(path);
    expect(reopened.getNodeById('function:src/native.ts:smoke')?.name).toBe('smoke');
    reopened.close();
  });

  it('PeerState가 설정을 쓰고 다시 열어 읽는다', () => {
    const path = dbPath('peer');

    const state = new PeerState(path);
    state.setSettings({ firstWatch: 'team' });
    state.close();

    const reopened = new PeerState(path);
    expect(reopened.getSettings()).toEqual({ firstWatch: 'team' });
    reopened.close();
  });
});
