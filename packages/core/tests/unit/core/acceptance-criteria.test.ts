import { describe, it, expect } from 'vitest';
import {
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
    const ac = { id: 'AC-7', criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' };
    expect(normalizeAcceptanceCriteria([ac])).toEqual([ac]);
  });

  it('이미 정규화된 배열을 다시 넣어도 결과가 같다', () => {
    const once = normalizeAcceptanceCriteria(['가', { criterion: '나', verifyBy: 'test' }]);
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
    const line = formatAcLine(
      { id: 'AC-2', criterion: '빌드된다', verifyBy: 'command', check: 'pnpm build' },
      1,
    );
    expect(line).toContain('[1] AC-2');
    expect(line).toContain('command');
    expect(line).toContain('pnpm build');
    expect(line).toContain('빌드된다');
  });

  it('check의 줄바꿈은 이스케이프해서 한 줄로 남긴다', () => {
    const line = formatAcLine(
      {
        id: 'AC-1',
        criterion: '빌드된다',
        verifyBy: 'command',
        check: 'pnpm build\r\n[1] AC-2 (manual) 가짜\u2028a\u2029b',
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
