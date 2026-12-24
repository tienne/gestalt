import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildPlan,
  classifyFile,
  fullPlan,
  macosReasons,
  makePlan,
  nativeCells,
  NATIVE_PACKAGES,
  outputLines,
  packageDirsOf,
  planOrFull,
  selectTests,
  shardsFor,
  summarizeChanges,
  textNeedles,
  SHARD_THRESHOLD,
} from '../../scripts/ci-plan.js';

const always = () => true;
const ROOT = join(import.meta.dirname, '../..');
const readRepo = (path: string) => [readFileSync(join(ROOT, path), 'utf8')];

/** 바뀐 파일로 계획을 세우고 native 잡에 들어갈 칸을 `os node` 꼴로 돌려준다 */
function cellsFor(changed: string[], affected: string[]): string[] {
  const summary = summarizeChanges(changed, always);
  const plan = buildPlan(changed, summary, affected, [], macosReasons(changed, readRepo));
  return nativeCells(plan).map((cell) => `${cell.os} ${cell['node-version']}`);
}

describe('classifyFile', () => {
  it('소스와 테스트 코드를 가른다', () => {
    expect(classifyFile('src/mcp/server.ts')).toBe('source');
    expect(classifyFile('packages/viewer/src/digest/blocks.ts')).toBe('source');
    expect(classifyFile('bin/gestalt.ts')).toBe('source');
    expect(classifyFile('tests/unit/foo.test.ts')).toBe('test');
    expect(classifyFile('tests/helpers/cli.ts')).toBe('test');
    expect(classifyFile('packages/peer/tests/unit/peer/peek.test.ts')).toBe('test');
  });

  it('문서와 plugin md, 생성 에이전트를 가른다', () => {
    expect(classifyFile('docs/nx.md')).toBe('doc');
    expect(classifyFile('docs/images/a.png')).toBe('doc');
    expect(classifyFile('README.md')).toBe('doc');
    expect(classifyFile('src/mcp/CLAUDE.md')).toBe('doc');
    expect(classifyFile('packages/viewer/README.md')).toBe('doc');
    expect(classifyFile('plugin/skills/review/SKILL.md')).toBe('plugin-doc');
    expect(classifyFile('agents/quality-reviewer.md')).toBe('agents');
  });

  it('changelog.d 조각과 안내 파일은 문서로 본다', () => {
    expect(classifyFile('changelog.d/conductor-retry.md')).toBe('doc');
    expect(classifyFile('changelog.d/README.md')).toBe('doc');
  });

  it('판단이 애매한 파일은 전체로 돌린다', () => {
    for (const path of [
      'pnpm-lock.yaml',
      'package.json',
      'packages/viewer/package.json',
      'nx.json',
      'tsconfig.json',
      'packages/core/tsconfig.json',
      'vitest.config.ts',
      'packages/viewer/vitest.config.ts',
      'eslint.config.js',
      '.prettierrc.json',
      '.github/workflows/ci.yml',
      'scripts/ci-plan.ts',
      'scripts/mcp-serve.sh',
      'tests/env-setup.ts',
      'tests/fixtures/skill-routing-prompts.json',
      'tests/fixtures/notes/a.md',
      'changelog.d/nested/a.md',
      'changelog.d/conductor-retry.txt',
      'packages/viewer/tests/fixtures/x.md',
      'plugin/scripts/hook.sh',
      'plugin/mcp.json',
      'schemas/spec.json',
      'hooks/hooks.json',
      'benchmarks/judge/rubric.json',
      '.claude-plugin/plugin.json',
    ]) {
      expect(classifyFile(path), path).toBe('full');
    }
  });
});

describe('summarizeChanges', () => {
  it('지워진 파일이 있으면 전체다', () => {
    const summary = summarizeChanges(['src/a.ts'], () => false);
    expect(summary.full).toBe(true);
    expect(summary.reasons[0]).toContain('src/a.ts');
  });

  it('바뀐 파일이 없으면 전체다', () => {
    expect(summarizeChanges([], always).full).toBe(true);
  });

  it('changelog.d 조각만 바뀌면 전체로 안 빠진다', () => {
    const summary = summarizeChanges(['changelog.d/conductor-retry.md'], always);
    expect(summary.full).toBe(false);
    expect(summary.byKind.doc).toEqual(['changelog.d/conductor-retry.md']);
  });

  it('안전한 파일만 있으면 종류별로 모은다', () => {
    const summary = summarizeChanges(['docs/nx.md', 'src/a.ts'], always);
    expect(summary.full).toBe(false);
    expect(summary.byKind.doc).toEqual(['docs/nx.md']);
    expect(summary.byKind.source).toEqual(['src/a.ts']);
  });
});

describe('textNeedles', () => {
  it('md는 이름과 맨 위 디렉토리로도 찾는다', () => {
    expect(textNeedles('docs/nx.md')).toEqual(
      expect.arrayContaining(['docs/nx.md', 'nx.md', 'docs/', "'docs'"]),
    );
  });

  it('흔한 이름은 부모 디렉토리와 붙여서만 찾는다', () => {
    const needles = textNeedles('plugin/skills/review/SKILL.md');
    expect(needles).toContain('review/SKILL.md');
    expect(needles).not.toContain('SKILL.md');
  });

  it('코드 파일은 경로로만 찾는다', () => {
    expect(textNeedles('src/mcp/server.ts')).toEqual(['src/mcp/server.ts', 'mcp/server.ts']);
  });
});

describe('selectTests', () => {
  const bodies: Record<string, string> = {
    'tests/unit/a.test.ts': "import x from '../../src/a.js';",
    'tests/unit/doc.test.ts': "readFileSync(join(ROOT, 'docs', 'nx.md'))",
    'tests/unit/cli.contract.test.ts': "spawn('node', ['dist/bin/gestalt.js'])",
    'tests/unit/hygiene.contract.test.ts': "git(['ls-files', '-z'])",
    'tests/scripts/changelog.test.ts': "mkdirSync(join(root, 'changelog.d'))",
    'tests/unit/skills/s.test.ts': '',
    'tests/unit/other.test.ts': '',
    'packages/viewer/tests/unit/v.test.ts': '',
    'packages/peer/tests/unit/p.test.ts': '',
  };
  const allTests = Object.keys(bodies);
  const readTest = (path: string) => bodies[path] ?? '';

  it('affected 패키지의 테스트와 related, 늘 도는 테스트를 합친다', () => {
    const summary = summarizeChanges(['packages/viewer/src/x.ts'], always);
    const tests = selectTests({
      summary,
      affectedPackages: ['viewer'],
      allTests,
      readTest,
      relatedTests: ['tests/unit/a.test.ts'],
    });
    expect(tests).toEqual([
      'packages/viewer/tests/unit/v.test.ts',
      'tests/unit/a.test.ts',
      'tests/unit/cli.contract.test.ts',
      'tests/unit/hygiene.contract.test.ts',
    ]);
  });

  it('문서만 바뀌면 그 문서를 읽는 테스트와 늘 도는 테스트만 고른다', () => {
    const summary = summarizeChanges(['docs/nx.md'], always);
    const tests = selectTests({
      summary,
      affectedPackages: [],
      allTests,
      readTest,
      relatedTests: [],
    });
    expect(tests).toEqual(['tests/unit/doc.test.ts', 'tests/unit/hygiene.contract.test.ts']);
  });

  it('changelog.d 조각만 바뀌면 changelog.d를 읽는 테스트와 늘 도는 테스트만 고른다', () => {
    const summary = summarizeChanges(['changelog.d/conductor-retry.md'], always);
    const tests = selectTests({
      summary,
      affectedPackages: [],
      allTests,
      readTest,
      relatedTests: [],
    });
    expect(tests).toEqual([
      'tests/scripts/changelog.test.ts',
      'tests/unit/hygiene.contract.test.ts',
    ]);
  });

  it('plugin md가 바뀌면 스킬 테스트 디렉토리를 고른다', () => {
    const summary = summarizeChanges(['plugin/skills/review/SKILL.md'], always);
    const tests = selectTests({
      summary,
      affectedPackages: [],
      allTests,
      readTest,
      relatedTests: [],
    });
    expect(tests).toContain('tests/unit/skills/s.test.ts');
  });

  it('바뀐 테스트 파일은 그대로 고른다', () => {
    const summary = summarizeChanges(['tests/unit/other.test.ts'], always);
    const tests = selectTests({
      summary,
      affectedPackages: [],
      allTests,
      readTest,
      relatedTests: [],
    });
    expect(tests).toContain('tests/unit/other.test.ts');
  });
});

describe('buildPlan', () => {
  it('core나 engine이 affected면 전체다', () => {
    const summary = summarizeChanges(['packages/core/src/a.ts'], always);
    const plan = buildPlan(
      ['packages/core/src/a.ts'],
      summary,
      ['@gestalt/core', '@tienne/gestalt'],
      [],
      [],
    );
    expect(plan.mode).toBe('full');
    expect(plan.shards).toEqual([1, 2]);
  });

  it('문서만 바뀌면 typecheck와 native를 건너뛴다', () => {
    const summary = summarizeChanges(['docs/nx.md'], always);
    const plan = buildPlan(
      ['docs/nx.md'],
      summary,
      ['@tienne/gestalt'],
      ['tests/unit/doc.test.ts'],
      [],
    );
    expect(plan).toMatchObject({
      mode: 'affected',
      typecheck: false,
      native: false,
      lint: [],
      format: [],
    });
    expect(plan.shards).toEqual([1]);
  });

  it('소스가 바뀌면 typecheck와 native를 돌고 바뀐 파일만 린트한다', () => {
    const changed = ['packages/viewer/src/a.ts'];
    const plan = buildPlan(changed, summarizeChanges(changed, always), ['@gestalt/viewer'], [], []);
    expect(plan).toMatchObject({ typecheck: true, native: true, lint: changed, format: changed });
    expect(plan.shards).toEqual([]);
  });
});

describe('macosReasons', () => {
  const reasonsFor = (path: string, ...versions: string[]) => macosReasons([path], () => versions);

  it('의존성, Node 버전, tests/native, CI 설정과 계획 스크립트가 바뀌면 내용과 상관없이 돈다', () => {
    for (const path of [
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      '.npmrc',
      '.pnpmfile.cjs',
      'patches/a.patch',
      'package.json',
      'packages/viewer/package.json',
      '.nvmrc',
      '.node-version',
      '.tool-versions',
      'tests/native/sqlite.test.ts',
      'tests/env-setup.ts',
      'vitest.config.ts',
      '.github/workflows/ci.yml',
      'scripts/ci-plan.ts',
      'scripts/changed-files.ts',
      'scripts/lib/cli-entry.ts',
    ]) {
      expect(reasonsFor(path, 'export {};'), path).toEqual([
        `네이티브 모듈에 걸리는 파일: ${path}`,
      ]);
    }
  });

  it('레포에서 네이티브 모듈을 쓰는 코드를 알아본다', () => {
    for (const path of [
      'packages/core/src/core/sqlite.ts',
      'packages/core/src/events/store.ts',
      'packages/core/src/llm/embedding.ts',
      'packages/core/src/llm/local-embedding.ts',
      'packages/code-graph/src/code-graph/storage.ts',
      'packages/code-graph/src/structure/render/png-compare.ts',
      'packages/peer/src/peer/state.ts',
    ]) {
      expect(macosReasons([path], readRepo), path).toHaveLength(1);
    }
  });

  it('네이티브 import를 지운 변경도 바뀌기 전 내용으로 잡는다', () => {
    const before = "const pty = await import('node-pty');";
    expect(reasonsFor('src/a.ts', before, 'export {};')).toHaveLength(1);
    expect(reasonsFor('src/a.ts', before)).toHaveLength(1);
  });

  it('이름이 주석이나 다른 문자열에 섞여 있기만 하면 안 돈다', () => {
    expect(reasonsFor('src/a.ts', '// better-sqlite3는 동기로 돈다')).toEqual([]);
    expect(reasonsFor('src/a.ts', "'npm:sqlite3 npm:better-sqlite3 file:x'")).toEqual([]);
  });

  it('native 잡이 안 도는 테스트와 문서는 네이티브 모듈 이름이 적혀 있어도 안 돈다', () => {
    const body = "vi.mock('better-sqlite3')";
    expect(reasonsFor('tests/unit/agent/a.test.ts', body)).toEqual([]);
    expect(reasonsFor('docs/nx.md', body)).toEqual([]);
  });

  it('바뀐 파일을 못 찾았거나 코드 내용을 못 읽으면 돈다', () => {
    expect(macosReasons([], () => [])).toHaveLength(1);
    expect(reasonsFor('src/a.ts')).toHaveLength(1);
  });

  it('설치 때 빌드하는 패키지를 전부 네이티브로 본다', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      pnpm: { onlyBuiltDependencies: string[] };
    };
    expect(NATIVE_PACKAGES).toEqual(expect.arrayContaining(manifest.pnpm.onlyBuiltDependencies));
  });
});

describe('native 잡의 칸', () => {
  const UBUNTU = 'ubuntu-latest 22';
  const MACOS = ['macos-latest 22', 'macos-latest 24'];

  it('네이티브 모듈을 안 쓰는 core와 engine 소스만 바뀌면 전체를 돌아도 macOS는 안 돈다', () => {
    const changed = [
      'packages/core/src/core/types.ts',
      'packages/engine/src/execute/drift-detector.ts',
    ];
    expect(cellsFor(changed, ['@gestalt/core', '@gestalt/engine'])).toEqual([UBUNTU]);
  });

  it('전체를 도는 파일이어도 네이티브 모듈에 안 걸리면 macOS는 안 돈다', async () => {
    expect(cellsFor(['tsconfig.json'], [])).toEqual([UBUNTU]);
    const plan = await makePlan({ files: ['tsconfig.json'] });
    expect(plan).toMatchObject({ mode: 'full', macosReasons: [] });
  });

  it('lockfile이 바뀌면 macOS까지 돈다', () => {
    expect(cellsFor(['pnpm-lock.yaml'], [])).toEqual([UBUNTU, ...MACOS]);
    expect(cellsFor(['packages/core/src/core/types.ts', 'pnpm-lock.yaml'], [])).toEqual([
      UBUNTU,
      ...MACOS,
    ]);
  });

  it('affected에서도 네이티브 모듈을 쓰는 소스가 바뀌면 macOS까지 돈다', () => {
    expect(cellsFor(['packages/peer/src/peer/state.ts'], ['@gestalt/peer'])).toEqual([
      UBUNTU,
      ...MACOS,
    ]);
  });

  it('tests/native만 바뀌면 ubuntu 조건은 그대로 두고 macOS만 돈다', () => {
    expect(cellsFor(['tests/native/sqlite.test.ts'], [])).toEqual(MACOS);
  });

  it('macOS 까닭을 안 넘긴 전체 계획은 macOS까지 돈다', () => {
    expect(nativeCells(fullPlan(['--base가 없다']))).toHaveLength(3);
  });
});

describe('shardsFor', () => {
  it('테스트 수로 러너 수를 정한다', () => {
    expect(shardsFor(0)).toEqual([]);
    expect(shardsFor(SHARD_THRESHOLD)).toEqual([1]);
    expect(shardsFor(SHARD_THRESHOLD + 1)).toEqual([1, 2]);
  });
});

describe('outputLines', () => {
  it('테스트가 없어도 matrix에 한 칸을 둔다', () => {
    const summary = summarizeChanges(['docs/nx.md'], always);
    const lines = outputLines(buildPlan(['docs/nx.md'], summary, [], [], []));
    expect(lines).toContain('run-tests=false');
    expect(lines).toContain('shards=[1]');
    expect(lines).toContain('shard-count=1');
  });

  it('native 잡에 돌 칸이 없으면 잡을 끄고 matrix에는 한 칸을 둔다', () => {
    const summary = summarizeChanges(['docs/nx.md'], always);
    const lines = outputLines(buildPlan(['docs/nx.md'], summary, [], [], []));
    expect(lines).toContain('native=false');
    expect(lines).toContain('native-matrix=[{"os":"ubuntu-latest","node-version":"22"}]');
  });

  it('macOS 칸만 돌아도 native 잡을 켠다', () => {
    const changed = ['tests/native/sqlite.test.ts'];
    const summary = summarizeChanges(changed, always);
    const lines = outputLines(buildPlan(changed, summary, [], [], ['까닭']));
    expect(lines).toContain('native=true');
    expect(lines.find((line) => line.startsWith('native-matrix='))).not.toContain('ubuntu');
  });
});

describe('planOrFull', () => {
  it('계획 계산이 죽으면 전체를 돈다', async () => {
    const plan = await planOrFull(() => Promise.reject(new Error('nx 실패\n스택')));
    expect(plan.mode).toBe('full');
    expect(plan.reasons).toEqual(['계획 계산 실패: nx 실패']);
    expect(outputLines(plan)).toContain('shards=[1,2]');
    expect(nativeCells(plan)).toHaveLength(3);
  });
});

describe('packageDirsOf', () => {
  it('루트 패키지를 빼고 디렉토리 이름으로 바꾼다', () => {
    expect(packageDirsOf(['@gestalt/viewer', '@tienne/gestalt'])).toEqual(['viewer']);
  });
});

describe('ci.yml', () => {
  const workflow = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');

  it('outputLines가 쓰는 이름을 plan 잡이 읽는다', () => {
    for (const name of [
      'mode',
      'typecheck',
      'native',
      'native-matrix',
      'run-tests',
      'shards',
      'shard-count',
      'plan',
    ]) {
      expect(workflow, name).toContain(`steps.plan.outputs.${name}`);
    }
  });

  it('native 잡은 plan이 준 칸을 돌고 plan 출력이 비면 macOS까지 돈다', () => {
    expect(workflow).toContain('include: ${{ fromJSON(needs.plan.outputs.native_matrix) }}');
    const fallback = /native_matrix: .* \|\| '(.+)' \}\}/.exec(workflow)![1]!;
    expect(JSON.parse(fallback)).toEqual(nativeCells(fullPlan(['출력 없음'])));
  });

  it('matrix-full은 plan과 상관없이 전체를 돈다', () => {
    const block = workflow.slice(workflow.indexOf('  matrix-full:'));
    expect(block).not.toContain('needs.plan');
    expect(block).toContain('run: pnpm test\n');
  });

  it('matrix-full은 nightly에서만 macOS를 돈다', () => {
    const block = workflow.slice(workflow.indexOf('\n  matrix-full:'));
    expect(block).toContain("if: github.event_name == 'push' || github.event_name == 'schedule'\n");
    const [, nightly, push] =
      /os: \$\{\{ fromJSON\(github\.event_name == 'schedule' && '(.+?)' \|\| '(.+?)'\) \}\}/.exec(
        block,
      )!;
    expect(JSON.parse(nightly!)).toEqual(['ubuntu-latest', 'macos-latest']);
    expect(JSON.parse(push!)).toEqual(['ubuntu-latest']);
  });

  it('임베딩 모델은 테스트를 도는 두 잡에서 다 받았을 때만 저장한다', () => {
    const blocks = [
      workflow.slice(workflow.indexOf('\n  test:'), workflow.indexOf('\n  test-report:')),
      workflow.slice(workflow.indexOf('\n  matrix-full:')),
    ];
    for (const block of blocks) {
      // 못 받아도 잡을 실패시키거나 오래 붙잡지 않는다
      expect(block).toMatch(
        /id: embedding-download\n\s+if: [^\n]+\n\s+continue-on-error: true\n\s+timeout-minutes: 2\n/,
      );
      const save = block.indexOf('actions/cache/save@');
      expect(save).toBeGreaterThan(
        block.indexOf('run: pnpm exec tsx scripts/ci-embedding-model.ts'),
      );
      expect(block.slice(0, save).trimEnd()).toMatch(
        /if: steps\.embedding-download\.outcome == 'success'\n\s+uses:$/,
      );
      // 푸는 쪽과 저장하는 쪽의 경로와 키가 갈리면 캐시가 영영 안 맞는다
      const inputs = [...block.matchAll(/ {10}(?:path: node_modules|key: embedding-model).*/g)];
      expect(inputs).toHaveLength(4);
      expect(new Set(inputs.map((match) => match[0])).size).toBe(2);
    }
  });
});
