import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_LIMIT,
  RATCHET_PATH,
  SLACK,
  type Sizes,
  collectSizes,
  findBaselineProblems,
  findShapeProblems,
  findSizeProblems,
  run,
  toRatchet,
} from '../../scripts/verify-skill-size.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BIG = 100_000;

describe('findSizeProblems', () => {
  it.each([
    ['기록과 같다', BIG],
    ['여유 끝까지 늘었다', BIG + SLACK],
    ['여유 끝까지 줄었다', BIG - SLACK],
  ])('%s: 통과', (_name, bytes) => {
    expect(findSizeProblems({ review: bytes }, { review: BIG })).toEqual([]);
  });

  it('여유를 1바이트라도 넘게 늘면 references로 나누라고 알린다', () => {
    const problems = findSizeProblems({ review: BIG + SLACK + 1 }, { review: BIG });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/plugin\/skills\/review\/SKILL\.md: 104097바이트.*references\//);
  });

  it('여유를 넘게 줄면 기록을 내리라고 알린다', () => {
    const bytes = BIG - SLACK - 1;
    expect(findSizeProblems({ review: bytes }, { review: BIG })[0]).toContain(`${bytes}로 내린다`);
  });

  it('기본 상한 아래로 줄면 기록을 지우라고 알린다', () => {
    expect(findSizeProblems({ review: 100 }, { review: BIG })[0]).toMatch(
      /기록\(100000\)을 지운다/,
    );
  });

  it('기록에 없는 새 스킬은 기본 상한까지 통과하고 넘으면 실패한다', () => {
    expect(findSizeProblems({ fresh: DEFAULT_LIMIT }, {})).toEqual([]);
    expect(findSizeProblems({ fresh: DEFAULT_LIMIT + 1 }, {})[0]).toContain('기본 상한(20480)');
  });

  it('없는 스킬이 기록에 남아 있으면 실패한다', () => {
    expect(findSizeProblems({}, { gone: BIG })[0]).toContain('gone: 없는 스킬이다');
  });

  it('Object 기본 속성과 이름이 같은 스킬도 기록에 없는 것으로 본다', () => {
    expect(findSizeProblems({ constructor: DEFAULT_LIMIT + 1 }, {})).toHaveLength(1);
  });
});

describe('findShapeProblems', () => {
  it.each([
    ['배열', []],
    ['null', null],
    ['문자열 값', { review: '100000' }],
    ['소수', { review: BIG + 0.5 }],
    ['기본 상한 이하', { review: DEFAULT_LIMIT }],
  ])('%s: 실패', (_name, ratchet) => {
    expect(findShapeProblems(ratchet)).toHaveLength(1);
  });

  it('기본 상한보다 큰 정수면 통과', () => {
    expect(findShapeProblems({ review: DEFAULT_LIMIT + 1 })).toEqual([]);
  });
});

describe('findBaselineProblems', () => {
  const ref = 'origin/main';

  it('같거나 내린 기록은 통과', () => {
    expect(findBaselineProblems({ a: BIG }, { a: BIG, b: BIG }, ref)).toEqual([]);
  });

  it('다른 스킬을 내려 합계가 줄어도 올린 기록은 실패', () => {
    const problems = findBaselineProblems({ a: BIG + 1, b: 50_000 }, { a: BIG, b: BIG }, ref);
    expect(problems).toEqual([expect.stringContaining('a: 기록이 100001로 origin/main 기준')]);
  });

  it('새로 더한 기록은 실패', () => {
    expect(findBaselineProblems({ a: BIG, b: BIG }, { a: BIG }, ref)[0]).toContain(
      'b: origin/main에',
    );
  });

  it('이름만 바꾼 스킬은 합계가 그대로라 통과', () => {
    expect(findBaselineProblems({ renamed: BIG }, { a: BIG }, ref)).toEqual([]);
  });
});

describe('run', () => {
  let dir = '';
  afterEach(() => {
    vi.restoreAllMocks();
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.com',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: dir, stdio: 'pipe' },
    );

  /** baseline이 null이면 기록 파일 없이 origin/main을 만든다 */
  function makeRepo(body: string, ratchet: Sizes, baseline: Sizes | null): string {
    dir = mkdtempSync(join(tmpdir(), 'skill-size-'));
    mkdirSync(join(dir, 'plugin/skills/review/references'), { recursive: true });
    mkdirSync(join(dir, 'plugin/skills/_shared'), { recursive: true });
    mkdirSync(join(dir, 'scripts'));
    writeFileSync(join(dir, 'plugin/skills/review/SKILL.md'), body);
    writeFileSync(join(dir, 'plugin/skills/review/references/x.md'), 'x'.repeat(BIG));
    writeFileSync(join(dir, 'plugin/skills/_shared/y.md'), 'y'.repeat(BIG));
    git('init', '-q');
    if (baseline) writeFileSync(join(dir, RATCHET_PATH), JSON.stringify(baseline));
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    writeFileSync(join(dir, RATCHET_PATH), JSON.stringify(ratchet));
    return dir;
  }

  function runQuietly(root: string): { code: number; stderr: string } {
    let stderr = '';
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr += String(chunk);
      return true;
    });
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    return { code: run(root), stderr };
  }

  it('글자 수가 아니라 바이트로 세고 SKILL.md만 센다', () => {
    expect(collectSizes(makeRepo('가나', {}, null))).toEqual({ review: 6 });
  });

  it('기준 ref에 기록 파일이 없으면 지금 기록과만 대조한다', () => {
    const root = makeRepo('x'.repeat(BIG), { review: BIG }, null);
    expect(runQuietly(root)).toEqual({ code: 0, stderr: '' });
  });

  it('같은 PR에서 기록을 함께 올리면 실패한다', () => {
    const root = makeRepo('x'.repeat(BIG + 9000), { review: BIG + 9000 }, { review: BIG });
    const { code, stderr } = runQuietly(root);
    expect(code).toBe(1);
    expect(stderr).toContain('verify:skill-size 실패 1건');
    expect(stderr).toContain('기록이 109000로 origin/main 기준(100000)보다 크다');
  });

  it('기본 상한보다 작은 기록은 형식 오류로 실패한다', () => {
    const root = makeRepo('x'.repeat(100), { review: 100 }, null);
    const { code, stderr } = runQuietly(root);
    expect(code).toBe(1);
    expect(stderr).toContain('기록은 기본 상한(20480)보다 큰 정수다');
  });

  it('기준 ref를 못 읽으면 넘기지 않고 실패한다', () => {
    const root = makeRepo('x'.repeat(BIG), { review: BIG }, null);
    git('update-ref', '-d', 'refs/remotes/origin/main');
    expect(runQuietly(root).code).toBe(1);
  });
});

describe('레포의 기록', () => {
  it('지금 스킬 크기와 맞고 기본 상한을 넘는 스킬만 싣는다', () => {
    const ratchet = JSON.parse(readFileSync(join(ROOT, RATCHET_PATH), 'utf8')) as Sizes;
    const sizes = collectSizes(ROOT);
    expect(findShapeProblems(ratchet)).toEqual([]);
    expect(findSizeProblems(sizes, ratchet)).toEqual([]);
    expect(toRatchet({ small: DEFAULT_LIMIT, big: BIG })).toEqual({ big: BIG });
  });
});
