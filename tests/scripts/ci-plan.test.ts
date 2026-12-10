import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildPlan,
  classifyFile,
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
    const plan = buildPlan(changed, summarizeChanges(changed, always), ['@gestalt/viewer'], []);
    expect(plan).toMatchObject({ typecheck: true, native: true, lint: changed, format: changed });
    expect(plan.shards).toEqual([]);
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
    const lines = outputLines(buildPlan(['docs/nx.md'], summary, [], []));
    expect(lines).toContain('run-tests=false');
    expect(lines).toContain('shards=[1]');
    expect(lines).toContain('shard-count=1');
  });
});

describe('planOrFull', () => {
  it('계획 계산이 죽으면 전체를 돈다', async () => {
    const plan = await planOrFull(() => Promise.reject(new Error('nx 실패\n스택')));
    expect(plan.mode).toBe('full');
    expect(plan.reasons).toEqual(['계획 계산 실패: nx 실패']);
    expect(outputLines(plan)).toContain('shards=[1,2]');
  });
});

describe('packageDirsOf', () => {
  it('루트 패키지를 빼고 디렉토리 이름으로 바꾼다', () => {
    expect(packageDirsOf(['@gestalt/viewer', '@tienne/gestalt'])).toEqual(['viewer']);
  });
});

describe('ci.yml', () => {
  const workflow = readFileSync(
    join(import.meta.dirname, '../../.github/workflows/ci.yml'),
    'utf8',
  );

  it('outputLines가 쓰는 이름을 plan 잡이 읽는다', () => {
    for (const name of [
      'mode',
      'typecheck',
      'native',
      'run-tests',
      'shards',
      'shard-count',
      'plan',
    ]) {
      expect(workflow, name).toContain(`steps.plan.outputs.${name}`);
    }
  });

  it('matrix-full은 plan과 상관없이 전체를 돈다', () => {
    const block = workflow.slice(workflow.indexOf('  matrix-full:'));
    expect(block).not.toContain('needs.plan');
    expect(block).toContain('run: pnpm test\n');
  });
});
