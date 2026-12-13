import { describe, expect, it } from 'vitest';
import {
  FILE_KEY,
  type FoundCounts,
  type RatchetSpec,
  addFound,
  baselineRef,
  compareCounts,
  findRatchetProblems,
  findTotalIncreaseProblems,
  sumCounts,
} from '../../scripts/lib/allowlist-ratchet.js';

const FILE = 'packages/a/src/a.ts';

const byFile: RatchetSpec = {
  subject: () => '빈 catch가',
  unlisted: (file, _key, count) => `${file}: 허용 목록에 없는 빈 catch ${count}개`,
};

const byRule: RatchetSpec = {
  keyField: 'rule',
  keyLabel: '규칙',
  subject: (rule) => `${rule} 위반이`,
  unlisted: (file, rule, count) => `${file}: 허용 목록에 없는 ${rule} 위반 ${count}개`,
};

function found(rows: [string, string, number][]): FoundCounts {
  const map: FoundCounts = new Map();
  for (const [file, key, count] of rows) addFound(map, file, key, count);
  return map;
}

describe('findRatchetProblems 파일 단위', () => {
  const entry = (count: number, reason = '종료 경로라 실패를 무시한다') => ({
    file: FILE,
    count,
    reason,
  });

  it('개수가 같으면 문제가 없다', () => {
    expect(findRatchetProblems(byFile, found([[FILE, FILE_KEY, 2]]), [entry(2)])).toEqual([]);
  });

  it('늘면 실패다', () => {
    expect(findRatchetProblems(byFile, found([[FILE, FILE_KEY, 3]]), [entry(2)])).toEqual([
      `${FILE}: 빈 catch가 3개로 허용 목록(2개)보다 많다`,
    ]);
  });

  it('줄어도 실패다. 0이면 지우라고 한다', () => {
    expect(findRatchetProblems(byFile, found([[FILE, FILE_KEY, 1]]), [entry(2)])).toEqual([
      `${FILE}: 빈 catch가 1개로 줄었다. 허용 목록 count(2)를 1로 고친다`,
    ]);
    expect(findRatchetProblems(byFile, found([]), [entry(2)])).toEqual([
      expect.stringContaining('지운다'),
    ]);
  });

  it('목록에 없는 파일은 실패다', () => {
    expect(findRatchetProblems(byFile, found([[FILE, FILE_KEY, 1]]), [])).toEqual([
      `${FILE}: 허용 목록에 없는 빈 catch 1개`,
    ]);
  });

  it('reason이 비면 실패다', () => {
    const problems = findRatchetProblems(byFile, found([[FILE, FILE_KEY, 1]]), [entry(1, '  ')]);
    expect(problems).toEqual([expect.stringContaining('reason에 이 자리를 남겨 두는 이유')]);
  });

  it('모양이 틀리거나 와일드카드, 중복, 0 이하 count는 실패다', () => {
    expect(findRatchetProblems(byFile, found([]), {})).toEqual(['허용 목록은 배열이다']);
    const problems = findRatchetProblems(byFile, found([[FILE, FILE_KEY, 2]]), [
      { file: FILE, count: 1 },
      { file: 'packages/*/src/a.ts', count: 1, reason: 'x' },
      entry(1),
      entry(1),
      { ...entry(0), file: 'b.ts' },
    ]);
    expect(problems).toEqual(
      expect.arrayContaining([
        '허용 목록 0번 항목: file, reason은 문자열이고 count는 숫자다',
        expect.stringContaining('와일드카드는 받지 않는다. 파일을 정확히 적는다'),
        expect.stringContaining('같은 파일의 항목이 두 번 있다'),
        expect.stringContaining('count는 1 이상의 정수다'),
      ]),
    );
  });
});

describe('findRatchetProblems 키 단위', () => {
  it('파일 안에서 키마다 따로 맞춘다', () => {
    const list = [
      { file: FILE, rule: 'a', count: 1, reason: '옛 코드' },
      { file: FILE, rule: 'b', count: 2, reason: '옛 코드' },
    ];
    expect(
      findRatchetProblems(
        byRule,
        found([
          [FILE, 'a', 1],
          [FILE, 'b', 2],
        ]),
        list,
      ),
    ).toEqual([]);
    expect(
      findRatchetProblems(
        byRule,
        found([
          [FILE, 'a', 2],
          [FILE, 'b', 1],
        ]),
        list,
      ),
    ).toEqual([
      `${FILE}: a 위반이 2개로 허용 목록(1개)보다 많다`,
      `${FILE}: b 위반이 1개로 줄었다. 허용 목록 count(2)를 1로 고친다`,
    ]);
  });

  it('키 칸 이름이 메시지에 들어간다', () => {
    const problems = findRatchetProblems(byRule, found([]), [
      { file: FILE, count: 1, reason: 'x' },
    ]);
    expect(problems).toEqual([
      '허용 목록 0번 항목: file, rule, reason은 문자열이고 count는 숫자다',
    ]);
  });
});

describe('합계 비교', () => {
  it('목록 합계를 센다', () => {
    expect(
      sumCounts(byFile, [
        { file: 'a', count: 2, reason: 'x' },
        { file: 'b', count: 3, reason: 'x' },
      ]),
    ).toBe(5);
  });

  it('기준보다 늘면 실패, 같거나 줄면 통과다', () => {
    expect(findTotalIncreaseProblems('빈 catch', 5, 5, 'origin/main')).toEqual([]);
    expect(findTotalIncreaseProblems('빈 catch', 4, 5, 'origin/main')).toEqual([]);
    expect(findTotalIncreaseProblems('빈 catch', 6, 5, 'origin/main')).toEqual([
      expect.stringContaining('origin/main 기준(5개)보다 많다'),
    ]);
  });
});

describe('compareCounts', () => {
  const messages = {
    over: (file: string, key: string, count: number, limit: number | undefined) =>
      `over ${file} ${key} ${count}/${limit ?? '-'}`,
    under: (file: string, key: string, count: number, limit: number) =>
      `under ${file} ${key} ${count}/${limit}`,
  };

  it('늘어난 자리를 found 순서로 먼저, 줄어든 자리를 limits 순서로 뒤에 돌려준다', () => {
    const counts = found([
      ['b', 'x', 3],
      ['a', 'y', 1],
    ]);
    const limits = [
      { file: 'a', key: 'z', count: 2 },
      { file: 'b', key: 'x', count: 2 },
    ];
    expect(compareCounts(counts, limits, messages)).toEqual([
      'over b x 3/2',
      'over a y 1/-',
      'under a z 0/2',
    ]);
  });

  it('목록에 없는 자리라도 0개면 문제로 보지 않는다', () => {
    expect(compareCounts(found([['a', 'x', 0]]), [], messages)).toEqual([]);
  });

  it('normalizeKey로 대소문자가 다른 키를 같게 본다', () => {
    const counts = found([['a', '#abcdef', 1]]);
    const limits = [{ file: 'a', key: '#ABCDEF', count: 1 }];
    expect(compareCounts(counts, limits, messages, (key) => key.toLowerCase())).toEqual([]);
  });
});

describe('baselineRef', () => {
  it('PR CI의 base 브랜치를 쓰고 없거나 이상한 값이면 origin/main이다', () => {
    expect(baselineRef({})).toBe('origin/main');
    expect(baselineRef({ GITHUB_BASE_REF: 'feat/pr-1' })).toBe('origin/feat/pr-1');
    expect(baselineRef({ GITHUB_BASE_REF: '--upload-pack=x' })).toBe('origin/main');
    expect(baselineRef({ GITHUB_BASE_REF: 'a..b' })).toBe('origin/main');
    expect(baselineRef({ GITHUB_BASE_REF: '' })).toBe('origin/main');
  });
});
