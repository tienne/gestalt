import { describe, expect, it } from 'vitest';
import {
  fillPlanAcIds,
  findAc,
  missingAcs,
  resolveAcRef,
  resolveTaskAcRefs,
  withAcId,
} from '#core/core/ac-refs.js';
import type { AcceptanceCriterion } from '#core/core/types.js';

const ac = (id: string): AcceptanceCriterion => ({
  id,
  criterion: `${id} 문장`,
  verifyBy: 'manual',
});

/** AC-2를 지운 스펙이라 순번 1이 AC-3을 가리킨다 */
const spec = { acceptanceCriteria: [ac('AC-1'), ac('AC-3')] };

describe('resolveAcRef', () => {
  it.each([
    ['acIndex만', { acIndex: 1 }],
    ['acId만', { acId: 'AC-3' }],
    ['둘 다', { acIndex: 1, acId: 'AC-3' }],
  ])('%s 와도 현재 스펙의 순번과 id를 같이 돌려준다', (_label, ref) => {
    expect(resolveAcRef(spec, ref)).toEqual({ ok: true, value: { acIndex: 1, acId: 'AC-3' } });
  });

  it.each([
    ['서로 다른 AC', { acIndex: 1, acId: 'AC-1' }, 'acIndex 1 points to AC-3, but acId is "AC-1"'],
    ['지워진 id', { acIndex: 1, acId: 'AC-2' }, 'acIndex 1 points to AC-3, but acId is "AC-2"'],
    [
      '범위 밖 순번과 id',
      { acIndex: 2, acId: 'AC-3' },
      'acIndex 2 is out of range (0-1), but acId is "AC-3"',
    ],
    ['범위 밖 순번', { acIndex: 2 }, 'AC index 2 is out of range (0-1)'],
    ['모르는 id', { acId: 'AC-2' }, 'acId "AC-2" is not in the current spec (AC-1, AC-3)'],
    ['둘 다 없음', {}, 'acIndex or acId is required'],
  ])('%s이면 이유를 적어 거절한다', (_label, ref, error) => {
    expect(resolveAcRef(spec, ref)).toEqual({ ok: false, error });
  });
});

describe('resolveTaskAcRefs', () => {
  it('sourceAC와 sourceACIds 가운데 온 것으로 나머지를 채운다', () => {
    const value = { sourceAC: [0, 1], sourceACIds: ['AC-1', 'AC-3'] };
    expect(resolveTaskAcRefs(spec, { sourceAC: [0, 1] })).toEqual({ ok: true, value });
    expect(resolveTaskAcRefs(spec, { sourceACIds: ['AC-1', 'AC-3'] })).toEqual({ ok: true, value });
  });

  it('순서만 다른 묶음은 같은 묶음으로 본다', () => {
    expect(resolveTaskAcRefs(spec, { sourceAC: [0, 1], sourceACIds: ['AC-3', 'AC-1'] })).toEqual({
      ok: true,
      value: { sourceAC: [0, 1], sourceACIds: ['AC-1', 'AC-3'] },
    });
  });

  it('두 묶음이 다르거나 모르는 id가 있으면 거절한다', () => {
    expect(resolveTaskAcRefs(spec, { sourceAC: [0], sourceACIds: ['AC-3'] })).toEqual({
      ok: false,
      error: 'sourceAC [0] points to [AC-1], but sourceACIds is [AC-3]',
    });
    expect(resolveTaskAcRefs(spec, { sourceACIds: ['AC-2'] })).toMatchObject({ ok: false });
    expect(resolveTaskAcRefs(spec, {})).toMatchObject({ ok: false });
  });

  it('범위 밖 순번은 allowUnknownIndex일 때만 받고 id에서는 뺀다', () => {
    expect(resolveTaskAcRefs(spec, { sourceAC: [0, 7] })).toMatchObject({ ok: false });
    expect(resolveTaskAcRefs(spec, { sourceAC: [0, 7] }, { allowUnknownIndex: true })).toEqual({
      ok: true,
      value: { sourceAC: [0, 7], sourceACIds: ['AC-1'] },
    });
  });
});

describe('저장된 기록 읽기', () => {
  it('findAc는 acId가 있으면 순번을 안 보고 없을 때만 순번으로 찾는다', () => {
    expect(findAc(spec, { acIndex: 2, acId: 'AC-3' })).toMatchObject({ index: 1 });
    expect(findAc(spec, { acIndex: 1, acId: 'AC-2' })).toBeUndefined();
    expect(findAc(spec, { acIndex: 1 })?.ac.id).toBe('AC-3');
    expect(findAc(spec, { acIndex: 5 })).toBeUndefined();
  });

  it('withAcId는 순번으로 id를 채우고 스펙에 없는 순번은 그대로 둔다', () => {
    expect(withAcId(spec, { acIndex: 1 })).toEqual({ acIndex: 1, acId: 'AC-3' });
    expect(withAcId(spec, { acIndex: 9 })).toEqual({ acIndex: 9 });
  });

  it('missingAcs는 빠진 AC를 id와 순번으로 알려준다', () => {
    expect(missingAcs(spec, [{ acIndex: 0, acId: 'AC-1' }])).toEqual(['AC-3 (index 1)']);
  });

  it('fillPlanAcIds는 옛 계획의 빈칸만 채운다', () => {
    const classified = { acText: '', classification: 'figure', priority: 'high', reasoning: '' };
    const task = {
      title: '',
      description: '',
      isImplicit: false,
      estimatedComplexity: 'low',
      dependsOn: [],
    };
    const filled = fillPlanAcIds({
      classifiedACs: [
        { acIndex: 0, ...classified },
        { acIndex: 1, acId: 'AC-7', ...classified },
      ],
      atomicTasks: [
        { taskId: 'a', sourceAC: [0, 1], ...task },
        { taskId: 'b', sourceAC: [0], sourceACIds: ['AC-9'], ...task },
      ],
    } as Parameters<typeof fillPlanAcIds>[0]);
    expect(filled.classifiedACs.map((c) => c.acId)).toEqual(['AC-1', 'AC-7']);
    expect(filled.atomicTasks.map((t) => t.sourceACIds)).toEqual([['AC-1', 'AC-7'], ['AC-9']]);
  });
});
