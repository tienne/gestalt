import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GATE_TARGETS,
  POSTBUILD_VERIFY,
  findGateTargetProblems,
  findPackageTestProblems,
  findPostbuildVerifyProblems,
  nxCommandOf,
  parseGateTargets,
  parsePostbuildRuns,
  readWorkspacePackages,
} from '../../../scripts/verify-gate-targets.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

type NxInput = string | Record<string, unknown>;

interface TargetDefault {
  cache?: boolean;
  dependsOn?: string[];
  parallelism?: boolean;
  inputs?: NxInput[];
}

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};
const nx = JSON.parse(readFileSync(join(ROOT, 'nx.json'), 'utf8')) as {
  cacheDirectory?: string;
  neverConnectToCloud?: boolean;
  namedInputs: Record<string, NxInput[]>;
  targetDefaults: Record<string, TargetDefault>;
};

const CACHED = ['typecheck', 'verify:skill-confusion', 'lint', 'format:check', 'build'];
const UNCACHED = ['test', 'test:plugin-install'];
const GATE = pkg.scripts.gate ?? '';

/** 타깃 입력에 적힌 namedInputs 이름을 글롭으로 풀어 돌려준다 */
function inputGlobs(target: string): string[] {
  const inputs = nx.targetDefaults[target]?.inputs ?? [];
  return inputs.flatMap((input) => {
    if (typeof input !== 'string') return [];
    const named = nx.namedInputs[input];
    if (named === undefined) return [input];
    return named.filter((entry): entry is string => typeof entry === 'string');
  });
}

describe('pnpm gate의 Nx 타깃', () => {
  it('검사 일곱 개를 전부 부른다', () => {
    expect([...parseGateTargets(GATE)].sort()).toEqual([...CACHED, ...UNCACHED].sort());
    expect([...GATE_TARGETS].sort()).toEqual([...CACHED, ...UNCACHED].sort());
  });

  it('타깃마다 package.json 스크립트가 있다', () => {
    expect(findGateTargetProblems(pkg.scripts)).toEqual([]);
  });

  // 이 파일은 test 타깃 안에서 돈다. test 스크립트 이름이 바뀌면 Nx가 test 타깃을
  // 건너뛰어 이 파일도 같이 빠지므로 스크립트 유무는 Nx 밖에서 먼저 확인한다
  it('gate는 Nx를 부르기 전에 타깃 검사부터 돈다', () => {
    const steps = GATE.split('&&').map((step) => step.trim());
    expect(steps[0]).toBe('tsx scripts/verify-gate-targets.ts');
    expect(steps).toHaveLength(2);
  });

  // `|| true`나 `; echo done`, `| cat`이 붙으면 검사가 실패해도 gate가 0으로 끝난다.
  // Nx 옵션을 뒤에 더하면 끝 옵션을 보는 단언도 같이 고친다
  it('gate는 실패한 종료 코드를 덮어쓰는 연산자 없이 Nx 옵션으로 끝난다', () => {
    expect(GATE).not.toMatch(/[|;]/);
    expect(nxCommandOf(GATE).endsWith('--output-style=static')).toBe(true);
  });

  it('gate는 .env 로딩과 색상 주입을 막고 첫 실패에서 멈춘다', () => {
    const nxCommand = nxCommandOf(GATE);
    const envPrefix = nxCommand.slice(0, nxCommand.indexOf('nx run-many')).trim().split(/\s+/);
    expect(nxCommand).toContain('nx run-many ');
    expect(envPrefix).toEqual(
      expect.arrayContaining(['NX_LOAD_DOT_ENV_FILES=false', 'FORCE_COLOR=0']),
    );
    expect(nxCommand).toContain('--nxBail');
  });

  // 빠지면 패키지 테스트가 Nx test 타깃마다 따로 차례로 돌아 gate가 1분쯤 늘어난다
  it('gate는 테스트를 루트 vitest 한 번으로 모아 돈다', () => {
    const nxCommand = nxCommandOf(GATE);
    const envPrefix = nxCommand.slice(0, nxCommand.indexOf('nx run-many')).trim().split(/\s+/);
    expect(envPrefix).toContain('GESTALT_TESTS_AT_ROOT=1');
  });

  it('캐시는 체크아웃 안에 두고 원격에는 안 붙는다', () => {
    expect(nx.cacheDirectory).toBe('.nx/cache');
    expect(nx.neverConnectToCloud).toBe(true);
  });

  it('nx.json이 타깃마다 캐시 여부를 적어 둔다', () => {
    for (const target of CACHED) {
      expect(nx.targetDefaults[target]?.cache, target).toBe(true);
    }
    for (const target of UNCACHED) {
      expect(nx.targetDefaults[target]?.cache, target).toBe(false);
    }
  });

  it('dist를 띄우는 테스트 타깃은 build 뒤에 혼자 돈다', () => {
    for (const target of UNCACHED) {
      expect(nx.targetDefaults[target]?.dependsOn, target).toContain('build');
      expect(nx.targetDefaults[target]?.parallelism, target).toBe(false);
    }
  });

  // postbuild가 복사하는 경로가 build 입력에서 빠지면 그 파일을 고쳐도 캐시가 통과시킨다
  it('postbuild가 dist로 복사하는 경로는 build 입력에 들어 있다', () => {
    const copied = (pkg.scripts.postbuild ?? '')
      .split('&&')
      .map((step) => step.trim().split(/\s+/))
      .filter((args) => args[0] === 'cp')
      .flatMap((args) => args.slice(1, -1).filter((arg) => !arg.startsWith('-')));
    const globs = inputGlobs('build');
    const missing = copied.filter((path) => {
      const top = path.split('/')[0]!;
      return ![path, `${path}/**/*`, `${top}/**/*`].some((glob) =>
        globs.includes(`{workspaceRoot}/${glob}`),
      );
    });

    expect(copied).toEqual(expect.arrayContaining(['schemas', 'package.json']));
    expect(missing).toEqual([]);
  });
});

describe('gate 타깃 검사 스크립트', () => {
  const scripts = Object.fromEntries(GATE_TARGETS.map((target) => [target, 'true']));
  const gate = `nx run-many -t ${GATE_TARGETS.join(' ')} --nxBail`;

  it('스크립트가 다 있으면 문제를 안 낸다', () => {
    expect(findGateTargetProblems({ ...scripts, gate })).toEqual([]);
  });

  it('타깃의 스크립트 이름이 바뀌면 그 타깃을 짚는다', () => {
    const renamed = Object.fromEntries(
      Object.entries(scripts).map(([name, body]) => [name === 'test' ? 'test:unit' : name, body]),
    );
    const problems = findGateTargetProblems({ ...renamed, gate });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('package.json에 스크립트가 없는 타깃: test.');
  });

  it('-t 목록에서 타깃이 빠지면 그 타깃을 짚는다', () => {
    const shortGate = gate.replace(' lint', '');
    expect(findGateTargetProblems({ ...scripts, gate: shortGate })).toEqual([
      'gate 스크립트의 -t 목록에서 빠진 타깃: lint',
    ]);
  });

  it('앞 단계가 붙어도 마지막 명령의 타깃만 읽는다', () => {
    expect(parseGateTargets(`tsx scripts/verify-gate-targets.ts && ${gate}`)).toEqual(GATE_TARGETS);
  });
});

describe('postbuild 검사 목록', () => {
  it('postbuild가 목록의 검사를 전부 부르고 스크립트도 다 있다', () => {
    expect(findPostbuildVerifyProblems(pkg.scripts)).toEqual([]);
    expect(parsePostbuildRuns(pkg.scripts.postbuild ?? '')).toEqual(
      expect.arrayContaining(['verify:silent-catch', 'verify:lint-hygiene', 'verify:changelog']),
    );
  });

  // 검사가 읽는 파일이 build 입력에 없으면 그 파일만 고쳤을 때 캐시가 postbuild를 건너뛴다
  it('postbuild 검사가 읽는 eslint 규칙과 changelog.d는 build 입력에 들어 있다', () => {
    expect(inputGlobs('build')).toEqual(
      expect.arrayContaining([
        '{workspaceRoot}/eslint.config.js',
        '{workspaceRoot}/eslint-rules/**/*',
        '{workspaceRoot}/changelog.d/**/*',
      ]),
    );
  });

  const scripts = Object.fromEntries(POSTBUILD_VERIFY.map((name) => [name, 'true']));
  const postbuild = ['cp -r a b', ...POSTBUILD_VERIFY.map((name) => `pnpm run ${name}`)].join(
    ' && ',
  );

  it('postbuild에서 검사가 빠지면 짚는다', () => {
    const short = postbuild.replace(' && pnpm run verify:silent-catch', '');
    expect(findPostbuildVerifyProblems({ ...scripts, postbuild: short })).toEqual([
      'postbuild에서 빠진 검사: verify:silent-catch. gate와 CI에서 이 검사가 안 돈다',
    ]);
  });

  it('목록에 없는 verify 스크립트를 postbuild에 더하면 목록에도 더하게 한다', () => {
    const problems = findPostbuildVerifyProblems({
      ...scripts,
      'verify:new': 'true',
      postbuild: `${postbuild} && pnpm run verify:new`,
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('POSTBUILD_VERIFY에 없는 검사가 postbuild에 있다: verify:new');
  });

  it('검사 스크립트가 없으면 짚는다', () => {
    const { 'verify:changelog': _removed, ...rest } = scripts;
    expect(findPostbuildVerifyProblems({ ...rest, postbuild })).toEqual([
      'package.json에 스크립트가 없는 검사: verify:changelog',
    ]);
  });
});

describe('워크스페이스 패키지 test 스크립트 검사', () => {
  it('packages 아래 패키지는 전부 test 스크립트가 있다', () => {
    const packages = readWorkspacePackages(ROOT);
    expect(packages.map((p) => p.dir)).toEqual(
      expect.arrayContaining(['packages/core', 'packages/engine']),
    );
    expect(findPackageTestProblems(packages)).toEqual([]);
  });

  it('test 스크립트가 빠진 패키지를 짚는다', () => {
    const problems = findPackageTestProblems([
      { dir: 'packages/core', scripts: { test: 'vitest run' } },
      { dir: 'packages/engine', scripts: { 'test:unit': 'vitest run' } },
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('packages/engine/package.json에 test 스크립트가 없다');
  });
});
