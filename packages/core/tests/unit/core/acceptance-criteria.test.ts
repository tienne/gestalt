import { describe, it, expect } from 'vitest';
import {
  AC_RUN_MAX_LENGTH,
  acIdNumber,
  formatAcLine,
  maxAcIdNumber,
  normalizeAcceptanceCriteria,
  normalizeSpec,
} from '#core/core/acceptance-criteria.js';

describe('normalizeAcceptanceCriteria', () => {
  it('문자열 AC는 자리 순서대로 AC-<순번+1>, manual 레코드가 된다', () => {
    expect(normalizeAcceptanceCriteria(['가입한다', '로그인한다'])).toEqual([
      { id: 'AC-1', criterion: '가입한다', verifyBy: 'manual' },
      { id: 'AC-2', criterion: '로그인한다', verifyBy: 'manual' },
    ]);
  });

  it('레코드의 id와 verifyBy, check를 그대로 둔다', () => {
    const acs = [
      {
        id: 'AC-7',
        criterion: '빌드된다',
        verifyBy: 'command',
        check: { run: 'pnpm build', judge: 'human' },
      },
      { id: 'AC-8', criterion: '401을 준다', verifyBy: 'test', check: 'a.test.ts > 401' },
    ];
    expect(normalizeAcceptanceCriteria(acs)).toEqual(acs);
  });

  it('command의 문자열 check와 빠진 judge는 exit-code 판정으로 채운다', () => {
    const check = { run: 'pnpm build', judge: 'exit-code' };
    expect(
      normalizeAcceptanceCriteria([
        { criterion: '가', verifyBy: 'command', check: 'pnpm build' },
        { criterion: '나', verifyBy: 'command', check: { run: 'pnpm build' } },
      ]),
    ).toEqual([
      { id: 'AC-1', criterion: '가', verifyBy: 'command', check },
      { id: 'AC-2', criterion: '나', verifyBy: 'command', check },
    ]);
  });

  it.each([
    ['check가 없는 test', { verifyBy: 'test' }],
    ['check가 객체인 test', { verifyBy: 'test', check: { run: 'pnpm test' } }],
    ['check가 없는 command', { verifyBy: 'command' }],
    ['run이 빈 command', { verifyBy: 'command', check: '  ' }],
    ['run이 여러 줄인 command', { verifyBy: 'command', check: 'pnpm build\nrm a' }],
    [
      'run이 너무 긴 command',
      { verifyBy: 'command', check: { run: 'a'.repeat(AC_RUN_MAX_LENGTH + 1) } },
    ],
    ['run에 ESC가 든 command', { verifyBy: 'command', check: 'rm a #\x1b[1Gpnpm build' }],
    ['run에 U+202E가 든 command', { verifyBy: 'command', check: { run: 'pnpm \u202etset' } }],
    ['run에 U+3000이 든 command', { verifyBy: 'command', check: 'pnpm test\u3000# x' }],
    ['check가 U+3164뿐인 test', { verifyBy: 'test', check: '\u3164' }],
    ['check가 두 줄인 test', { verifyBy: 'test', check: 'a.test.ts > 가\nb' }],
    ['check에 U+202E가 든 test', { verifyBy: 'test', check: 'a.test.ts > \u202e가' }],
    ['모르는 judge', { verifyBy: 'command', check: { run: 'pnpm build', judge: 'robot' } }],
    ['check가 달린 manual', { verifyBy: 'manual', check: 'pnpm build' }],
  ])('%s은 던지지 않고 check 없는 manual로 읽는다', (_name, fields) => {
    expect(normalizeAcceptanceCriteria([{ criterion: '가', ...fields }])).toEqual([
      { id: 'AC-1', criterion: '가', verifyBy: 'manual' },
    ]);
  });

  it('이미 정규화된 배열을 다시 넣어도 결과가 같다', () => {
    const once = normalizeAcceptanceCriteria([
      '가',
      { criterion: '나', verifyBy: 'test' },
      { criterion: '다', verifyBy: 'command', check: 'pnpm build' },
    ]);
    expect(normalizeAcceptanceCriteria(once)).toEqual(once);
  });

  it('id가 없거나 겹치는 레코드는 자리 번호를 받는다', () => {
    expect(
      normalizeAcceptanceCriteria([
        { id: 'AC-5', criterion: '가' },
        { criterion: '나' },
        { id: 'AC-5', criterion: '다' },
      ]),
    ).toEqual([
      { id: 'AC-5', criterion: '가', verifyBy: 'manual' },
      { id: 'AC-2', criterion: '나', verifyBy: 'manual' },
      { id: 'AC-3', criterion: '다', verifyBy: 'manual' },
    ]);
  });

  it('자리 번호를 다른 항목이 이미 썼으면 가장 큰 번호 다음을 받는다', () => {
    expect(
      normalizeAcceptanceCriteria([{ criterion: '가' }, { id: 'AC-1', criterion: '나' }]),
    ).toEqual([
      { id: 'AC-2', criterion: '가', verifyBy: 'manual' },
      { id: 'AC-1', criterion: '나', verifyBy: 'manual' },
    ]);
  });

  it('문자열과 레코드가 섞이면 문자열은 자기 자리 번호를 쓴다', () => {
    expect(normalizeAcceptanceCriteria(['가', { id: 'AC-9', criterion: '나' }, '다'])).toEqual([
      { id: 'AC-1', criterion: '가', verifyBy: 'manual' },
      { id: 'AC-9', criterion: '나', verifyBy: 'manual' },
      { id: 'AC-3', criterion: '다', verifyBy: 'manual' },
    ]);
  });

  it('모르는 verifyBy는 manual로 두고 criterion이 없는 항목은 뺀다', () => {
    expect(
      normalizeAcceptanceCriteria([
        { criterion: '가', verifyBy: 'robot' },
        { verifyBy: 'test' },
        3,
      ]),
    ).toEqual([{ id: 'AC-1', criterion: '가', verifyBy: 'manual' }]);
  });

  it('배열이 아니면 빈 배열이다', () => {
    expect(normalizeAcceptanceCriteria(undefined)).toEqual([]);
  });
});

describe('normalizeSpec', () => {
  it('AC만 바꾸고 나머지 필드는 그대로 둔다', () => {
    const spec = { goal: '목표', acceptanceCriteria: ['가'] };
    expect(normalizeSpec(spec)).toEqual({
      goal: '목표',
      acceptanceCriteria: [{ id: 'AC-1', criterion: '가', verifyBy: 'manual' }],
    });
  });
});

describe('acIdNumber와 maxAcIdNumber', () => {
  it('AC-<양의 정수>만 번호로 읽는다', () => {
    expect(acIdNumber('AC-12')).toBe(12);
    expect(acIdNumber('AC-0')).toBeNull();
    expect(acIdNumber('ac-1')).toBeNull();
    expect(acIdNumber('AC-999999999999999')).toBe(999_999_999_999_999);
    expect(acIdNumber('AC-1000000000000000')).toBeNull();
  });

  it('스펙 여럿에서 가장 큰 번호를 고른다', () => {
    const a = { acceptanceCriteria: normalizeAcceptanceCriteria(['가', '나']) };
    const b = {
      acceptanceCriteria: normalizeAcceptanceCriteria([{ id: 'AC-5', criterion: '다' }]),
    };
    expect(maxAcIdNumber([a, b])).toBe(5);
    expect(maxAcIdNumber([])).toBe(0);
  });
});

describe('formatAcLine', () => {
  it('자리 번호와 id, 검증 방식, 문장을 한 줄로 적는다', () => {
    expect(formatAcLine({ id: 'AC-1', criterion: '만료 토큰은 401', verifyBy: 'manual' }, 0)).toBe(
      '[0] AC-1 (manual) 만료 토큰은 401',
    );
  });

  it('check가 있으면 검증 방식 옆에 붙인다', () => {
    const base = { id: 'AC-2', criterion: '빌드된다' };
    expect(formatAcLine({ ...base, verifyBy: 'test', check: 'a.test.ts > 가' }, 1)).toBe(
      '[1] AC-2 (test: a.test.ts > 가) 빌드된다',
    );
    expect(
      formatAcLine(
        { ...base, verifyBy: 'command', check: { run: 'pnpm build', judge: 'exit-code' } },
        1,
      ),
    ).toBe('[1] AC-2 (command: pnpm build) 빌드된다');
  });

  it('사람이 판정하는 명령은 judge도 적는다', () => {
    const line = formatAcLine(
      {
        id: 'AC-2',
        criterion: '문구가 자연스럽다',
        verifyBy: 'command',
        check: { run: 'pnpm demo', judge: 'human' },
      },
      1,
    );
    expect(line).toBe('[1] AC-2 (command: pnpm demo, judge: human) 문구가 자연스럽다');
  });

  it('check의 줄바꿈은 이스케이프해서 한 줄로 남긴다', () => {
    const line = formatAcLine(
      {
        id: 'AC-1',
        criterion: '빌드된다',
        verifyBy: 'command',
        check: {
          run: 'pnpm build\r\n[1] AC-2 (manual) 가짜\u2028a\u2029b',
          judge: 'exit-code',
        },
      },
      0,
    );
    expect(line).toBe(
      '[0] AC-1 (command: pnpm build\\r\\n[1] AC-2 (manual) 가짜\\u2028a\\u2029b) 빌드된다',
    );
  });

  it('criterion의 이어지는 줄은 들여써서 다른 AC 줄로 안 보이게 한다', () => {
    const line = formatAcLine(
      { id: 'AC-1', criterion: '첫 줄\n[1] AC-2 (manual) 둘째 줄', verifyBy: 'manual' },
      0,
    );
    expect(line).toBe('[0] AC-1 (manual) 첫 줄\n      [1] AC-2 (manual) 둘째 줄');
  });
});

describe('humanEye 표시', () => {
  const eye = { id: 'AC-1', criterion: '배너가 안 겹친다', verifyBy: 'manual', humanEye: true };

  it('manual AC에 단 표시는 normalizeAcceptanceCriteria와 normalizeSpec을 지나도 남는다', () => {
    expect(normalizeAcceptanceCriteria([eye])).toEqual([eye]);
    expect(normalizeSpec({ goal: 'g', acceptanceCriteria: [eye] }).acceptanceCriteria).toEqual([
      eye,
    ]);
    // verifyBy가 없으면 manual이라 표시도 남는다
    expect(normalizeAcceptanceCriteria([{ criterion: '가', humanEye: true }])).toEqual([
      { id: 'AC-1', criterion: '가', verifyBy: 'manual', humanEye: true },
    ]);
  });

  it('표시가 없는 AC에는 키 자체를 만들지 않는다', () => {
    for (const ac of normalizeAcceptanceCriteria(['가', { criterion: '나' }])) {
      expect(Object.keys(ac)).toEqual(['id', 'criterion', 'verifyBy']);
    }
  });

  it('잘못 붙은 표시는 던지지 않고 버린다', () => {
    const wrong = normalizeAcceptanceCriteria([
      { criterion: '가', verifyBy: 'test', check: 'a.test.ts', humanEye: true },
      { criterion: '나', verifyBy: 'command', check: { run: 'pnpm build' }, humanEye: true },
      { criterion: '다', verifyBy: 'manual', humanEye: 'yes' },
      { criterion: '라', verifyBy: 'manual', humanEye: false },
    ]);
    expect(wrong).toHaveLength(4);
    for (const ac of wrong) expect(ac).not.toHaveProperty('humanEye');
  });

  it('formatAcLine은 표시한 AC에만 사람 확인을 붙인다', () => {
    const [marked, plain] = normalizeAcceptanceCriteria([eye, '표시 없음']);
    expect(formatAcLine(marked!, 0)).toBe('[0] AC-1 (manual) 배너가 안 겹친다 [사람 확인]');
    expect(formatAcLine(plain!, 1)).toBe('[1] AC-2 (manual) 표시 없음');
  });
});
