import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  collectFiles,
  findBaselineProblems,
  findRatchetProblems,
  type KindCounts,
  type Ratchet,
  readBaseline,
  readRatchet,
  run,
  scanFiles,
  scanSource,
  stripVars,
  toRatchet,
} from '../../../scripts/verify-design-hardcode.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const FILE = 'packages/viewer/src/a.ts';

function counts(partial: Partial<KindCounts>): KindCounts {
  return {
    'font-size': 0,
    'font-weight': 0,
    radius: 0,
    shadow: 0,
    motion: 0,
    'legacy-token': 0,
    ...partial,
  };
}

describe('stripVars', () => {
  it('안긴 괄호까지 var()를 지운다', () => {
    expect(stripVars('0 0 0 var(--a, var(--b)) red')).toBe('0 0 0  red');
  });
});

describe('scanSource', () => {
  it('px로 적은 글자 크기와 font 줄임 속성, SVG 속성을 센다', () => {
    const src =
      'a{font-size:12px} b{font-size:var(--gestalt-type-body-size)} c{font:600 13px/1.4 sans-serif} ' +
      '<text font-size="11"> <text font-size="${i === 0 ? 15 : 13}"> d{font-size:.8em}';
    expect(scanSource(src)).toEqual(counts({ 'font-size': 4, 'font-weight': 1 }));
  });

  it('숫자로 적은 굵기만 센다', () => {
    const src =
      'a{font-weight:600} b{font-weight:var(--gestalt-weight-semibold)} c{font-weight:bold}';
    expect(scanSource(src)['font-weight']).toBe(1);
  });

  it('px가 들어간 모서리를 센다. 커스텀 속성 선언과 퍼센트는 세지 않는다', () => {
    const src =
      'a{border-radius:6px} b{border-top-left-radius:4px} c{border-radius:var(--gestalt-radius-tab)} ' +
      'd{border-radius:50%} e{--x-border-radius:6px}';
    expect(scanSource(src).radius).toBe(2);
  });

  it('토큰과 키워드만 있는 그림자는 세지 않는다', () => {
    const src =
      'a{box-shadow:0 1px 2px red} b{box-shadow:var(--gestalt-ring),var(--gestalt-shadow-card)} ' +
      'c{box-shadow:none !important} d{box-shadow:${shadow}} e{--gestalt-shadow-card:0 1px 2px red}';
    expect(scanSource(src).shadow).toBe(1);
  });

  it('시간을 적은 transition과 animation을 센다', () => {
    const src =
      'a{transition:opacity .2s ease} b{animation:spin 1200ms linear infinite} ' +
      'c{transition:opacity var(--gestalt-duration-color) var(--gestalt-ease-color)} d{animation-delay:80ms}';
    expect(scanSource(src).motion).toBe(3);
  });

  it('옛 토큰 이름만 세고 이름이 이어지는 새 토큰은 세지 않는다', () => {
    const src = [
      'var(--gestalt-radius-md)',
      'var(--gestalt-radius-card)',
      'var(--gestalt-radius-prompt-card)',
      'var(--gestalt-radius-pill)',
      'var(--gestalt-shadow-active)',
      'var(--gestalt-shadow-tab-active)',
      'var(--gestalt-text-body)',
      'var(--gestalt-color-text-primary)',
      "TEXT['--gestalt-font-size-12']",
      'var(--gestalt-motion-base)',
      'var(--gestalt-duration-base)',
    ].join(' ');
    expect(scanSource(src)['legacy-token']).toBe(6);
  });
});

describe('findRatchetProblems', () => {
  it('기록과 같으면 문제가 없다', () => {
    const found = new Map([[FILE, counts({ radius: 2 })]]);
    expect(findRatchetProblems(found, { [FILE]: { radius: 2 } })).toEqual([]);
  });

  it('기록보다 늘면 실패다. 기록에 없는 파일도 마찬가지다', () => {
    const found = new Map([
      [FILE, counts({ radius: 3 })],
      ['src/b.ts', counts({ motion: 1 })],
    ]);
    const problems = findRatchetProblems(found, { [FILE]: { radius: 2 } });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain(`${FILE}: radius가 3개로 기록(2개)보다 많다`);
    expect(problems[1]).toContain('src/b.ts: motion가 1개로 기록(0개)보다 많다');
  });

  it('줄었는데 기록을 안 내리면 실패다', () => {
    const found = new Map([[FILE, counts({ radius: 1 })]]);
    const problems = findRatchetProblems(found, { [FILE]: { radius: 2, shadow: 1 } });
    expect(problems).toEqual([
      expect.stringContaining(
        'radius가 1개로 줄었다. scripts/design-hardcode-ratchet.json의 기록(2)을 1로 내린다',
      ),
      expect.stringContaining(
        'shadow가 0개로 줄었다. scripts/design-hardcode-ratchet.json의 기록(1)을 지운다',
      ),
    ]);
  });

  it('모양이 틀린 기록은 예외 대신 문제로 돌려준다', () => {
    expect(findRatchetProblems(new Map(), [])).toEqual(['래칫 기록은 파일 경로를 키로 둔 객체다']);
    const problems = findRatchetProblems(new Map(), {
      'packages/*/src/a.ts': { radius: 1 },
      [FILE]: { color: 1, radius: 0 },
    });
    expect(problems.some((p) => p.includes('와일드카드'))).toBe(true);
    expect(problems.some((p) => p.includes('받은 값: color'))).toBe(true);
    expect(problems.some((p) => p.includes('1 이상의 정수'))).toBe(true);
  });
});

describe('findBaselineProblems', () => {
  const ratchet: Ratchet = { [FILE]: { radius: 2, motion: 1 } };

  it('기준에 기록이 없으면(검사를 들여오는 PR) 합계를 비교하지 않는다', () => {
    expect(findBaselineProblems(ratchet, null)).toEqual([]);
  });

  it('종류별 합계가 기준보다 많으면 실패다. 다른 종류가 줄어도 메우지 못한다', () => {
    const problems = findBaselineProblems(ratchet, counts({ radius: 1, motion: 5 }));
    expect(problems).toEqual([
      expect.stringContaining('radius 기록 합계가 2개로 origin/main 기준(1개)보다 많다'),
    ]);
  });
});

function git(cwd: string, args: string[]) {
  const result = spawnSync(
    'git',
    [
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8' },
  );
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}

describe('run', () => {
  let dir = '';
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  // baseline이 있으면 그 기록을 origin/main에 올린 git 레포로 만든다. null이면 기록 없이 올린다
  function makeRepo(source: string, ratchet: Ratchet, baseline?: Ratchet | null): string {
    dir = mkdtempSync(join(tmpdir(), 'design-hardcode-'));
    mkdirSync(join(dir, 'packages/viewer/src'), { recursive: true });
    mkdirSync(join(dir, 'packages/design-system/src/theme'), { recursive: true });
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    writeFileSync(join(dir, FILE), source);
    writeFileSync(
      join(dir, 'packages/design-system/src/theme/tokens.ts'),
      "export const R = { '--gestalt-radius-md': '6px' };",
    );
    const path = join(dir, 'scripts/design-hardcode-ratchet.json');
    if (baseline !== undefined) {
      git(dir, ['init', '-q']);
      if (baseline !== null) writeFileSync(path, JSON.stringify(baseline));
      git(dir, ['add', '.']);
      git(dir, ['commit', '-q', '-m', 'base']);
      git(dir, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    }
    writeFileSync(path, JSON.stringify(ratchet));
    return dir;
  }

  it('기록보다 늘면 종료 코드 1로 끝난다', () => {
    const root = makeRepo("export const a = 'border-radius:6px';", {}, {});
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', join(ROOT, 'scripts/verify-design-hardcode.ts'), '--root', root],
      { encoding: 'utf8' },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('radius가 1개로 기록(0개)보다 많다');
  });

  it('토큰 정의 파일은 세지 않는다', () => {
    const root = makeRepo(
      "export const a = 'border-radius:6px';",
      { [FILE]: { radius: 1 } },
      { [FILE]: { radius: 1 } },
    );
    expect(collectFiles(root)).toEqual([FILE]);
    expect(run(root)).toBe(0);
  });

  it('기록을 함께 올려도 origin/main 합계보다 많으면 실패한다', () => {
    const root = makeRepo(
      "export const a = 'border-radius:6px;border-radius:4px';",
      { [FILE]: { radius: 2 } },
      { [FILE]: { radius: 1 } },
    );
    expect(readBaseline(root)).toEqual(counts({ radius: 1 }));
    expect(run(root)).toBe(1);
  });

  it('origin/main에 기록 파일이 없으면 기준은 null이다', () => {
    const root = makeRepo("export const a = 'border-radius:6px';", { [FILE]: { radius: 1 } }, null);
    expect(readBaseline(root)).toBeNull();
    expect(run(root)).toBe(0);
  });

  it('origin/main을 못 읽으면 넘기지 않고 실패한다', () => {
    const root = makeRepo("export const a = 'border-radius:6px';", { [FILE]: { radius: 1 } });
    expect(() => readBaseline(root)).toThrow(/fetch 실패: fatal:/);
    expect(run(root)).toBe(1);
  });

  it('--print는 지금 개수를 기록 모양으로 낸다', () => {
    const root = makeRepo("export const a = 'border-radius:6px;transition:opacity .2s';", {});
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        join(ROOT, 'scripts/verify-design-hardcode.ts'),
        '--root',
        root,
        '--print',
      ],
      { encoding: 'utf8' },
    );
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ [FILE]: { radius: 1, motion: 1 } });
  });
});

describe('레포 래칫 기록', () => {
  it('지금 코드와 맞는다', () => {
    const found = scanFiles(collectFiles(ROOT), (file) => readFileSync(join(ROOT, file), 'utf8'));
    expect(findRatchetProblems(found, readRatchet(ROOT))).toEqual([]);
  });

  it('기록 파일은 --print 출력 모양 그대로다(파일과 종류 정렬, 0 없음)', () => {
    const ratchet = readRatchet(ROOT) as Ratchet;
    const found = scanFiles(collectFiles(ROOT), (file) => readFileSync(join(ROOT, file), 'utf8'));
    expect(JSON.stringify(ratchet)).toBe(JSON.stringify(toRatchet(found)));
  });
});
