import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type AllowEntry,
  BRAND_VALUES,
  collectFiles,
  EXTERNAL_DOM_VALUES,
  findAllowlistProblems,
  findPendingProblems,
  readAllowlist,
  readPendingBaseline,
  run,
  scanFiles,
  scanSource,
  sumByReason,
} from '../../../scripts/verify-design-tokens.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const FILE = 'packages/viewer/src/a.ts';

function found(entries: [string, string, number][]) {
  const map = new Map<string, Map<string, number>>();
  for (const [file, value, count] of entries) {
    const counts = map.get(file) ?? new Map<string, number>();
    counts.set(value, count);
    map.set(file, counts);
  }
  return map;
}

function entry(value: string, count: number, reason: AllowEntry['reason'] = 'pending'): AllowEntry {
  return { file: FILE, value, count, reason };
}

describe('scanSource', () => {
  it('6, 8자리 hex와 rgb, rgba, hsl을 잡는다', () => {
    const src = `a { color: #12abEF; b: #12345678; c: rgb(1, 2, 3); d: rgba(0,0,0,.5); e: hsl(10 20% 30%); }`;
    expect(scanSource(src)).toEqual([
      '#12abEF',
      '#12345678',
      'rgb(1, 2, 3)',
      'rgba(0,0,0,.5)',
      'hsl(10 20% 30%)',
    ]);
  });

  it('href의 #abc 앵커는 잡지 않고 CSS 값 자리의 #fff는 잡는다', () => {
    expect(scanSource('<a href="#abc">')).toEqual([]);
    expect(scanSource('<a href=#abc>')).toEqual([]);
    expect(scanSource('a { color: #fff; }')).toEqual(['#fff']);
    expect(scanSource('a{color:#fff}')).toEqual(['#fff']);
    expect(scanSource("const c = '#fff';")).toEqual(['#fff']);
    expect(scanSource('background:#0009')).toEqual(['#0009']);
    expect(scanSource('<rect fill="#fff"/>')).toEqual(['#fff']);
  });

  it('괄호 안이 숫자로 시작하지 않는 rgb 호출은 색으로 보지 않는다', () => {
    expect(scanSource('const hex = rgb(h);')).toEqual([]);
  });

  it('var()나 calc()가 안긴 색 함수도 잡는다', () => {
    expect(
      scanSource(
        'a{color:rgba(0,0,0,var(--a))} b{color:rgb(0 0 0 / calc(1 - var(--a)))} c{color:hsl(calc(10*2),50%,50%)}',
      ),
    ).toEqual([
      'rgba(0,0,0,var(--a))',
      'rgb(0 0 0 / calc(1 - var(--a)))',
      'hsl(calc(10*2),50%,50%)',
    ]);
  });

  it('테두리 모양 키워드에 바로 붙은 hex도 잡는다', () => {
    expect(scanSource('border:1px solid#ff0000;outline:2px dashed#00ff00aa')).toEqual([
      '#ff0000',
      '#00ff00aa',
    ]);
  });

  it('테두리 키워드는 대소문자를 안 가리고 hidden과 길이 단위 뒤에 붙은 hex도 잡는다', () => {
    expect(
      scanSource('a{border:1px GROOVE#ff0000} b{border-top:hidden#00ff00} c{outline:1px#0000ff}'),
    ).toEqual(['#ff0000', '#00ff00', '#0000ff']);
  });

  it('키워드에 바로 붙은 3, 4자리 hex도 잡는다', () => {
    expect(scanSource('a{border:1px solid#fff} b{border:2px Dashed#f00a}')).toEqual([
      '#fff',
      '#f00a',
    ]);
  });

  it('키워드가 더 긴 단어의 끝이면 URL 프래그먼트로 보고 잡지 않는다', () => {
    expect(scanSource('href="/notsolid#abcdef" x-hidden#abcdef')).toEqual([]);
  });

  it('괄호가 세 겹 넘게 안긴 색 함수와 음수, min, clamp, env, from으로 여는 색 함수도 잡는다', () => {
    const fns = [
      'rgba(0,0,0,calc(1 - min(var(--a), var(--b))))',
      'rgb(-1, 0, 0)',
      'rgb(min(10, 20), 0, 0)',
      'hsl(clamp(0, var(--h), 360) 50% 50%)',
      'rgb(env(--x, 0) 0 0)',
      'rgb(from var(--base) r g b / 50%)',
    ];
    expect(scanSource(fns.map((f) => `a{color:${f}}`).join(' '))).toEqual(fns);
  });

  it('상대 색 문법 안의 색 함수는 바깥 값 하나로 센다', () => {
    expect(scanSource('a{color:rgb(from rgb(0 0 0) r g b)}')).toEqual([
      'rgb(from rgb(0 0 0) r g b)',
    ]);
  });

  it('닫는 괄호가 없는 색 함수는 잡지 않는다', () => {
    expect(scanSource('a{color:rgb(0, 0, 0')).toEqual([]);
  });

  it('hex 뒤에 글자가 이어지면 잡지 않는다', () => {
    expect(scanSource('#abcdefg #fffz')).toEqual([]);
  });

  it('숫자 엔티티와 URL 프래그먼트는 잡지 않고 CSS 값 자리의 색은 계속 잡는다', () => {
    expect(scanSource('<p>&#128640;</p>')).toEqual([]);
    expect(scanSource('a { background: url(a.html#abcdef); }')).toEqual([]);
    expect(scanSource('color:#000')).toEqual(['#000']);
    expect(scanSource('background:#0009')).toEqual(['#0009']);
    expect(scanSource('color:#123456')).toEqual(['#123456']);
  });

  it('색 함수는 대소문자를 안 가리고 hsla도 잡는다', () => {
    expect(scanSource('a: RGB(1,2,3); b: Rgba(0,0,0,.5); c: hsla(10, 20%, 30%, .4)')).toEqual([
      'RGB(1,2,3)',
      'Rgba(0,0,0,.5)',
      'hsla(10, 20%, 30%, .4)',
    ]);
  });

  it('oklch, lab, color()는 범위 밖이라 잡지 않는다', () => {
    expect(scanSource('a: oklch(70% 0.1 200); b: lab(50% 20 30); c: color(srgb 1 0 0)')).toEqual(
      [],
    );
  });

  it('검사를 끄는 주석이 붙어 있어도 그 줄의 색을 잡는다', () => {
    const src = [
      '// eslint-disable-next-line',
      "const a = 'color: #123456';",
      "const b = 'color: #234567'; // design-tokens-ignore",
      "/* allow */ const c = 'color: #345678';",
    ].join('\n');
    expect(scanSource(src)).toEqual(['#123456', '#234567', '#345678']);
  });
});

describe('findAllowlistProblems', () => {
  it('허용 목록에 없는 값은 실패다', () => {
    const problems = findAllowlistProblems(found([[FILE, '#123456', 1]]), []);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('허용 목록에 없는 색 #123456');
  });

  it('파일의 개수가 count보다 많으면 실패다', () => {
    const problems = findAllowlistProblems(found([[FILE, '#123456', 3]]), [entry('#123456', 2)]);
    expect(problems).toEqual([expect.stringContaining('3개로 허용 목록(2개)보다 많다')]);
  });

  it('코드에서 줄었거나 사라졌는데 목록을 안 고치면 실패다', () => {
    const fewer = findAllowlistProblems(found([[FILE, '#123456', 1]]), [entry('#123456', 2)]);
    expect(fewer).toEqual([expect.stringContaining('1로 고친다')]);
    const gone = findAllowlistProblems(found([]), [entry('#123456', 1)]);
    expect(gone).toEqual([expect.stringContaining('지운다')]);
  });

  it('와일드카드 항목은 실패다', () => {
    const problems = findAllowlistProblems(found([[FILE, '#123456', 1]]), [
      entry('#123456', 1),
      { file: 'packages/viewer/src/*.ts', value: '#654321', count: 1, reason: 'pending' },
      { file: FILE, value: '#*', count: 1, reason: 'pending' },
    ]);
    expect(problems.filter((p) => p.includes('와일드카드'))).toHaveLength(2);
  });

  it('brand, external-dom, pending 밖의 reason은 실패다', () => {
    const problems = findAllowlistProblems(found([[FILE, '#123456', 1]]), [
      { ...entry('#123456', 1), reason: 'legacy' as AllowEntry['reason'] },
    ]);
    expect(problems).toEqual([expect.stringContaining('reason은 brand, external-dom, pending')]);
  });

  it('맞으면 문제가 없다', () => {
    expect(findAllowlistProblems(found([[FILE, '#123456', 2]]), [entry('#123456', 2)])).toEqual([]);
  });

  it('hex는 대소문자를 안 가리고 맞춘다', () => {
    const counts = scanFiles([FILE], () => 'a { color: #0078d4; b: #0078D4; }');
    expect(counts.get(FILE)?.get('#0078d4')).toBe(2);
    expect(findAllowlistProblems(counts, [entry('#0078D4', 2)])).toEqual([]);
  });

  it('brand와 external-dom은 상수에 적힌 파일에서만 받는다', () => {
    const brand = findAllowlistProblems(found([[FILE, '#0078d4', 1]]), [
      entry('#0078d4', 1, 'brand'),
    ]);
    expect(brand).toEqual([expect.stringContaining('brand는 ')]);
    expect(brand[0]).toContain('BRAND_VALUES에 파일과 값을 더한다');
    const dom = findAllowlistProblems(found([[FILE, '#0078d4', 1]]), [
      entry('#0078d4', 1, 'external-dom'),
    ]);
    expect(dom).toEqual([expect.stringContaining('external-dom는 ')]);
    expect(dom[0]).toContain('EXTERNAL_DOM_VALUES에 파일과 값을 더한다');
  });

  const brandFile = Object.keys(BRAND_VALUES)[0]!;
  const domFile = Object.keys(EXTERNAL_DOM_VALUES)[0]!;

  const fixedCases = [
    { reason: 'brand', constName: 'BRAND_VALUES', file: brandFile, value: '#0078d4', max: 1 },
    {
      reason: 'external-dom',
      constName: 'EXTERNAL_DOM_VALUES',
      file: domFile,
      value: '#9ca3af',
      max: 2,
    },
  ] as const;

  it.each(fixedCases)(
    '$reason 파일이어도 $constName에 없는 값을 $reason로 달면 실패다',
    ({ reason, constName, file }) => {
      const problems = findAllowlistProblems(found([[file, '#123456', 1]]), [
        { file, value: '#123456', count: 1, reason },
      ]);
      expect(problems).toEqual([expect.stringContaining(`${constName}에 없는 값이라 ${reason}로`)]);
    },
  );

  it.each(fixedCases)(
    '$reason의 count가 $constName에 적힌 최대 개수보다 많으면 실패다',
    ({ reason, constName, file, value, max }) => {
      const problems = findAllowlistProblems(found([[file, value, max + 1]]), [
        { file, value, count: max + 1, reason },
      ]);
      expect(problems).toEqual([expect.stringContaining(`${constName}의 최대 ${max}개보다 많다`)]);
    },
  );

  it.each(fixedCases)(
    '$reason 파일 이름이 __proto__나 constructor여도 받는 파일로 보지 않는다',
    ({ reason }) => {
      for (const file of ['__proto__', 'constructor']) {
        const problems = findAllowlistProblems(found([[file, '#0078d4', 1]]), [
          { file, value: '#0078d4', count: 1, reason },
        ]);
        expect(problems).toEqual([expect.stringContaining(`${reason}는 `)]);
      }
    },
  );

  it.each(fixedCases)(
    '$reason 값이 constructor나 __proto__여도 $constName에 있는 값으로 보지 않는다',
    ({ reason, constName, file }) => {
      for (const value of ['constructor', '__proto__']) {
        const problems = findAllowlistProblems(found([[file, value, 1]]), [
          { file, value, count: 1, reason },
        ]);
        expect(problems).toEqual([
          expect.stringContaining(`${constName}에 없는 값이라 ${reason}로`),
        ]);
      }
    },
  );

  it('상수에 적힌 파일과 값은 대소문자와 상관없이 통과한다', () => {
    const problems = findAllowlistProblems(
      found([
        [brandFile, '#0078d4', 1],
        [domFile, '#111827', 1],
      ]),
      [
        { file: brandFile, value: '#0078D4', count: 1, reason: 'brand' },
        { file: domFile, value: '#111827', count: 1, reason: 'external-dom' },
      ],
    );
    expect(problems).toEqual([]);
  });

  it('같은 파일과 값의 항목이 두 번 있으면 실패다. 대소문자만 달라도 같은 항목이다', () => {
    const problems = findAllowlistProblems(found([[FILE, '#abcdef', 2]]), [
      entry('#abcdef', 1),
      entry('#ABCDEF', 1),
    ]);
    expect(problems.filter((p) => p.includes('두 번 있다'))).toHaveLength(1);
  });

  it('count가 1 이상의 정수가 아니면 실패다', () => {
    for (const count of [0, -1, 1.5]) {
      const problems = findAllowlistProblems(found([[FILE, '#123456', 1]]), [
        entry('#123456', count),
      ]);
      expect(problems.filter((p) => p.includes('count는 1 이상의 정수'))).toHaveLength(1);
    }
  });

  it('목록이 배열이 아니거나 칸의 타입이 틀리면 예외 대신 문제로 돌려준다', () => {
    expect(findAllowlistProblems(found([]), { file: FILE })).toEqual(['허용 목록은 배열이다']);
    const problems = findAllowlistProblems(found([]), [
      { file: 1, value: '#123456', count: 1, reason: 'brand' },
      null,
    ]);
    expect(problems).toEqual([
      expect.stringContaining('0번 항목: file, value, reason은 문자열'),
      expect.stringContaining('1번 항목: file, value, reason은 문자열'),
    ]);
  });
});

describe('findPendingProblems', () => {
  it('pending 합계가 기준 이하면 문제가 없다', () => {
    expect(findPendingProblems([entry('#123456', 2)], 2)).toEqual([]);
  });

  it('pending 합계가 기준보다 많으면 실패다', () => {
    expect(findPendingProblems([entry('#123456', 3)], 2)).toEqual([
      expect.stringContaining('기준(2개)보다 많다'),
    ]);
  });

  it('메시지에 비교한 기준 ref를 적는다', () => {
    expect(findPendingProblems([entry('#123456', 3)], 2, 'origin/feat/pr-1')).toEqual([
      expect.stringContaining('origin/feat/pr-1 기준(2개)보다 많다'),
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

  // baseline이 있으면 그 목록을 origin/main에 올린 git 레포로 만든다
  function makeRepo(source: string, allowlist: AllowEntry[], baseline?: AllowEntry[]): string {
    dir = mkdtempSync(join(tmpdir(), 'design-tokens-'));
    mkdirSync(join(dir, 'packages/viewer/src'), { recursive: true });
    mkdirSync(join(dir, 'packages/design-system/src'), { recursive: true });
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    writeFileSync(join(dir, FILE), source);
    writeFileSync(join(dir, 'packages/design-system/src/tokens.ts'), "export const C = '#abcdef';");
    const listPath = join(dir, 'scripts/design-tokens-allowlist.json');
    if (baseline) {
      git(dir, ['init', '-q']);
      writeFileSync(listPath, JSON.stringify(baseline));
      git(dir, ['add', '.']);
      git(dir, ['commit', '-q', '-m', 'base']);
      git(dir, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    }
    writeFileSync(listPath, JSON.stringify(allowlist));
    return dir;
  }

  it('목록 밖 색을 더하면 종료 코드 1로 끝난다', () => {
    const root = makeRepo("export const a = 'color: #123456';", [], []);
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', join(ROOT, 'scripts/verify-design-tokens.ts'), '--root', root],
      { encoding: 'utf8' },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('#123456');
  });

  it('design-system 안의 색은 검사하지 않는다', () => {
    const root = makeRepo(
      "export const a = 'color: #123456';",
      [entry('#123456', 1)],
      [entry('#123456', 1)],
    );
    expect(collectFiles(root)).toEqual([FILE]);
    expect(run(root)).toBe(0);
  });

  it('레포 밖을 가리키는 심링크 디렉토리의 파일은 범위에 넣지 않는다', () => {
    const root = makeRepo("export const a = 'color: #123456';", [entry('#123456', 1)], []);
    const outside = mkdtempSync(join(tmpdir(), 'design-tokens-outside-'));
    try {
      writeFileSync(join(outside, 'b.ts'), "export const b = 'color: #654321';");
      symlinkSync(outside, join(root, 'packages/viewer/src/linked'), 'dir');
      symlinkSync(join(outside, 'b.ts'), join(root, 'packages/viewer/src/c.ts'));
      expect(collectFiles(root)).toEqual([FILE]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('pending 합계가 origin/main보다 늘면 실패한다', () => {
    const root = makeRepo(
      "export const a = 'color: #123456; b: #234567';",
      [entry('#123456', 1), entry('#234567', 1)],
      [entry('#123456', 1)],
    );
    expect(readPendingBaseline(root)).toBe(1);
    expect(run(root)).toBe(1);
  });

  it('origin/main에 목록 파일이 없으면 기준은 0이다', () => {
    const root = makeRepo("export const a = 'color: #123456';", [entry('#123456', 1, 'brand')], []);
    git(root, ['rm', '-q', '--cached', 'scripts/design-tokens-allowlist.json']);
    git(root, ['commit', '-q', '-m', 'drop']);
    git(root, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    expect(readPendingBaseline(root)).toBe(0);
  });

  it('origin/main을 못 읽으면 0으로 넘기지 않고 실패한다', () => {
    const root = makeRepo("export const a = 'color: #123456';", [entry('#123456', 1)]);
    expect(() => readPendingBaseline(root)).toThrow('origin/main');
    // 원격 이름이나 저장소 문제를 오프라인과 가를 수 있게 git 메시지를 같이 싣는다
    expect(() => readPendingBaseline(root)).toThrow(/fetch 실패: fatal:/);
    expect(run(root)).toBe(1);
  });
});

describe('readPendingBaseline의 fetch 폴백', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function tempDir(prefix: string): string {
    const d = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(d);
    return d;
  }

  // main에는 pending 1개와 brand 2개가 든 목록을 두고 PR 브랜치는 커밋을 하나 더 둔다
  function makeRemote(): string {
    const remote = tempDir('design-tokens-remote-');
    git(remote, ['init', '-q', '-b', 'main']);
    mkdirSync(join(remote, 'scripts'), { recursive: true });
    writeFileSync(
      join(remote, 'scripts/design-tokens-allowlist.json'),
      JSON.stringify([entry('#123456', 1), entry('#0078d4', 2, 'brand')]),
    );
    git(remote, ['add', '.']);
    git(remote, ['commit', '-q', '-m', 'base']);
    git(remote, ['checkout', '-q', '-b', 'pr']);
    writeFileSync(join(remote, 'pr.txt'), 'pr');
    git(remote, ['add', '.']);
    git(remote, ['commit', '-q', '-m', 'pr']);
    return remote;
  }

  function isShallow(root: string): boolean {
    return git(root, ['rev-parse', '--is-shallow-repository']).trim() === 'true';
  }

  function hasOriginMain(root: string): boolean {
    const result = spawnSync('git', ['rev-parse', '--verify', '--quiet', 'origin/main^{commit}'], {
      cwd: root,
    });
    return result.status === 0;
  }

  it('PR 브랜치만 얕게 받은 체크아웃에서 origin/main을 받아 와 pending만 센다', () => {
    const remote = makeRemote();
    const work = tempDir('design-tokens-shallow-');
    git(work, ['init', '-q']);
    git(work, ['remote', 'add', 'origin', `file://${remote}`]);
    git(work, ['fetch', '-q', '--depth=1', 'origin', 'pr']);
    git(work, ['checkout', '-q', 'FETCH_HEAD']);
    expect(hasOriginMain(work)).toBe(false);

    expect(readPendingBaseline(work)).toBe(1);
    expect(hasOriginMain(work)).toBe(true);
  });

  it('얕지 않은 클론은 폴백 fetch 뒤에도 얕아지지 않는다', () => {
    const remote = makeRemote();
    const work = join(tempDir('design-tokens-full-'), 'clone');
    git(tmpdir(), ['clone', '-q', '--single-branch', '--branch', 'pr', `file://${remote}`, work]);
    expect(hasOriginMain(work)).toBe(false);
    expect(isShallow(work)).toBe(false);

    expect(readPendingBaseline(work)).toBe(1);
    expect(isShallow(work)).toBe(false);
  });
});

describe('레포 허용 목록', () => {
  const entries = readAllowlist(ROOT);

  it('지금 코드와 맞는다', () => {
    const found = scanFiles(collectFiles(ROOT), (file) => readFileSync(join(ROOT, file), 'utf8'));
    expect(findAllowlistProblems(found, entries)).toEqual([]);
  });

  // 지금 목록 상태를 확인하는 값이다. 늘어나는 걸 막는 건 BRAND_VALUES와 EXTERNAL_DOM_VALUES다
  it('지금 목록의 brand 합계는 28개, external-dom 합계는 5개다', () => {
    const sums = sumByReason(entries);
    expect(sums.brand).toBe(28);
    expect(sums['external-dom']).toBe(5);
  });

  it('상수의 최대 개수 합계가 지금 목록 합계와 같다. 상수에 여유분을 두지 않는다', () => {
    const total = (values: Record<string, Record<string, number>>) =>
      Object.values(values)
        .flatMap((byValue) => Object.values(byValue))
        .reduce((a, b) => a + b, 0);
    expect(total(BRAND_VALUES)).toBe(28);
    expect(total(EXTERNAL_DOM_VALUES)).toBe(5);
  });
});
