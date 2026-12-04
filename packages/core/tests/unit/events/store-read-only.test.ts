import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { EventStoreError } from '#core/core/errors.js';

describe('EventStore readOnly', () => {
  const paths: string[] = [];
  const testDb = (prefix: string) => {
    const dir = `.gestalt-test/${prefix}-${randomUUID()}`;
    paths.push(dir);
    return `${dir}/events.db`;
  };

  afterEach(() => {
    for (const p of paths.splice(0)) rmSync(p, { recursive: true, force: true });
  });

  it('파일이 없으면 만들지 않고 던진다', () => {
    const dbPath = testDb('ro-missing');
    expect(() => new EventStore(dbPath, { readOnly: true })).toThrow(EventStoreError);
    expect(existsSync(dbPath)).toBe(false);
    expect(existsSync(dbPath.replace(/\/events\.db$/, ''))).toBe(false);
  });

  it('있는 db를 읽고 쓰기는 막는다', () => {
    const dbPath = testDb('ro-existing');
    const writer = new EventStore(dbPath);
    writer.append('interview', 's1', EventType.INTERVIEW_SESSION_STARTED, { topic: 't' });

    const reader = new EventStore(dbPath, { readOnly: true });
    expect(reader.replay('interview', 's1')).toHaveLength(1);
    expect(reader.listAggregates('interview')).toEqual(['s1']);
    expect(() =>
      reader.append('interview', 's2', EventType.INTERVIEW_SESSION_STARTED, { topic: 'x' }),
    ).toThrow(EventStoreError);
    expect(reader.emit('interview', 's2', EventType.INTERVIEW_SESSION_STARTED, {})).toBeNull();
    reader.close();

    // 쓰는 쪽이 열어 둔 채로 이어 쓴 이벤트도 읽힌다
    writer.append('interview', 's1', EventType.INTERVIEW_QUESTION_ASKED, { q: '?' });
    const again = new EventStore(dbPath, { readOnly: true });
    expect(again.replay('interview', 's1')).toHaveLength(2);
    expect(again.listAggregates('interview')).toEqual(['s1']);
    again.close();
    writer.close();
  });

  it('읽기 전용 연결로도 sql 쓰기가 막힌다', () => {
    const dbPath = testDb('ro-sql');
    new EventStore(dbPath).close();
    const reader = new EventStore(dbPath, { readOnly: true });
    const db = (reader as unknown as { db: { exec(s: string): unknown } }).db;
    expect(() => db.exec(`DELETE FROM events`)).toThrow(/readonly/i);
    reader.close();
  });
});
