import { describe, it, expect } from 'vitest';
import {
  acceptanceCriteriaSchema,
  computeAcIdFloor,
  findCriteriaPatchErrors,
  mergeCriteriaPatch,
  normalizeAcceptanceCriteria,
} from '#engine/spec/acceptance-criteria.js';
import { applySpecPatch } from '#engine/execute/spec-patch-applier.js';
import { validateSpecPatch } from '#engine/execute/spec-patch-validator.js';
import type { AcceptanceCriterion, Spec } from '#core/core/types.js';

const threeAcs = (): AcceptanceCriterion[] => normalizeAcceptanceCriteria(['가', '나', '다']);

function makeSpec(acceptanceCriteria: AcceptanceCriterion[] = threeAcs()): Spec {
  return {
    version: '1.0',
    goal: '목표',
    constraints: ['제약'],
    acceptanceCriteria,
    ontologySchema: { entities: [], relations: [] },
    gestaltAnalysis: [],
    metadata: { specId: 's', interviewSessionId: 'i', resolutionScore: 0.9, generatedAt: '' },
  };
}

describe('acceptanceCriteriaSchema', () => {
  it('문자열 AC를 AC-<순번+1>, manual 레코드로 바꾼다', () => {
    expect(acceptanceCriteriaSchema.parse(['가', '나'])).toEqual([
      { id: 'AC-1', criterion: '가', verifyBy: 'manual' },
      { id: 'AC-2', criterion: '나', verifyBy: 'manual' },
    ]);
  });

  it('레코드의 verifyBy와 check를 지우지 않는다', () => {
    const parsed = acceptanceCriteriaSchema.parse([
      { criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' },
    ]);
    expect(parsed[0]).toEqual({
      id: 'AC-1',
      criterion: '빌드된다',
      verifyBy: 'command',
      check: 'pnpm build',
    });
  });

  it('AC-<양의 정수> 꼴이 아닌 id와 겹치는 id를 거른다', () => {
    const bad = acceptanceCriteriaSchema.safeParse([{ id: 'X-1', criterion: '가' }]);
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]!.message).toContain('X-1');

    const dup = acceptanceCriteriaSchema.safeParse([
      { id: 'AC-1', criterion: '가' },
      { id: 'AC-1', criterion: '나' },
    ]);
    expect(dup.success).toBe(false);
  });

  it('15자리를 넘는 id를 거른다', () => {
    // 2^53을 넘는 번호는 1을 더해도 같은 수라 새 AC 둘이 같은 id를 받는다
    const parsed = acceptanceCriteriaSchema.safeParse([
      { id: 'AC-9007199254740992', criterion: '가' },
      '나',
      '다',
    ]);
    expect(parsed.success).toBe(false);
  });

  it('서버가 붙일 번호가 상한을 넘으면 거른다', () => {
    // 'b'의 자리 번호 2를 앞 항목이 써서 가장 큰 번호 다음을 받아야 하는데 그 번호가 16자리다
    const parsed = acceptanceCriteriaSchema.safeParse([
      { id: 'AC-2', criterion: '가' },
      '나',
      { id: 'AC-999999999999999', criterion: '다' },
    ]);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]!.message).toContain('AC-1000000000000000');
      expect(parsed.error.issues[0]!.path).toEqual([1, 'id']);
    }
  });
});

describe('mergeCriteriaPatch', () => {
  it('AC-2를 뺀 패치를 적용하면 AC-1과 AC-3의 id가 남는다', () => {
    const current = threeAcs();
    const { next, changes } = mergeCriteriaPatch(
      current,
      [
        { id: 'AC-1', criterion: '가' },
        { id: 'AC-3', criterion: '다' },
      ],
      3,
    );
    expect(next.map((ac) => ac.id)).toEqual(['AC-1', 'AC-3']);
    expect(changes).toEqual({ added: [], removed: ['AC-2'], modified: [] });
  });

  it('이어서 id 없이 AC를 더하면 지운 AC-2를 다시 쓰지 않고 AC-4를 붙인다', () => {
    const first = mergeCriteriaPatch(
      threeAcs(),
      [
        { id: 'AC-1', criterion: '가' },
        { id: 'AC-3', criterion: '다' },
      ],
      3,
    ).next;
    const { next, changes } = mergeCriteriaPatch(
      first,
      [{ id: 'AC-1', criterion: '가' }, { id: 'AC-3', criterion: '다' }, { criterion: '라' }],
      3,
    );
    expect(next.map((ac) => ac.id)).toEqual(['AC-1', 'AC-3', 'AC-4']);
    expect(next[2]).toEqual({ id: 'AC-4', criterion: '라', verifyBy: 'manual' });
    expect(changes.added).toEqual(['AC-4']);
  });

  it('가장 큰 번호를 지운 뒤에도 이력에서 쓴 번호보다 큰 번호를 붙인다', () => {
    // 현재 스펙에는 AC-2까지만 남았지만 이력에 AC-3이 있었다
    const current = normalizeAcceptanceCriteria(['가', '나']);
    const { next } = mergeCriteriaPatch(current, ['가', '나', '새 기준'], 3);
    expect(next.map((ac) => ac.id)).toEqual(['AC-1', 'AC-2', 'AC-4']);
  });

  it('idFloor가 현재 스펙의 가장 큰 번호보다 작아도 현재 번호와 겹치지 않는다', () => {
    const { next } = mergeCriteriaPatch(threeAcs(), ['가', '나', '다', '새 기준'], 0);
    expect(next.map((ac) => ac.id)).toEqual(['AC-1', 'AC-2', 'AC-3', 'AC-4']);
  });

  it('같은 문장의 문자열보다 id를 단 항목이 그 AC를 먼저 차지한다', () => {
    const { next } = mergeCriteriaPatch(
      threeAcs(),
      ['가', { id: 'AC-1', criterion: '가 수정' }],
      3,
    );
    expect(next.map((ac) => ac.id)).toEqual(['AC-4', 'AC-1']);
  });

  it('같은 문자열이 두 번 오면 하나만 현재 AC를 이어받는다', () => {
    const { next } = mergeCriteriaPatch(threeAcs(), ['가', '가'], 3);
    expect(next.map((ac) => ac.id)).toEqual(['AC-1', 'AC-4']);
  });

  it('현재 AC 문장과 글자까지 같은 문자열은 그 AC의 id와 verifyBy, check를 그대로 남긴다', () => {
    const current: AcceptanceCriterion[] = [
      { id: 'AC-1', criterion: '가', verifyBy: 'manual' },
      { id: 'AC-2', criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' },
    ];
    const { next, changes } = mergeCriteriaPatch(current, ['빌드된다', '가'], 2);
    expect(next).toEqual([
      { id: 'AC-2', criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' },
      { id: 'AC-1', criterion: '가', verifyBy: 'manual' },
    ]);
    expect(changes).toEqual({ added: [], removed: [], modified: [] });
  });

  it('같은 문장이 없는 문자열은 새 manual AC다', () => {
    const { next, changes } = mergeCriteriaPatch(threeAcs(), ['가 고침'], 3);
    expect(next).toEqual([{ id: 'AC-4', criterion: '가 고침', verifyBy: 'manual' }]);
    expect(changes).toEqual({ added: ['AC-4'], removed: ['AC-1', 'AC-2', 'AC-3'], modified: [] });
  });

  it('id로 고친 AC는 빠진 verifyBy와 check를 물려받고 modified에 오른다', () => {
    const current: AcceptanceCriterion[] = [
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' },
    ];
    const { next, changes } = mergeCriteriaPatch(
      current,
      [{ id: 'AC-1', criterion: '빌드가 통과한다' }],
      1,
    );
    expect(next).toEqual([
      { id: 'AC-1', criterion: '빌드가 통과한다', verifyBy: 'command', check: 'pnpm build' },
    ]);
    expect(changes.modified).toEqual(['AC-1']);
  });

  it('verifyBy를 바꾸면 예전 check는 물려받지 않는다', () => {
    const current: AcceptanceCriterion[] = [
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' },
    ];
    const { next, changes } = mergeCriteriaPatch(
      current,
      [{ id: 'AC-1', criterion: '빌드된다', verifyBy: 'manual' }],
      1,
    );
    expect(next).toEqual([{ id: 'AC-1', criterion: '빌드된다', verifyBy: 'manual' }]);
    expect(changes).toEqual({ added: [], removed: [], modified: ['AC-1'] });
  });

  it('verifyBy만 바꿔도 modified에 오른다', () => {
    const { changes } = mergeCriteriaPatch(
      threeAcs(),
      [{ id: 'AC-1', criterion: '가', verifyBy: 'test' }, '나', '다'],
      3,
    );
    expect(changes).toEqual({ added: [], removed: [], modified: ['AC-1'] });
  });

  it('check만 바꿔도 modified에 오른다', () => {
    const current: AcceptanceCriterion[] = [
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' },
    ];
    const { changes } = mergeCriteriaPatch(
      current,
      [{ id: 'AC-1', criterion: '빌드된다', check: 'pnpm test' }],
      1,
    );
    expect(changes).toEqual({ added: [], removed: [], modified: ['AC-1'] });
  });

  it('verifyBy와 check를 함께 바꾸면 새 값을 그대로 쓴다', () => {
    const current: AcceptanceCriterion[] = [
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' },
    ];
    const { next, changes } = mergeCriteriaPatch(
      current,
      [{ id: 'AC-1', criterion: '빌드된다', verifyBy: 'test', check: 'tests/build.test.ts' }],
      1,
    );
    expect(next).toEqual([
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'test', check: 'tests/build.test.ts' },
    ]);
    expect(changes).toEqual({ added: [], removed: [], modified: ['AC-1'] });
  });

  it('새 레코드의 verifyBy와 check를 남긴다', () => {
    const { next, changes } = mergeCriteriaPatch(
      threeAcs(),
      ['가', '나', '다', { criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' }],
      3,
    );
    expect(next[3]).toEqual({
      id: 'AC-4',
      criterion: '빌드된다',
      verifyBy: 'command',
      check: 'pnpm build',
    });
    expect(changes).toEqual({ added: ['AC-4'], removed: [], modified: [] });
  });

  it('현재 스펙에 없는 id는 그 id를 오류 문구에 싣고 거부한다', () => {
    expect(findCriteriaPatchErrors(threeAcs(), [{ id: 'AC-9', criterion: '가' }])[0]).toContain(
      'AC-9',
    );
    expect(() => mergeCriteriaPatch(threeAcs(), [{ id: 'AC-9', criterion: '가' }], 3)).toThrow(
      /AC-9/,
    );
  });

  it('패치 안에서 겹치는 id를 거부한다', () => {
    const dup = [
      { id: 'AC-1', criterion: '가' },
      { id: 'AC-1', criterion: '나' },
    ];
    expect(findCriteriaPatchErrors(threeAcs(), dup)).toEqual([
      'acceptanceCriteria[1].id "AC-1" is duplicated',
    ]);
    expect(validateSpecPatch({ acceptanceCriteria: dup }, makeSpec()).valid).toBe(false);
  });

  it('새 번호가 상한을 넘으면 거부하고 번호가 필요 없는 패치는 받는다', () => {
    const top = 999_999_999_999_999;
    expect(findCriteriaPatchErrors(threeAcs(), ['가', '새 기준'], top)).toEqual([
      'acceptanceCriteria[1] would get id "AC-1000000000000000", which is out of range',
    ]);
    expect(() => mergeCriteriaPatch(threeAcs(), ['새 기준'], top)).toThrow(/out of range/);
    expect(findCriteriaPatchErrors(threeAcs(), ['가', '나'], top)).toEqual([]);
  });
});

describe('computeAcIdFloor', () => {
  it('현재 스펙과 진화 이력 스펙에서 쓴 가장 큰 번호를 고른다', () => {
    const history = [{ spec: makeSpec(threeAcs()) }];
    const current = makeSpec(normalizeAcceptanceCriteria(['가']));
    expect(computeAcIdFloor({ spec: current, evolutionHistory: history })).toBe(3);
  });
});

describe('applySpecPatch와 validateSpecPatch의 AC id', () => {
  it('applySpecPatch는 id를 지키고 바뀐 AC 목록을 따로 돌려준다', () => {
    const { newSpec, acChanges } = applySpecPatch(
      makeSpec(),
      {
        acceptanceCriteria: [
          { id: 'AC-1', criterion: '가' },
          { id: 'AC-3', criterion: '다' },
        ],
      },
      1,
    );
    expect(newSpec.acceptanceCriteria.map((ac) => ac.id)).toEqual(['AC-1', 'AC-3']);
    expect(acChanges).toEqual({ added: [], removed: ['AC-2'], modified: [] });
  });

  it('applySpecPatch는 idFloor를 받으면 그보다 큰 번호를 붙인다', () => {
    const { newSpec } = applySpecPatch(
      makeSpec(normalizeAcceptanceCriteria(['가'])),
      { acceptanceCriteria: ['가', '새 기준'] },
      2,
      5,
    );
    expect(newSpec.acceptanceCriteria.map((ac) => ac.id)).toEqual(['AC-1', 'AC-6']);
  });

  it('validateSpecPatch는 현재 스펙에 없는 id를 그 id와 함께 거부한다', () => {
    const result = validateSpecPatch(
      { acceptanceCriteria: [{ id: 'AC-42', criterion: '가' }] },
      makeSpec(),
    );
    expect(result.valid).toBe(false);
    expect(result.errors.map((e) => e.message).join(' ')).toContain('AC-42');
  });
});
