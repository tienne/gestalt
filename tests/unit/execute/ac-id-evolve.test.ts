import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PassthroughExecuteEngine } from '#engine/execute/passthrough-engine.js';
import { EXECUTE_AGGREGATE_TYPE, ExecuteSessionRepository } from '#engine/execute/repository.js';
import { EventType } from '#core/events/types.js';
import { isErr, isOk } from '#core/core/result.js';
import type { Spec, SpecPatch } from '#core/core/types.js';
import {
  createExecuteFixture,
  makeSpec,
  type ExecuteFixture,
} from '../../helpers/execute-fixture.js';

// AC id가 evolve 패치와 이벤트 재생을 거쳐도 유지되는지 엔진 경계에서 본다.
// 기본 스펙의 AC는 AC0, AC1, AC2이고 id는 AC-1, AC-2, AC-3이다.

const ids = (spec: Spec) => spec.acceptanceCriteria.map((ac) => ac.id);

/** AC가 문자열 배열인 옛 형식 스펙 */
function legacySpec(): Record<string, unknown> {
  const spec = makeSpec();
  return { ...spec, acceptanceCriteria: ['AC0', 'AC1', 'AC2'] };
}

describe('AC id와 evolve 패치', () => {
  let fx: ExecuteFixture;

  beforeEach(() => {
    fx = createExecuteFixture('ac-id-evolve');
  });
  afterEach(() => fx.close());

  function patch(sessionId: string, specPatch: SpecPatch) {
    const r = fx.engine.submitSpecPatch(sessionId, specPatch);
    if (!isOk(r)) throw r.error;
    return fx.engine.getSession(sessionId).spec;
  }

  it('문자열 AC 스펙으로 start하면 오류 없이 시작하고 i번째 AC가 AC-<i+1>, manual 레코드로 저장된다', async () => {
    const res = await fx.call<{ status?: string; sessionId?: string; error?: string }>({
      action: 'start',
      spec: legacySpec() as never,
    });
    expect(res.error).toBeUndefined();
    expect(res.status).toBe('started');
    expect(fx.engine.getSession(res.sessionId!).spec.acceptanceCriteria).toEqual([
      { id: 'AC-1', criterion: 'AC0', verifyBy: 'manual' },
      { id: 'AC-2', criterion: 'AC1', verifyBy: 'manual' },
      { id: 'AC-3', criterion: 'AC2', verifyBy: 'manual' },
    ]);

    // 새 엔진으로 이벤트를 다시 읽어도 같다
    const replayed = new PassthroughExecuteEngine(fx.store).getSession(res.sessionId!);
    expect(ids(replayed.spec)).toEqual(['AC-1', 'AC-2', 'AC-3']);
  });

  it('문자열 AC 스펙으로 start해도 첫 계획 프롬프트에 AC 문장이 실린다', () => {
    const r = fx.engine.start(legacySpec() as unknown as Spec);
    if (!isOk(r)) throw r.error;
    expect(r.value.executeContext.planningPrompt).toContain('[0] AC-1 (manual) AC0');
  });

  it('생성 때와 같은 규칙에 걸리는 check를 담은 패치는 거부한다', () => {
    const { sessionId } = fx.plannedSession();
    const r = fx.engine.submitSpecPatch(sessionId, {
      acceptanceCriteria: ['AC0', { criterion: '빌드된다', verifyBy: 'command' }],
    });
    expect(isErr(r)).toBe(true);
    if (isErr(r)) expect(r.error.message).toContain('requires check');
  });

  it('AC-2를 뺀 패치 뒤 AC-1, AC-3이 남고 다음 패치의 새 AC는 AC-4를 받는다', () => {
    const { sessionId } = fx.plannedSession();

    const first = patch(sessionId, {
      acceptanceCriteria: [
        { id: 'AC-1', criterion: 'AC0' },
        { id: 'AC-3', criterion: 'AC2' },
      ],
    });
    expect(ids(first)).toEqual(['AC-1', 'AC-3']);

    const second = patch(sessionId, {
      acceptanceCriteria: [
        { id: 'AC-1', criterion: 'AC0' },
        { id: 'AC-3', criterion: 'AC2' },
        { criterion: '새 기준' },
      ],
    });
    expect(ids(second)).toEqual(['AC-1', 'AC-3', 'AC-4']);
  });

  it('가장 큰 번호를 지운 다음 세대에서도 그 번호를 다시 쓰지 않는다', () => {
    const { sessionId } = fx.plannedSession();
    patch(sessionId, { acceptanceCriteria: ['AC0', 'AC1'] });
    const next = patch(sessionId, { acceptanceCriteria: ['AC0', 'AC1', '새 기준'] });
    expect(ids(next)).toEqual(['AC-1', 'AC-2', 'AC-4']);

    // 재생한 세션도 이력으로 같은 번호를 이어 붙인다
    const replayed = new PassthroughExecuteEngine(fx.store);
    const r = replayed.submitSpecPatch(sessionId, {
      acceptanceCriteria: ['AC0', 'AC1', '새 기준', '또 새 기준'],
    });
    expect(isOk(r)).toBe(true);
    expect(ids(replayed.getSession(sessionId).spec)).toEqual(['AC-1', 'AC-2', 'AC-4', 'AC-5']);
  });

  it('가장 큰 번호를 지운 직후에 재생해도 이력에서 그 번호를 찾아 건너뛴다', () => {
    const { sessionId } = fx.plannedSession();
    patch(sessionId, { acceptanceCriteria: ['AC0', 'AC1'] });

    const replayed = new PassthroughExecuteEngine(fx.store);
    const r = replayed.submitSpecPatch(sessionId, {
      acceptanceCriteria: ['AC0', 'AC1', '새 기준'],
    });
    expect(isOk(r)).toBe(true);
    expect(ids(replayed.getSession(sessionId).spec)).toEqual(['AC-1', 'AC-2', 'AC-4']);
  });

  it('현재 AC 문장과 같은 문자열 항목은 그 AC의 id와 verifyBy, check를 유지한다', () => {
    const spec = makeSpec([
      'AC0',
      { criterion: '빌드가 통과한다', verifyBy: 'command', check: 'pnpm build' },
      'AC2',
    ]);
    const { sessionId } = fx.plannedSession(undefined, spec);
    const next = patch(sessionId, { acceptanceCriteria: ['빌드가 통과한다', 'AC2 고침'] });
    expect(next.acceptanceCriteria).toEqual([
      {
        id: 'AC-2',
        criterion: '빌드가 통과한다',
        verifyBy: 'command',
        check: { run: 'pnpm build', judge: 'exit-code' },
      },
      { id: 'AC-4', criterion: 'AC2 고침', verifyBy: 'manual' },
    ]);
  });

  it('현재 스펙에 없는 id를 담은 패치는 거부하고 오류에 그 id를 싣는다', () => {
    const { sessionId } = fx.plannedSession();
    const r = fx.engine.submitSpecPatch(sessionId, {
      acceptanceCriteria: [{ id: 'AC-17', criterion: 'AC0' }],
    });
    expect(isErr(r)).toBe(true);
    if (isErr(r)) expect(r.error.message).toContain('AC-17');
    expect(fx.engine.getSession(sessionId).currentGeneration).toBe(0);
  });

  it('lateral 패치도 모르는 id를 거부한다', () => {
    const { sessionId } = fx.plannedSession();
    const r = fx.engine.submitLateralResult(sessionId, {
      persona: 'multistability',
      specPatch: { acceptanceCriteria: [{ id: 'AC-99', criterion: 'AC0' }] },
      description: 'd',
    });
    expect(isErr(r)).toBe(true);
    if (isErr(r)) expect(r.error.message).toContain('AC-99');
  });

  it('새 번호가 상한을 넘는 lateral 패치는 시도로 기록하지 않는다', () => {
    const spec = makeSpec(['AC0', 'AC1', { id: 'AC-999999999999999', criterion: 'AC2' }]);
    const { sessionId } = fx.plannedSession(undefined, spec);
    // 상한 번호를 지워서 이력에만 남긴다. 현재 스펙만 보면 걸리지 않는다
    patch(sessionId, { acceptanceCriteria: ['AC0', 'AC1'] });

    const before = fx.engine.getSession(sessionId).lateralAttempts;
    const r = fx.engine.submitLateralResult(sessionId, {
      persona: 'multistability',
      specPatch: { acceptanceCriteria: ['AC0', 'AC1', '새 기준'] },
      description: 'd',
    });
    expect(isErr(r)).toBe(true);
    if (isErr(r)) expect(r.error.message).toContain('out of range');
    expect(fx.engine.getSession(sessionId).lateralAttempts).toBe(before);
  });
});

describe('옛 이벤트 재생', () => {
  let fx: ExecuteFixture;

  beforeEach(() => {
    fx = createExecuteFixture('ac-id-legacy-events');
  });
  afterEach(() => fx.close());

  it('문자열 AC가 담긴 EXECUTE_SESSION_STARTED와 EVOLVE_SPEC_PATCHED를 읽어도 AC 레코드 배열이 된다', () => {
    const sessionId = `legacy-${randomUUID()}`;
    const spec = legacySpec();
    fx.store.append(EXECUTE_AGGREGATE_TYPE, sessionId, EventType.EXECUTE_SESSION_STARTED, {
      specId: 'legacy-spec',
      goal: spec.goal,
      acCount: 3,
      spec,
    });
    fx.store.append(EXECUTE_AGGREGATE_TYPE, sessionId, EventType.EVOLVE_SPEC_PATCHED, {
      generation: 1,
      patch: { acceptanceCriteria: ['AC0', 'AC1 고침'] },
      spec: { ...spec, acceptanceCriteria: ['AC0', 'AC1 고침'] },
      delta: { fieldsChanged: ['acceptanceCriteria'], similarity: 0.8, generation: 1 },
    });

    const session = new ExecuteSessionRepository(fx.store).reconstruct(sessionId);
    expect(session).not.toBeNull();
    expect(session!.spec.acceptanceCriteria).toEqual([
      { id: 'AC-1', criterion: 'AC0', verifyBy: 'manual' },
      { id: 'AC-2', criterion: 'AC1 고침', verifyBy: 'manual' },
    ]);
    expect(session!.evolutionHistory[0]!.spec.acceptanceCriteria).toEqual([
      { id: 'AC-1', criterion: 'AC0', verifyBy: 'manual' },
      { id: 'AC-2', criterion: 'AC1', verifyBy: 'manual' },
      { id: 'AC-3', criterion: 'AC2', verifyBy: 'manual' },
    ]);
  });

  it('문자열 check로 저장된 세션을 읽으면 { run, judge } 꼴이 된다', () => {
    const sessionId = `text-check-${randomUUID()}`;
    const spec = {
      ...legacySpec(),
      acceptanceCriteria: [
        { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' },
        { id: 'AC-2', criterion: 'check가 없다', verifyBy: 'command' },
      ],
    };
    fx.store.append(EXECUTE_AGGREGATE_TYPE, sessionId, EventType.EXECUTE_SESSION_STARTED, {
      specId: 'legacy-spec',
      goal: spec.goal,
      acCount: 2,
      spec,
    });

    const session = new ExecuteSessionRepository(fx.store).reconstruct(sessionId);
    expect(session!.spec.acceptanceCriteria).toEqual([
      {
        id: 'AC-1',
        criterion: '빌드된다',
        verifyBy: 'command',
        check: { run: 'pnpm build', judge: 'exit-code' },
      },
      { id: 'AC-2', criterion: 'check가 없다', verifyBy: 'manual' },
    ]);
  });
});
