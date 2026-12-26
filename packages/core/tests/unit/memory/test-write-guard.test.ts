import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildExecutionRecord } from '#core/memory/outcome/snapshot.js';
import { upsertExecutionRecord } from '#core/memory/outcome/store.js';
import { ProjectMemoryStore } from '#core/memory/project-memory-store.js';
import { assertTestWritable, TEST_WRITE_GUARD_ENV } from '#core/memory/test-write-guard.js';

// process.env를 통째로 바꾸는 테스트가 같은 워커에서 먼저 돌면 TMPDIR을 바꿔도 tmpdir()이 안 따라온다
const movedTemp = vi.hoisted(() => ({ dir: undefined as string | undefined }));
vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>();
  return { ...os, tmpdir: () => movedTemp.dir ?? os.tmpdir() };
});

const record = buildExecutionRecord({
  executeSessionId: 'e1',
  specId: 's1',
  goal: 'g',
  startedAt: '2026-01-01T00:00:00.000Z',
  evolveGenerations: 0,
  previousScores: [],
  taskStatuses: [],
  worktreePath: '/repo',
  files: [],
});
const spec = { specId: 's1', goal: 'g', createdAt: '', sourceType: 'text' as const };

// 진짜 레포에 써 보며 확인할 수는 없다. 임시 폴더를 한 칸 안쪽으로 옮겨 그 옆을 실제 레포로 친다
describe('테스트 쓰기 가드', () => {
  let root: string;
  let temp: string;
  let repo: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'gestalt-write-guard-'));
    temp = join(root, 'tmp');
    repo = join(root, 'repo');
    mkdirSync(temp);
    mkdirSync(join(repo, '.git'), { recursive: true });
    movedTemp.dir = temp;
  });

  afterEach(() => {
    movedTemp.dir = undefined;
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it('가드가 켜지면 실제 경로 쓰기를 거부한다', () => {
    const outcomes = join(repo, '.gestalt', 'outcomes.json');

    expect(() => new ProjectMemoryStore(repo).addSpec(spec)).toThrow('실제 기록 파일');
    expect(() => upsertExecutionRecord(outcomes, record)).toThrow('실제 기록 파일');

    expect(existsSync(join(repo, '.gestalt'))).toBe(false);
  });

  it('가드를 안 켰으면 실제 경로에 그대로 쓴다', () => {
    vi.stubEnv(TEST_WRITE_GUARD_ENV, undefined);
    const outcomes = join(repo, '.gestalt', 'outcomes.json');

    new ProjectMemoryStore(repo).addSpec(spec);
    upsertExecutionRecord(outcomes, record);

    expect(existsSync(join(repo, '.gestalt', 'memory.json'))).toBe(true);
    expect(existsSync(outcomes)).toBe(true);
  });

  it('임시 폴더와 .gestalt-test 아래는 아직 없는 파일도 통과한다', () => {
    expect(() => assertTestWritable(join(temp, 'a', 'b', 'memory.json'))).not.toThrow();
    expect(() => assertTestWritable(join(repo, '.gestalt-test', 'x', 'm.json'))).not.toThrow();
  });

  it('임시 폴더에 둔 링크가 실제 레포를 가리키면 거부한다', () => {
    const link = join(temp, 'link');
    symlinkSync(repo, link);

    expect(() => assertTestWritable(join(link, '.gestalt', 'memory.json'))).toThrow();
  });

  it('이름이 임시 폴더로 시작할 뿐인 이웃 폴더는 거부한다', () => {
    expect(() => assertTestWritable(join(`${temp}-other`, 'memory.json'))).toThrow();
    expect(() => assertTestWritable(join(repo, '.gestalt-test-other', 'm.json'))).toThrow();
  });
});
