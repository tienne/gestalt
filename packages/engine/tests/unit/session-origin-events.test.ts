import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import type { SessionOrigin, Spec } from '#core/core/types.js';
import { SessionManager } from '#engine/interview/session.js';
import { InterviewSessionRepository } from '#engine/interview/repository.js';
import { ExecuteSessionManager } from '#engine/execute/session.js';
import { ExecuteSessionRepository } from '#engine/execute/repository.js';
import { PassthroughSpecGenerator } from '#engine/spec/passthrough-generator.js';
import { listSpecRecords } from '#engine/spec/repository.js';

const spec = (): Spec => ({
  version: '1.0',
  goal: 'trail origin',
  constraints: ['C1'],
  acceptanceCriteria: ['AC0'],
  ontologySchema: {
    entities: [{ name: 'Session', description: 'run', attributes: ['id'] }],
    relations: [],
  },
  gestaltAnalysis: [{ principle: 'closure' as const, finding: 'f', confidence: 0.9 }],
  metadata: {
    specId: `spec-${randomUUID()}`,
    interviewSessionId: `interview-${randomUUID()}`,
    resolutionScore: 0.9,
    generatedAt: new Date().toISOString(),
  },
});

describe('세션 생성 이벤트의 레포 정보', () => {
  let repoDir: string;
  let worktreeDir: string;
  let dbPath: string;
  let store: EventStore;

  beforeAll(() => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'gestalt-origin-')));
    repoDir = join(base, 'repo');
    worktreeDir = join(base, 'repo-wt');
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
        cwd,
        stdio: 'ignore',
      });
    execFileSync('git', ['init', '-q', '-b', 'main', repoDir], { stdio: 'ignore' });
    git(repoDir, 'commit', '-q', '--allow-empty', '-m', 'init');
    git(repoDir, 'worktree', 'add', '-q', '-b', 'trail-branch', worktreeDir);
  });

  afterAll(() => {
    rmSync(join(repoDir, '..'), { recursive: true, force: true });
  });

  beforeEach(() => {
    dbPath = `.gestalt-test/origin-${randomUUID()}.db`;
    store = new EventStore(dbPath);
  });

  afterEach(() => {
    store.close();
    for (const p of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) if (existsSync(p)) rmSync(p);
  });

  const expected = () => ({ repoRoot: repoDir, worktreePath: worktreeDir, branch: 'trail-branch' });

  it('인터뷰 시작 이벤트에 남기고 복원 결과에서 읽힌다', () => {
    const manager = new SessionManager(store);
    const session = manager.create('topic', 'greenfield', {
      repoRoot: repoDir,
      worktreePath: worktreeDir,
      branch: 'trail-branch',
    });
    const started = store.getByAggregate('interview', session.sessionId)[0]!;
    expect(started.payload).toMatchObject(expected());
    const restored = new InterviewSessionRepository(store).reconstruct(session.sessionId);
    expect(restored?.origin).toEqual(expected());
  });

  it('인터뷰 시작 때 넘긴 origin의 여분 키는 payload와 세션에 싣지 않는다', () => {
    const manager = new SessionManager(store);
    const dirty = { ...expected(), secret: 'x', topic: 'x' } as SessionOrigin;
    const session = manager.create('topic', 'greenfield', dirty);
    const started = store.getByAggregate('interview', session.sessionId)[0]!;
    const payload = started.payload as Record<string, unknown>;
    expect(payload).not.toHaveProperty('secret');
    expect(payload.topic).toBe('topic');
    expect(payload).toMatchObject(expected());
    expect(session.origin).toEqual(expected());
  });

  it('실행 시작 이벤트에 cwd의 레포 정보를 남기고 복원 결과에서 읽힌다', () => {
    const manager = new ExecuteSessionManager(store);
    const session = manager.create(spec(), { cwd: worktreeDir });
    const started = store.getByAggregate('execute', session.sessionId)[0]!;
    expect(started.payload).toMatchObject(expected());
    const restored = new ExecuteSessionRepository(store).reconstruct(session.sessionId);
    expect(restored?.origin).toEqual(expected());
  });

  it('스펙 생성 이벤트는 인터뷰의 레포 정보를 이어받는다', () => {
    const interview = new SessionManager(store).create('topic', 'greenfield', expected());
    const generator = new PassthroughSpecGenerator(store);
    const s = spec();
    const result = generator.validateAndStore(
      {
        ...interview,
        status: 'completed',
        resolutionScore: { overall: 0.9, isReady: true, dimensions: [] },
      },
      {
        goal: s.goal,
        constraints: s.constraints,
        acceptanceCriteria: s.acceptanceCriteria,
        ontologySchema: s.ontologySchema,
        gestaltAnalysis: s.gestaltAnalysis,
      },
    );
    if (!result.ok) throw result.error;
    const records = listSpecRecords(store);
    expect(records).toHaveLength(1);
    expect(records[0]!.origin).toEqual(expected());
  });

  it('텍스트 입력 스펙은 넘긴 cwd의 레포 정보를 남긴다', () => {
    const s = spec();
    const result = new PassthroughSpecGenerator(store).validateAndStoreFromText(
      {
        goal: s.goal,
        constraints: s.constraints,
        acceptanceCriteria: s.acceptanceCriteria,
        ontologySchema: s.ontologySchema,
        gestaltAnalysis: s.gestaltAnalysis,
      },
      { cwd: worktreeDir },
    );
    if (!result.ok) throw result.error;
    const records = listSpecRecords(store);
    expect(records).toHaveLength(1);
    expect(records[0]!.origin).toEqual(expected());
  });

  it('레포 정보가 없는 옛 이벤트도 복원되고 origin이 비어 있다', () => {
    const interviewId = randomUUID();
    store.append('interview', interviewId, EventType.INTERVIEW_SESSION_STARTED, {
      topic: 'old',
      projectType: 'greenfield',
    });
    const executeId = randomUUID();
    const s = spec();
    store.append('execute', executeId, EventType.EXECUTE_SESSION_STARTED, {
      specId: s.metadata.specId,
      goal: s.goal,
      spec: s,
    });
    store.append('spec', s.metadata.specId, EventType.SPEC_GENERATED, {
      sessionId: s.metadata.interviewSessionId,
      spec: s,
      goal: s.goal,
    });

    const interview = new InterviewSessionRepository(store).reconstruct(interviewId);
    expect(interview?.topic).toBe('old');
    expect(interview?.origin).toBeUndefined();
    const execute = new ExecuteSessionRepository(store).reconstruct(executeId);
    expect(execute?.specId).toBe(s.metadata.specId);
    expect(execute?.origin).toBeUndefined();
    expect(listSpecRecords(store)[0]!.origin).toEqual({});
  });
});
