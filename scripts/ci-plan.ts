/**
 * PR CI가 무엇을 돌지 정한다 (.github/workflows/ci.yml의 plan 잡).
 *
 * 바뀐 파일을 보고 전체(full)와 일부(affected) 중 하나를 고른다. 판단이 애매한 파일이 하나라도 있으면 전체다.
 * 일부를 돌 때는 아래 방식으로 고른 테스트를 모두 모은다.
 * - `nx show projects --affected`가 고른 패키지와 그 의존 패키지의 tests 디렉토리 전체
 * - 바뀐 코드에서 import 그래프를 따라 vitest가 고른 테스트
 * - 바뀐 파일의 경로나 이름을 본문에 적은 테스트 (md나 경로 문자열로 읽는 테스트는 import 그래프에 안 걸린다)
 * - 소스가 바뀌면 dist/bin을 띄우는 테스트, plugin md가 바뀌면 스킬과 에이전트 테스트
 * - 레포 전체 파일을 훑는 테스트 (사내 이름 금지 검사 등). 늘 돈다
 *
 * native 잡의 macOS 칸은 full과 따로 정한다. 네이티브 모듈이 깨질 수 있는 파일이 바뀔 때만 돈다.
 *
 * 하위 명령
 *   plan --base <ref> --head <ref>   계획을 JSON으로 stdout에 쓰고 GITHUB_OUTPUT이 있으면 거기에도 쓴다
 *   plan --files a,b                 git 대신 파일 목록으로 계획만 미리 본다 (로컬 확인용)
 *   run <lint|format|tests> [--shard i/n]   CI_PLAN 환경변수의 계획대로 검사를 돈다 (affected일 때만 부른다)
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { formatTargets, lintTargets, parseNulList, PLUGIN_DOC_TEST_DIRS } from './changed-files.js';
import { isDirectRun } from './lib/cli-entry.js';

/** 이 패키지가 affected면 거의 모든 패키지가 따라 잡혀서 전체를 돈다 */
export const FULL_WHEN_AFFECTED = ['@gestalt/core', '@gestalt/engine'];

/** 고른 테스트 파일이 이보다 많으면 러너 두 대로 나눈다 */
export const SHARD_THRESHOLD = 200;

const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;
const PACKAGE_DIR = /^packages\/([^/]+)\//;
/** changelog.d 바로 아래 md (조각과 README.md). 하위 디렉토리는 조각이 아니라 전체로 둔다 */
const CHANGELOG_FRAGMENT = /^changelog\.d\/[^/]+\.md$/;

/** 테스트 전체 설정에 걸리는 파일이라 import 그래프로는 영향을 못 고른다 */
const TEST_SETUP_FILES = new Set(['tests/env-setup.ts']);

/** dist/bin을 띄우는 테스트가 import하는 도우미. 소스가 바뀌면 이걸 import하는 테스트를 함께 고른다 */
const CLI_HELPERS = ['tests/helpers/cli.ts'];
/** 본문에 이 문자열이 있으면 빌드된 CLI를 띄우는 테스트로 본다 */
const CLI_MARKERS = ['bin/gestalt', 'gestalt-hook'];
/** 본문에 이 문자열이 있으면 레포의 파일 전체를 훑는 테스트로 보고 늘 돈다 */
const REPO_SCAN_MARKERS = ["'ls-files'"];

/**
 * 아키텍처나 Node 버전마다 바이너리가 갈리는 패키지와 그 바이너리를 불러오는 패키지(@huggingface/transformers).
 * package.json의 pnpm.onlyBuiltDependencies에 더하면 여기도 더한다. 빠지면 테스트가 실패한다
 */
export const NATIVE_PACKAGES = [
  '@huggingface/transformers',
  'better-sqlite3',
  'esbuild',
  'node-pty',
  'onnxruntime-node',
  'sharp',
];

/** 네이티브 패키지나 better-sqlite3를 여는 core/sqlite.ts를 불러오는 코드 */
const NATIVE_IMPORT = new RegExp(
  `['"](?:(?:${NATIVE_PACKAGES.join('|')})(?:/[^'"]*)?|[^'"]*/sqlite\\.js)['"]`,
);

/** 바뀌면 내용과 상관없이 macOS 칸을 도는 파일 */
const MACOS_FILES: readonly RegExp[] = [
  // 의존성과 pnpm 설정
  /(^|\/)package\.json$/,
  /(^|\/)\.npmrc$/,
  /^pnpm-(lock|workspace)\.yaml$/,
  /^\.pnpmfile\.c?js$/,
  /^patches\//,
  // Node 버전
  /^\.(nvmrc|node-version|tool-versions)$/,
  // native 잡이 도는 테스트와 그 설정
  /^tests\/native\//,
  /^packages\/device\/native\/ios-transport\//,
  /^tests\/env-setup\.ts$/,
  /^vitest\.config\.ts$/,
  // CI 설정과 이 계획을 만드는 스크립트
  /^\.github\//,
  /^scripts\/(ci-plan|changed-files|lib\/cli-entry)\.ts$/,
];

/** 이름만으로는 어느 파일인지 못 가려 본문 검색에 쓰면 테스트가 너무 많이 걸리는 파일 이름 */
const GENERIC_NAMES = new Set(['SKILL.md', 'AGENT.md', 'index.ts', 'types.ts']);

export type FileKind = 'source' | 'test' | 'doc' | 'plugin-doc' | 'agents' | 'full';

/** 파일 하나를 분류한다. 아래 어디에도 안 맞으면 'full'이다 */
export function classifyFile(path: string): FileKind {
  if (CODE.test(path)) {
    if (/^(src|bin|benchmarks)\//.test(path) || /^packages\/[^/]+\/src\//.test(path)) {
      return 'source';
    }
    if (TEST_SETUP_FILES.has(path)) return 'full';
    if (/^tests\//.test(path) || /^packages\/[^/]+\/tests\//.test(path)) return 'test';
    return 'full';
  }
  if (path.startsWith('plugin/')) return path.endsWith('.md') ? 'plugin-doc' : 'full';
  if (path.startsWith('agents/') && path.endsWith('.md')) return 'agents';
  if (path.startsWith('docs/')) return 'doc';
  // 조각 형식은 build의 postbuild(verify:changelog)가 affected에서도 본다
  if (CHANGELOG_FRAGMENT.test(path)) return 'doc';
  if (path.endsWith('.md')) {
    if (!path.includes('/')) return 'doc';
    if (/^(src|packages\/[^/]+)\//.test(path) && !/^packages\/[^/]+\/tests\//.test(path)) {
      return 'doc';
    }
  }
  return 'full';
}

export interface ChangeSummary {
  full: boolean;
  reasons: string[];
  byKind: Record<FileKind, string[]>;
}

/** 바뀐 파일 목록을 분류한다. 지워진 파일은 그 파일을 쓰던 쪽을 못 찾아서 전체로 돌린다 */
export function summarizeChanges(
  files: readonly string[],
  exists: (path: string) => boolean,
): ChangeSummary {
  const byKind: Record<FileKind, string[]> = {
    source: [],
    test: [],
    doc: [],
    'plugin-doc': [],
    agents: [],
    full: [],
  };
  const reasons: string[] = [];
  for (const path of files) {
    if (!exists(path)) {
      reasons.push(`지워지거나 옮겨진 파일: ${path}`);
      byKind.full.push(path);
      continue;
    }
    const kind = classifyFile(path);
    byKind[kind].push(path);
    if (kind === 'full') reasons.push(`전체를 도는 파일: ${path}`);
  }
  if (files.length === 0) reasons.push('바뀐 파일을 못 찾았다');
  return { full: reasons.length > 0, reasons, byKind };
}

/** 바뀐 파일을 본문에 적은 테스트를 찾을 때 쓸 문자열 */
export function textNeedles(path: string): string[] {
  const name = basename(path);
  const needles = new Set<string>([path]);
  const segments = path.split('/');
  if (segments.length >= 2) {
    const parent = segments[segments.length - 2]!;
    needles.add(`${parent}/${name}`);
  }
  if (!GENERIC_NAMES.has(name) && !CODE.test(name)) needles.add(name);
  // 코드가 아닌 파일은 디렉토리째 읽는 테스트도 있어서 맨 위 디렉토리 이름도 찾는다
  if (!CODE.test(name) && segments.length >= 2) {
    const top = segments[0]!;
    needles.add(`${top}/`);
    needles.add(`'${top}'`);
    needles.add(`"${top}"`);
  }
  return [...needles];
}

export interface TestSelectionInput {
  summary: ChangeSummary;
  affectedPackages: readonly string[];
  /** vitest가 아는 테스트 파일 전부 (레포 기준 상대 경로) */
  allTests: readonly string[];
  readTest: (path: string) => string;
  /** vitest related가 고른 테스트 */
  relatedTests: readonly string[];
}

/** affected 모드에서 돌 테스트 파일을 고른다 */
export function selectTests(input: TestSelectionInput): string[] {
  const { summary, affectedPackages, allTests, readTest, relatedTests } = input;
  const all = new Set(allTests);
  const chosen = new Set<string>(relatedTests.filter((path) => all.has(path)));

  const packageDirs = new Set(affectedPackages);
  for (const path of allTests) {
    const match = PACKAGE_DIR.exec(path);
    if (match && packageDirs.has(match[1]!)) chosen.add(path);
  }

  for (const path of summary.byKind.test) if (all.has(path)) chosen.add(path);

  const sourceChanged = summary.byKind.source.length > 0;
  const pluginDocChanged = summary.byKind['plugin-doc'].length > 0;
  const needles = [
    ...summary.byKind.source,
    ...summary.byKind.test,
    ...summary.byKind.doc,
    ...summary.byKind['plugin-doc'],
    ...summary.byKind.agents,
  ].flatMap(textNeedles);

  for (const path of allTests) {
    if (chosen.has(path)) continue;
    if (pluginDocChanged && PLUGIN_DOC_TEST_DIRS.some((dir) => path.startsWith(dir))) {
      chosen.add(path);
      continue;
    }
    const body = readTest(path);
    if (REPO_SCAN_MARKERS.some((marker) => body.includes(marker))) chosen.add(path);
    else if (sourceChanged && CLI_MARKERS.some((marker) => body.includes(marker))) chosen.add(path);
    else if (needles.some((needle) => body.includes(needle))) chosen.add(path);
  }
  return [...chosen].sort();
}

/** 패키지 이름(@gestalt/viewer)을 디렉토리 이름(viewer)으로 바꾼다. 루트 패키지는 뺀다 */
export function packageDirsOf(projects: readonly string[]): string[] {
  return projects
    .filter((name) => name.startsWith('@gestalt/'))
    .map((name) => name.slice('@gestalt/'.length));
}

/**
 * native 잡의 macOS 칸을 돌 까닭을 모은다. 비어 있으면 안 돈다.
 * readVersions는 파일의 바뀌기 전과 뒤 내용을 준다. 네이티브 import를 지운 변경도 걸리게 둘 다 본다
 */
export function macosReasons(
  files: readonly string[],
  readVersions: (path: string) => readonly string[],
): string[] {
  if (files.length === 0) return ['바뀐 파일을 못 찾았다'];
  const reasons: string[] = [];
  for (const path of files) {
    if (MACOS_FILES.some((pattern) => pattern.test(path))) {
      reasons.push(`네이티브 모듈에 걸리는 파일: ${path}`);
      continue;
    }
    // tests/native가 아닌 테스트는 native 잡이 안 돈다
    if (!CODE.test(path) || classifyFile(path) === 'test') continue;
    const versions = readVersions(path);
    if (versions.length === 0) reasons.push(`내용을 못 읽은 파일: ${path}`);
    else if (versions.some((body) => NATIVE_IMPORT.test(body))) {
      reasons.push(`네이티브 모듈을 쓰는 코드: ${path}`);
    }
  }
  return reasons;
}

export interface NativeCell {
  os: string;
  'node-version': string;
}

// macos-latest는 arm64다. better-sqlite3 11.x는 Node 24에서, 13.x는 darwin-arm64에서 깨진 적이 있어 둘 다 본다.
// ubuntu, Node 24는 full이면 test 잡이 tests/native를 전부 돈다. affected에서는 고른 테스트에 든 것만 돈다
const UBUNTU_CELLS: readonly NativeCell[] = [{ os: 'ubuntu-latest', 'node-version': '22' }];
const MACOS_CELLS: readonly NativeCell[] = [
  { os: 'macos-latest', 'node-version': '22' },
  { os: 'macos-latest', 'node-version': '24' },
];

export interface CiPlan {
  mode: 'full' | 'affected';
  reasons: string[];
  changed: string[];
  affectedProjects: string[];
  typecheck: boolean;
  /** native 잡의 ubuntu 칸을 돌지 */
  native: boolean;
  /** native 잡의 macOS 칸을 돌 까닭. 비어 있으면 안 돈다 */
  macosReasons: string[];
  /** affected일 때 eslint에 넘길 파일 */
  lint: string[];
  /** affected일 때 prettier에 넘길 파일 */
  format: string[];
  /** affected일 때 돌 테스트 파일 */
  tests: string[];
  shards: number[];
}

/** macos를 안 넘기면 전체를 도는 까닭을 그대로 써서 macOS 칸도 돈다. 계획 계산에 실패했을 때가 이 경우다 */
export function fullPlan(
  reasons: string[],
  changed: string[] = [],
  projects: string[] = [],
  macos: string[] = reasons,
): CiPlan {
  return {
    mode: 'full',
    reasons,
    changed,
    affectedProjects: projects,
    typecheck: true,
    native: true,
    macosReasons: macos,
    lint: [],
    format: [],
    tests: [],
    shards: [1, 2],
  };
}

export function shardsFor(testCount: number): number[] {
  if (testCount === 0) return [];
  return testCount > SHARD_THRESHOLD ? [1, 2] : [1];
}

/** 집계를 계획으로 바꾼다. 테스트 목록은 따로 골라 넘긴다 */
export function buildPlan(
  changed: string[],
  summary: ChangeSummary,
  affectedProjects: string[],
  tests: string[],
  macos: string[],
): CiPlan {
  if (summary.full) return fullPlan(summary.reasons, changed, affectedProjects, macos);
  const wide = affectedProjects.filter((name) => FULL_WHEN_AFFECTED.includes(name));
  if (wide.length > 0) {
    return fullPlan([`affected에 ${wide.join(', ')}가 있다`], changed, affectedProjects, macos);
  }
  const sourceChanged = summary.byKind.source.length > 0;
  return {
    mode: 'affected',
    reasons: [],
    changed,
    affectedProjects,
    typecheck: sourceChanged,
    native: sourceChanged,
    macosReasons: macos,
    lint: lintTargets(changed),
    format: formatTargets(changed),
    tests,
    shards: shardsFor(tests.length),
  };
}

/** native 잡의 matrix에 들어갈 칸 */
export function nativeCells(plan: CiPlan): NativeCell[] {
  return [
    ...(plan.native ? UBUNTU_CELLS : []),
    ...(plan.macosReasons.length > 0 ? MACOS_CELLS : []),
  ];
}

function git(args: readonly string[]): string {
  return execFileSync('git', args, { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
}

/** 파일의 바뀌기 전과 뒤 내용을 읽는다. 범위 없이 파일 목록만 받았으면 지금 내용만 본다 */
export function versionReader(
  range: ChangeRange,
  root: string = process.cwd(),
): (path: string) => string[] {
  const now = (path: string) =>
    existsSync(resolve(root, path)) ? [readFileSync(resolve(root, path), 'utf-8')] : [];
  if ('files' in range) return now;
  const { base, head } = range;
  const diff = ['diff', '--name-only', '--no-renames', '--diff-filter=A', '-z', base, head];
  const added = new Set(parseNulList(git(['-C', root, ...diff])));
  return (path) => [
    ...(added.has(path) ? [] : [git(['-C', root, 'show', `${base}:${path}`])]),
    ...now(path),
  ];
}

/** 기준 커밋 범위나 파일 목록으로 nx가 고른 affected 프로젝트 */
function affectedProjectsOf(range: ChangeRange): string[] {
  const scope =
    'files' in range
      ? [`--files=${range.files.join(',')}`]
      : [`--base=${range.base}`, `--head=${range.head}`];
  const out = execFileSync(
    'pnpm',
    ['exec', 'nx', 'show', 'projects', '--affected', ...scope, '--json'],
    {
      encoding: 'utf-8',
      env: { ...process.env, NX_DAEMON: 'false' },
    },
  );
  return (JSON.parse(out) as string[]).sort();
}

async function vitestTests(
  related: readonly string[],
): Promise<{ all: string[]; related: string[] }> {
  const { createVitest } = await import('vitest/node');
  const root = process.cwd();
  const relative = (id: string) => id.replace(`${root}/`, '');
  const vitest = await createVitest(
    'test',
    { watch: false, run: true, related: related.length > 0 ? [...related] : undefined },
    {},
    {},
  );
  try {
    const all = (await vitest.globTestSpecifications()).map((spec) => relative(spec.moduleId));
    const picked =
      related.length > 0
        ? (await vitest.getRelevantTestSpecifications()).map((spec) => relative(spec.moduleId))
        : [];
    return { all: [...new Set(all)].sort(), related: [...new Set(picked)].sort() };
  } finally {
    await vitest.close();
  }
}

function argValue(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

/** 비교할 범위. files는 로컬에서 계획만 미리 볼 때 쓴다 */
type ChangeRange = { base: string; head: string } | { files: string[] };

export async function makePlan(range: ChangeRange): Promise<CiPlan> {
  const changed =
    'files' in range
      ? [...range.files].sort()
      : parseNulList(
          git(['diff', '--name-only', '--no-renames', '-z', range.base, range.head]),
        ).sort();
  const summary = summarizeChanges(changed, (path) => existsSync(resolve(path)));
  const macos = macosReasons(changed, versionReader(range));
  if (summary.full) return fullPlan(summary.reasons, changed, [], macos);

  const projects = affectedProjectsOf(range);
  const early = buildPlan(changed, summary, projects, [], macos);
  if (early.mode === 'full') return early;

  const relatedInput = [
    ...summary.byKind.source,
    ...summary.byKind.test,
    ...(summary.byKind.source.length > 0 ? CLI_HELPERS : []),
  ];
  const { all, related } = await vitestTests(relatedInput);
  const tests = selectTests({
    summary,
    affectedPackages: packageDirsOf(projects),
    allTests: all,
    readTest: (path) => readFileSync(path, 'utf-8'),
    relatedTests: related,
  });
  return buildPlan(changed, summary, projects, tests, macos);
}

/** GITHUB_OUTPUT에 쓸 줄. 워크플로의 if와 matrix가 이 값을 읽는다 */
export function outputLines(plan: CiPlan): string[] {
  const cells = nativeCells(plan);
  return [
    `mode=${plan.mode}`,
    `typecheck=${plan.typecheck}`,
    `native=${cells.length > 0}`,
    // 아래 shards와 같은 까닭으로 돌 칸이 없어도 한 칸을 둔다
    `native-matrix=${JSON.stringify(cells.length > 0 ? cells : UBUNTU_CELLS)}`,
    `run-tests=${plan.shards.length > 0}`,
    // 빈 matrix는 잡의 if보다 먼저 펼쳐지다 실패할 수 있어 테스트가 없어도 한 칸을 둔다
    `shards=${JSON.stringify(plan.shards.length > 0 ? plan.shards : [1])}`,
    `shard-count=${Math.max(plan.shards.length, 1)}`,
    `plan=${JSON.stringify(plan)}`,
  ];
}

function run(command: string, args: readonly string[]): number {
  console.error(`$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

/** affected 계획대로 검사를 돈다. 넘길 파일이 없으면 건너뛴다 */
export function runStep(plan: CiPlan, step: string, shard: string | undefined): number {
  if (plan.mode !== 'affected') {
    console.error(`[ci-plan] ${plan.mode} 계획에서는 run을 부르지 않는다`);
    return 1;
  }
  const skip = (what: string) => {
    console.error(`[ci-plan] ${what}이 없어 건너뛴다`);
    return 0;
  };
  switch (step) {
    case 'lint':
      if (plan.lint.length === 0) return skip('린트할 파일');
      return run('pnpm', ['exec', 'eslint', '--no-warn-ignored', ...plan.lint]);
    case 'format':
      if (plan.format.length === 0) return skip('포맷 검사할 파일');
      return run('pnpm', ['exec', 'prettier', '--check', ...plan.format]);
    case 'tests': {
      if (plan.tests.length === 0) return skip('돌 테스트');
      const shardArgs = shard ? [`--shard=${shard}`] : [];
      return run('pnpm', [
        'exec',
        'vitest',
        'run',
        ...shardArgs,
        '--reporter=default',
        '--reporter=blob',
        '--reporter=json',
        '--outputFile.json=vitest-report.json',
        ...plan.tests,
      ]);
    }
    default:
      console.error(`[ci-plan] 모르는 단계: ${step}`);
      return 1;
  }
}

/**
 * 계획 계산이 죽으면 전체 계획을 낸다. plan 잡이 실패하면 needs로 묶인 check, test, native가
 * 전부 건너뛰어서 아무 검사 없이 PR이 끝난다
 */
export async function planOrFull(make: () => Promise<CiPlan>): Promise<CiPlan> {
  try {
    return await make();
  } catch (error) {
    const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
    console.error('[ci-plan] 계획 계산이 실패해 전체를 돈다', error);
    return fullPlan([`계획 계산 실패: ${message}`]);
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === 'plan') {
    const base = argValue(rest, '--base');
    const files = argValue(rest, '--files');
    const plan = await planOrFull(() =>
      files
        ? makePlan({ files: files.split(',').filter(Boolean) })
        : base
          ? makePlan({ base, head: argValue(rest, '--head') ?? 'HEAD' })
          : Promise.resolve(fullPlan(['--base가 없다'])),
    );
    console.log(JSON.stringify(plan, null, 2));
    const output = process.env['GITHUB_OUTPUT'];
    if (output) appendFileSync(output, `${outputLines(plan).join('\n')}\n`);
    return 0;
  }
  if (command === 'run') {
    const raw = process.env['CI_PLAN'];
    if (!raw) {
      console.error('[ci-plan] CI_PLAN 환경변수가 없다');
      return 1;
    }
    return runStep(JSON.parse(raw) as CiPlan, rest[0] ?? '', argValue(rest, '--shard'));
  }
  console.error(
    '사용법: ci-plan.ts plan --base <ref> [--head <ref>] | plan --files a,b | run <lint|format|tests> [--shard i/n]',
  );
  return 1;
}

if (isDirectRun(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    },
  );
}
