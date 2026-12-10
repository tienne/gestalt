import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  baselineRef,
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

describe('scanSource 보간과 끄기 주석', () => {
  it('보간 바로 뒤에 단위를 붙인 값을 센다. 보간만 있는 값은 세지 않는다', () => {
    const src =
      'a{font-size:${size}px} b{border-radius: ${r}px} c{transition:opacity ${ms}ms ease} ' +
      'd{font-size:${size}} e{box-shadow:${shadow}} f{width:${w}px}';
    expect(scanSource(src)).toEqual(counts({ 'font-size': 1, radius: 1, motion: 1 }));
  });

  it('끄기 주석이 있어도 그대로 센다', () => {
    const src = [
      '// verify-design-hardcode-disable-next-line',
      'a{font-size: 13px}',
      '/* eslint-disable */ b{border-radius:4px}',
    ].join('\n');
    expect(scanSource(src)).toEqual(counts({ 'font-size': 1, radius: 1 }));
  });

  it('값을 여러 줄로 나눠 적어도 센다. ;가 없는 마지막 줄도 센다', () => {
    const src =
      'a{transition:\n  opacity\n  200ms;}\n' +
      'b{box-shadow: var(--a),\n  0 2px 4px #000;}\n' +
      'c{transition: opacity 200ms\n}';
    expect(scanSource(src)).toEqual(counts({ motion: 2, shadow: 1 }));
  });

  it('보간 안에 단위까지 적은 리터럴과 대문자 단위를 센다', () => {
    const src =
      "a{font-size: ${big ? '15px' : '13px'}} b{FONT-SIZE: 13PX} " +
      "c{transition: opacity ${fast ? '120ms' : '200ms'}} d{border-radius: ${r}PX}";
    expect(scanSource(src)).toEqual(counts({ 'font-size': 2, motion: 1, radius: 1 }));
  });

  it('여러 줄에 걸친 보간 뒤 단위를 센다', () => {
    expect(scanSource('a{font-size:${\n  big ? a : b\n}px}')).toEqual(counts({ 'font-size': 1 }));
  });

  it('보간 안 중괄호가 한 단계 있어도 보간 뒤 단위를 센다', () => {
    expect(scanSource('a{font-size:${fn({a:1})}px}')).toEqual(counts({ 'font-size': 1 }));
  });

  it('보간 안 중괄호가 한 단계 있어도 그 안의 단위 리터럴을 센다', () => {
    const src = "a{border-radius:${f({x:1}) ? '8px' : '4px'}}";
    expect(scanSource(src)).toEqual(counts({ radius: 1 }));
  });

  it('알려진 한계: 보간 안 두 단계 중괄호와 문자열 속 }는 보간 뒤 단위를 놓친다', () => {
    expect(scanSource('a{font-size:${f({a:{b:1}})}px}')).toEqual(counts({}));
    expect(scanSource("a{font-size:${x ? '}' : ''}px}")).toEqual(counts({}));
  });

  it('알려진 한계: 인용 키, camelCase 속성은 세지 않는다', () => {
    const src =
      "const s = { 'font-size': '13px', fontSize: '13px' }; el.style.setProperty('border-radius', '4px');";
    expect(scanSource(src)).toEqual(counts({}));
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
    expect(problems[0]).toContain(`${FILE}: radius 개수가 3개로 기록(2개)보다 많다`);
    expect(problems[1]).toContain('src/b.ts: motion 개수가 1개로 기록(0개)보다 많다');
  });

  it('줄었는데 기록을 안 내리면 실패다', () => {
    const found = new Map([[FILE, counts({ radius: 1 })]]);
    const problems = findRatchetProblems(found, { [FILE]: { radius: 2, shadow: 1 } });
    expect(problems).toEqual([
      expect.stringContaining(
        'radius 개수가 1개로 줄었다. scripts/design-hardcode-ratchet.json의 기록(2)을 1로 내린다',
      ),
      expect.stringContaining(
        'shadow 개수가 0개로 줄었다. scripts/design-hardcode-ratchet.json의 기록(1)을 지운다',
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

  it('기준에 기록이 없으면(검사를 들여오는 PR) 비교하지 않는다', () => {
    expect(findBaselineProblems(ratchet, null)).toEqual([]);
  });

  it('파일별, 종류별로 기준보다 많으면 실패다. 다른 종류가 줄어도 메우지 못한다', () => {
    const problems = findBaselineProblems(ratchet, { [FILE]: { radius: 1, motion: 5 } });
    expect(problems).toEqual([
      expect.stringContaining(`${FILE}: radius 기록이 2개로 origin/main 기준(1개)보다 많다`),
    ]);
  });

  it('다른 파일에서 줄인 몫으로 늘어난 파일을 메우지 못한다. 기준에 없던 파일은 기준이 0이다', () => {
    const moved: Ratchet = { [FILE]: { radius: 1 }, 'src/new.ts': { radius: 1 } };
    const problems = findBaselineProblems(moved, { [FILE]: { radius: 2 } }, 'origin/pr-1');
    expect(problems).toEqual([
      expect.stringContaining('src/new.ts: radius 기록이 1개로 origin/pr-1 기준(0개)보다 많다'),
    ]);
  });
});

describe('findBaselineProblems 파일 이동', () => {
  it('파일을 옮기거나 이름을 바꾸면 새 경로는 옛 경로의 기준을 이어받지 못한다', () => {
    const problems = findBaselineProblems(
      { 'src/moved.ts': { radius: 1 } },
      { [FILE]: { radius: 1 } },
    );
    expect(problems).toEqual([
      expect.stringContaining('src/moved.ts: radius 기록이 1개로 origin/main 기준(0개)보다 많다'),
    ]);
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
  let remotes: string[] = [];
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    for (const remote of remotes) rmSync(remote, { recursive: true, force: true });
    remotes = [];
  });

  // 원격 역할 레포의 branch에 기록을 올리고 root에는 remote만 건다. refs/remotes는 만들지 않는다
  function addRemote(root: string, branch: string, baseline: Ratchet): void {
    const remote = mkdtempSync(join(tmpdir(), 'design-hardcode-remote-'));
    remotes.push(remote);
    git(remote, ['init', '-q', '-b', branch]);
    mkdirSync(join(remote, 'scripts'));
    writeFileSync(join(remote, 'scripts/design-hardcode-ratchet.json'), JSON.stringify(baseline));
    git(remote, ['add', '.']);
    git(remote, ['commit', '-q', '-m', 'base']);
    git(root, ['init', '-q']);
    git(root, ['remote', 'add', 'origin', remote]);
  }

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
    expect(result.stderr).toContain('radius 개수가 1개로 기록(0개)보다 많다');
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

  it('레포 밖을 가리키는 심링크는 세지 않고 레포 안을 가리키는 심링크는 센다', () => {
    const root = makeRepo("export const a = 'border-radius:6px';", {}, {});
    const outside = mkdtempSync(join(tmpdir(), 'design-hardcode-outside-'));
    try {
      writeFileSync(join(outside, 'x.ts'), "export const x = 'border-radius:6px';");
      symlinkSync(join(outside, 'x.ts'), join(root, 'packages/viewer/src/out-file.ts'));
      symlinkSync(outside, join(root, 'packages/viewer/src/out-dir'));
      symlinkSync(join(root, FILE), join(root, 'packages/viewer/src/in-file.ts'));
      expect(collectFiles(root)).toEqual([FILE, 'packages/viewer/src/in-file.ts']);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('기록을 함께 올려도 origin/main 기록보다 많으면 실패한다', () => {
    const root = makeRepo(
      "export const a = 'border-radius:6px;border-radius:4px';",
      { [FILE]: { radius: 2 } },
      { [FILE]: { radius: 1 } },
    );
    expect(readBaseline(root)).toEqual({ [FILE]: { radius: 1 } });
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

  it('슬래시가 든 base 브랜치(feat/pr-1)의 기록과 비교한다', () => {
    const root = makeRepo(
      "export const a = 'border-radius:6px;border-radius:4px';",
      { [FILE]: { radius: 2 } },
      { [FILE]: { radius: 2 } },
    );
    addRemote(root, 'feat/pr-1', { [FILE]: { radius: 1 } });
    git(root, ['fetch', '-q', 'origin', 'feat/pr-1:refs/remotes/origin/feat/pr-1']);
    expect(run(root)).toBe(0);
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', join(ROOT, 'scripts/verify-design-hardcode.ts'), '--root', root],
      { encoding: 'utf8', env: { ...process.env, GITHUB_BASE_REF: 'feat/pr-1' } },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('radius 기록이 2개로 origin/feat/pr-1 기준(1개)보다 많다');
  });

  it('슬래시가 든 기준 ref가 없으면 그 브랜치만 받아 와서 읽는다', () => {
    const root = makeRepo("export const a = 'border-radius:6px';", { [FILE]: { radius: 1 } });
    addRemote(root, 'feat/pr-1', { [FILE]: { radius: 1 } });
    expect(readBaseline(root, 'origin/feat/pr-1')).toEqual({ [FILE]: { radius: 1 } });
    expect(git(root, ['rev-parse', '--verify', 'refs/remotes/origin/feat/pr-1']).trim()).toMatch(
      /^[0-9a-f]{40}$/,
    );
  });

  it('기준 ref를 받아 올 때 레포 설정의 fsmonitor와 훅을 돌리지 않는다', () => {
    const root = makeRepo("export const a = 'border-radius:6px';", { [FILE]: { radius: 1 } });
    addRemote(root, 'main', { [FILE]: { radius: 1 } });
    const marker = join(root, 'marker');
    const script = `#!/bin/sh\necho ran >> '${marker}'\n`;
    const fsmonitor = join(root, 'fsmonitor.sh');
    const hooks = join(root, 'hooks');
    mkdirSync(hooks);
    for (const file of [fsmonitor, join(hooks, 'reference-transaction')]) {
      writeFileSync(file, script);
      chmodSync(file, 0o755);
    }
    git(root, ['config', 'core.fsmonitor', fsmonitor]);
    git(root, ['config', 'core.hooksPath', hooks]);
    rmSync(marker, { force: true });
    expect(readBaseline(root)).toEqual({ [FILE]: { radius: 1 } });
    expect(existsSync(marker)).toBe(false);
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
