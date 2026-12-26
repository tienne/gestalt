import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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
    const signals = mkdtempSync(join(tmpdir(), 'gestalt-outcome-signal-'));
    const go = join(signals, 'go');
    const script = join(signals, 'upsert.mjs');
    writeFileSync(
      script,
      `const { existsSync, writeFileSync } = await import('node:fs');\n` +
        `const { upsertExecutionRecord } = await import(${JSON.stringify(STORE_MODULE_URL)});\n` +
        `const base = JSON.parse(process.argv[4]);\n` +
        `const [signals, go] = process.argv.slice(5);\n` +
        // 뜨는 시간이 제각각이라 다 뜬 뒤에 한꺼번에 쓰게 한다
        `writeFileSync(signals + '/ready-' + process.argv[3], '');\n` +
        `while (!existsSync(go)) await new Promise((r) => setTimeout(r, 5));\n` +
        `for (let i = 0; i < 5; i++) upsertExecutionRecord(process.argv[2], { ...base, executeSessionId: process.argv[3] + '-' + i });\n`,
    );

    const workers = ['a', 'b', 'c', 'd'];
    try {
      const running = Promise.all(
        workers.map((w) =>
          promisify(execFile)(TSX_BIN, [script, path, w, JSON.stringify(record()), signals, go], {
            timeout: 50_000,
          }),
        ),
      );
      const allReady = vi.waitFor(
        () => expect(workers.every((w) => existsSync(join(signals, `ready-${w}`)))).toBe(true),
        { timeout: 45_000, interval: 20 },
      );
      await Promise.race([allReady, running]);
      writeFileSync(go, '');
      await running;
    } finally {
      rmSync(signals, { recursive: true, force: true });
    }

    const expected = workers.flatMap((w) => [0, 1, 2, 3, 4].map((i) => `${w}-${i}`));
    expect(Object.keys(readOutcomeFile(path).executions).sort()).toEqual(expected);
    expect(readdirSync(dir).sort()).toEqual(['outcomes.json']);
  }, 60_000);

  it('같은 세션은 늦게 찍은 스냅샷만 남긴다', () => {
    const late = record({ snapshotAt: '2026-01-03T00:00:00.000Z', finalScore: 0.9 });
    upsertExecutionRecord(path, record());
    upsertExecutionRecord(path, late);
    upsertExecutionRecord(path, record({ finalScore: 0.1 }));

    expect(readOutcomeFile(path).executions).toEqual({ e1: late });
  });

  it('평가가 지워진 스냅샷을 다시 써도 앞서 적은 점수를 남긴다', () => {
    upsertExecutionRecord(
      path,
      record({ firstScore: 0.6, finalScore: 0.7, goalAlignment: 0.8, status: 'evaluated' }),
    );
    upsertExecutionRecord(
      path,
      record({ status: 'terminated', snapshotAt: '2026-01-03T00:00:00.000Z' }),
    );

    expect(readOutcomeFile(path).executions['e1']).toMatchObject({
      status: 'terminated',
      firstScore: 0.6,
      finalScore: 0.7,
      goalAlignment: 0.8,
    });
  });

  it('keep으로 넘긴 칸만 앞서 적은 값을 남긴다', () => {
    upsertExecutionRecord(path, record({ branch: 'feature', worktreePath: '/wt' }));
    const later = record({ branch: null, worktreePath: '/repo' });
    upsertExecutionRecord(
      path,
      { ...later, snapshotAt: '2026-01-03T00:00:00.000Z' },
      { keep: ['branch', 'worktreePath'] },
    );
    expect(readOutcomeFile(path).executions['e1']).toMatchObject({
      branch: 'feature',
      worktreePath: '/wt',
    });

    upsertExecutionRecord(path, { ...later, snapshotAt: '2026-01-04T00:00:00.000Z' });
    expect(readOutcomeFile(path).executions['e1']).toMatchObject({
      branch: null,
      worktreePath: '/repo',
    });
  });

  it('앞선 기록에 branch 칸이 없으면 keep이어도 새 값을 적고 null이면 null을 남긴다', () => {
    const { branch: _unread, ...withoutBranch } = record();
    const later = record({ branch: 'feature', snapshotAt: '2026-01-03T00:00:00.000Z' });
    upsertExecutionRecord(path, withoutBranch);
    upsertExecutionRecord(path, later, { keep: ['branch'] });
    expect(readOutcomeFile(path).executions['e1']).toMatchObject({ branch: 'feature' });

    upsertExecutionRecord(path, record({ executeSessionId: 'e2', branch: null }));
    upsertExecutionRecord(path, { ...later, executeSessionId: 'e2' }, { keep: ['branch'] });
    expect(readOutcomeFile(path).executions['e2']).toMatchObject({ branch: null });
  });

  it('마감이 멀어도 잠금 하나를 기다리는 시간은 기본 상한을 안 넘는다', () => {
    mkdirSync(`${path}.lock`);
    writeFileSync(
      join(`${path}.lock`, 'owner'),
      JSON.stringify({ token: 'other', pid: process.pid }),
    );
    const startedAt = performance.now();

    expect(() => upsertExecutionRecord(path, record(), { deadline: Date.now() + 10_000 })).toThrow(
      '기록 파일이 잠겨 있어서',
    );

    expect(performance.now() - startedAt).toBeLessThan(5_000);
  }, 20_000);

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
