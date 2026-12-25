import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildExecutionRecord } from '#core/memory/outcome/snapshot.js';
import { readOutcomeFile, upsertExecutionRecord } from '#core/memory/outcome/store.js';
import type { ExecutionRecord } from '#core/memory/outcome/types.js';

const STORE_MODULE_URL = new URL('../../../src/memory/outcome/store.ts', import.meta.url).href;
const TSX_BIN = fileURLToPath(new URL('../../../../../node_modules/.bin/tsx', import.meta.url));

function record(overrides: Partial<ExecutionRecord> = {}): ExecutionRecord {
  const base = buildExecutionRecord({
    executeSessionId: 'e1',
    specId: 's1',
    goal: 'g',
    startedAt: '2026-01-01T00:00:00.000Z',
    evolveGenerations: 0,
    previousScores: [],
    taskStatuses: [],
    worktreePath: '/repo',
    files: [],
    snapshotAt: '2026-01-02T00:00:00.000Z',
  });
  return { ...base, ...overrides };
}

describe('실행 기록 저장소', () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gestalt-outcome-store-'));
    path = join(dir, 'outcomes.json');
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('여러 프로세스가 동시에 써도 기록이 빠지지 않는다', async () => {
    const script = join(dir, 'upsert.mjs');
    writeFileSync(
      script,
      `const { upsertExecutionRecord } = await import(${JSON.stringify(STORE_MODULE_URL)});\n` +
        `const base = JSON.parse(process.argv[4]);\n` +
        `for (let i = 0; i < 5; i++) upsertExecutionRecord(process.argv[2], { ...base, executeSessionId: process.argv[3] + '-' + i });\n`,
    );

    const workers = ['a', 'b', 'c', 'd'];
    await Promise.all(
      workers.map((w) => promisify(execFile)(TSX_BIN, [script, path, w, JSON.stringify(record())])),
    );

    const expected = workers.flatMap((w) => [0, 1, 2, 3, 4].map((i) => `${w}-${i}`));
    expect(Object.keys(readOutcomeFile(path).executions).sort()).toEqual(expected);
    expect(readdirSync(dir).sort()).toEqual(['outcomes.json', 'upsert.mjs']);
  }, 60_000);

  it('같은 세션은 늦게 찍은 스냅샷만 남긴다', () => {
    const late = record({ snapshotAt: '2026-01-03T00:00:00.000Z', finalScore: 0.9 });
    upsertExecutionRecord(path, record());
    upsertExecutionRecord(path, late);
    upsertExecutionRecord(path, record({ finalScore: 0.1 }));

    expect(readOutcomeFile(path).executions).toEqual({ e1: late });
  });

  it('다시 써도 처음 적은 시작 시각과 기준 커밋을 남긴다', () => {
    upsertExecutionRecord(path, record({ baselineHead: 'abc' }));
    upsertExecutionRecord(
      path,
      record({
        startedAt: '2026-01-02T12:00:00.000Z',
        baselineHead: null,
        snapshotAt: '2026-01-03T00:00:00.000Z',
      }),
    );

    expect(readOutcomeFile(path).executions['e1']).toMatchObject({
      startedAt: '2026-01-01T00:00:00.000Z',
      baselineHead: 'abc',
      snapshotAt: '2026-01-03T00:00:00.000Z',
    });
  });

  it('모르는 칸은 고쳐 쓴 뒤에도 남는다', () => {
    writeFileSync(path, JSON.stringify({ schemaVersion: 2, later: { a: 1 } }));

    upsertExecutionRecord(path, record());

    expect(JSON.parse(readFileSync(path, 'utf-8'))).toEqual({
      schemaVersion: 2,
      later: { a: 1 },
      executions: { e1: record() },
    });
  });

  it('같은 세션을 고쳐 쓸 때 그 기록의 모르는 칸도 남는다', () => {
    const later = { ...record(), laterField: 'x' };
    writeFileSync(path, JSON.stringify({ schemaVersion: 1, executions: { e1: later } }));

    const next = record({ snapshotAt: '2026-01-03T00:00:00.000Z', finalScore: 0.9 });
    upsertExecutionRecord(path, next);

    expect(readOutcomeFile(path).executions).toEqual({ e1: { ...next, laterField: 'x' } });
  });

  it('파일이 없거나 깨졌으면 빈 기록으로 읽고 깨진 파일을 안 옮긴다', () => {
    const empty = { schemaVersion: 1, executions: {} };
    expect(readOutcomeFile(path)).toEqual(empty);

    for (const broken of ['{', '[]', '{"executions":[]}']) {
      writeFileSync(path, broken);
      expect(readOutcomeFile(path)).toEqual(empty);
      expect(readdirSync(dir)).toEqual(['outcomes.json']);
    }
  });

  it('깨진 파일에 쓰면 옆으로 옮겨 두고 새로 쓴다', () => {
    writeFileSync(path, '{');

    upsertExecutionRecord(path, record());

    expect(readOutcomeFile(path).executions).toHaveProperty('e1');
    const moved = readdirSync(dir).filter((name) => name !== 'outcomes.json');
    expect(moved).toHaveLength(1);
    expect(readFileSync(join(dir, moved[0]!), 'utf-8')).toBe('{');
    expect(existsSync(`${path}.lock`)).toBe(false);
  });
});
