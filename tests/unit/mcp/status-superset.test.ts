import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PassthroughEngine } from '#engine/interview/passthrough-engine.js';
import { EventStore } from '#core/events/store.js';
import type { ExecuteSession, InterviewSession } from '#core/core/types.js';
import type { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { ExecuteSessionNotFoundError, SessionNotFoundError } from '#core/core/errors.js';
import {
  buildStatusResponse,
  handleStatusPassthrough,
  type StatusSources,
} from '../../../src/mcp/tools/status.js';

// normal과 passthrough의 ges_status는 세션을 꺼내는 엔진만 다르고 응답은 buildStatusResponse 하나가 만든다.
// 예전에는 passthrough 상세에 forcedComplete가 없어 spec 스킬이 읽는 값이 빠졌다.

const LOW = {
  goalClarity: 0.5,
  constraintClarity: 0.5,
  successCriteria: 0.5,
  priorityClarity: 0.5,
  contextClarity: 0.5,
};

function executeSession(overrides: Partial<ExecuteSession> = {}): ExecuteSession {
  return {
    sessionId: 'exec-0001-aaaa',
    specId: 'spec-1',
    spec: {
      goal: '결제 모듈',
      acceptanceCriteria: ['영수증을 보여준다', '실패하면 재시도한다'],
    },
    status: 'executing',
    currentStep: 4,
    planningSteps: [],
    executionPlan: { atomicTasks: [{}, {}, {}, {}] },
    taskResults: [{ status: 'completed' }, { status: 'failed' }],
    driftHistory: [],
    evolutionHistory: [],
    currentGeneration: 0,
    lateralTriedPersonas: [],
    lateralAttempts: 0,
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T01:00:00.000Z',
    ...overrides,
  } as unknown as ExecuteSession;
}

describe('ges_status 응답 하나로 맞추기', () => {
  let store: EventStore;
  let dbPath: string;
  let engine: PassthroughEngine;

  beforeEach(() => {
    dbPath = `.gestalt-test/status-superset-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    engine = new PassthroughEngine(store);
  });

  afterEach(() => {
    store.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
    }
  });

  function sources(
    execs: ExecuteSession[] = [],
    executeDetailTaskProgress: StatusSources['executeDetailTaskProgress'] = 'counts',
  ): StatusSources {
    return {
      listInterviewSessions: () => engine.listSessions(),
      getInterviewSession: (id) => engine.getSession(id),
      listExecuteSessions: () => execs,
      getExecuteSession: (id) => execs.find((s) => s.sessionId === id) ?? null,
      executeDetailTaskProgress,
    };
  }

  function forcedInterview(): InterviewSession {
    const start = engine.start('결제 모듈');
    if (!start.ok) throw start.error;
    const id = start.value.session.sessionId;
    const r = engine.respond(id, '카드 결제만', '결제 수단은?', {
      ...LOW,
      contradictions: ['카드만이라더니 계좌이체도 언급'],
    } as never);
    if (!r.ok) throw r.error;
    const done = engine.complete(id, true);
    if (!done.ok) throw done.error;
    return done.value;
  }

  it('passthrough 세션 상세에도 forcedComplete와 summary, rounds가 실린다', () => {
    const session = forcedInterview();
    const result = JSON.parse(buildStatusResponse(sources(), { sessionId: session.sessionId }));

    expect(result.type).toBe('interview');
    expect(result.summary).toContain(`세션 ${session.sessionId.slice(0, 8)}: completed`);
    expect(result.session).toMatchObject({
      sessionId: session.sessionId,
      forcedComplete: true,
      answeredRounds: 1,
    });
    expect(result.session.resolutionScore.contradictions).toEqual([
      '카드만이라더니 계좌이체도 언급',
    ]);
    expect(result.session.rounds).toEqual([
      expect.objectContaining({ roundNumber: 1, contradictions: expect.any(Array) }),
    ]);
  });

  it('목록의 인터뷰 세션에 hasContradictions가 실린다', () => {
    forcedInterview();
    const result = JSON.parse(buildStatusResponse(sources(), { sessionType: 'interview' }));
    expect(result.interviewSessions).toEqual([
      expect.objectContaining({ topic: '결제 모듈', hasContradictions: true }),
    ]);
  });

  it('실행 세션 목록은 두 모드 필드를 다 싣는다', () => {
    const result = JSON.parse(
      buildStatusResponse(sources([executeSession()]), { sessionType: 'execute' }),
    );
    expect(result.executeSessions).toEqual([
      expect.objectContaining({
        summary: '세션 exec-000: executing 단계, 1/4 태스크 완료 (25%)',
        currentStep: 4,
        hasPlan: true,
        taskProgress: '1/4',
        evaluateStage: null,
        evolveStage: null,
        lateralPersonas: null,
        updatedAt: '2026-12-13T01:00:00.000Z',
      }),
    ]);
  });

  it('실행 세션 상세는 summary와 태스크 진행 객체를 싣는다', () => {
    const result = JSON.parse(
      buildStatusResponse(sources([executeSession()]), { sessionId: 'exec-0001-aaaa' }),
    );
    expect(result.type).toBe('execute');
    expect(result.summary).toBe('세션 exec-000: executing 단계, 1/4 태스크 완료 (25%)');
    expect(result.session).toMatchObject({
      summary: result.summary,
      taskProgress: { total: 4, completed: 1, failed: 1, pending: 2 },
      taskCounts: { total: 4, completed: 1, failed: 1, pending: 2 },
      satisfiedACs: '0/2',
    });
  });

  it('normal 실행 세션 상세의 taskProgress는 완료/전체 문자열로 남고 개수는 taskCounts에 실린다', () => {
    const result = JSON.parse(
      buildStatusResponse(sources([executeSession()], 'fraction'), {
        sessionId: 'exec-0001-aaaa',
      }),
    );
    expect(result.session).toMatchObject({
      taskProgress: '1/4',
      taskCounts: { total: 4, completed: 1, failed: 1, pending: 2 },
    });
  });

  it('normal 실행 세션 상세에서 태스크가 없으면 taskProgress는 null이다', () => {
    const empty = executeSession({ taskResults: [], executionPlan: undefined });
    const result = JSON.parse(
      buildStatusResponse(sources([empty], 'fraction'), { sessionId: 'exec-0001-aaaa' }),
    );
    expect(result.session.taskProgress).toBeNull();
    expect(result.session.taskCounts).toEqual({ total: 0, completed: 0, failed: 0, pending: 0 });
  });

  it('인터뷰 조회가 세션 없음 말고 다른 이유로 실패하면 그 문구를 error에 싣는다', () => {
    const broken: StatusSources = {
      ...sources([executeSession()]),
      getInterviewSession: () => {
        throw new Error('db corrupted');
      },
    };
    const result = JSON.parse(buildStatusResponse(broken, { sessionId: 'exec-0001-aaaa' }));
    expect(result.error).toContain('db corrupted');
    expect(result.type).toBeUndefined();
  });

  it('인터뷰에도 실행 세션에도 없으면 Session not found를 error에 싣는다', () => {
    const missing: StatusSources = {
      ...sources(),
      getInterviewSession: (id) => {
        throw new SessionNotFoundError(id);
      },
    };
    const result = JSON.parse(buildStatusResponse(missing, { sessionId: 'nope-0001' }));
    expect(result.error).toContain('Session not found');
  });

  describe('handleStatusPassthrough의 실행 세션 조회', () => {
    function executeEngine(getSession: () => ExecuteSession): PassthroughExecuteEngine {
      return { listSessions: () => [], getSession } as unknown as PassthroughExecuteEngine;
    }

    it('세션 없음 말고 다른 실패는 그대로 올려 error에 싣는다', () => {
      const result = JSON.parse(
        handleStatusPassthrough(
          engine,
          executeEngine(() => {
            throw new Error('db corrupted');
          }),
          { sessionId: 'exec-0001-aaaa' },
        ),
      );
      expect(result.error).toContain('db corrupted');
    });

    it('ExecuteSessionNotFoundError면 Session not found로 돌려준다', () => {
      const result = JSON.parse(
        handleStatusPassthrough(
          engine,
          executeEngine(() => {
            throw new ExecuteSessionNotFoundError('exec-0001-aaaa');
          }),
          { sessionId: 'exec-0001-aaaa' },
        ),
      );
      expect(result.error).toContain('Session not found');
    });
  });

  it('어디에도 없는 세션은 Session not found를 돌려준다', () => {
    const result = JSON.parse(
      buildStatusResponse(sources([executeSession()]), {
        sessionId: 'missing-session',
        sessionType: 'all',
      }),
    );
    expect(result.error).toBeDefined();
    expect(result.reasoningModel).toBeNull();
  });

  it('직접 채점했는지를 목록과 상세에 싣고 칸이 없는 옛 평가는 null로 둔다', () => {
    const base = { verifications: [], overallScore: 1, goalAlignment: 1, recommendations: [] };
    for (const [extra, expected] of [
      [{ selfGraded: true }, true],
      [{ selfGraded: false }, false],
      [{}, null],
    ] as const) {
      const session = executeSession({ evaluationResult: { ...base, ...extra } });
      const from = sources([session]);
      const list = buildStatusResponse(from, { sessionType: 'execute' });
      const detail = buildStatusResponse(from, { sessionId: session.sessionId });
      expect(JSON.parse(list).executeSessions[0].selfGraded).toBe(expected);
      expect(JSON.parse(detail).session.selfGraded).toBe(expected);
    }
  });
});
