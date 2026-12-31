import { describe, expect, it } from 'vitest';
import {
  collectChangedFiles,
  formatTargets,
  lintTargets,
  mergeFileLists,
  parseBaseArg,
  parseNulList,
  planRelatedRun,
  type GitRunner,
} from '../../scripts/changed-files.js';
import { runRelated, verifyScriptNames } from '../../scripts/test-related.js';

const nul = (...paths: string[]) => paths.map((path) => `${path}\0`).join('');

function fakeGit(outputs: Record<string, string | Error>): GitRunner {
  return (args) => {
    const out = outputs[args.join(' ')];
    if (out instanceof Error) throw out;
    return out ?? '';
  };
}

describe('parseNulList', () => {
  it('NUL로 나누고 빈 칸을 버린다', () => {
    expect(parseNulList(nul('a b.ts', 'c.ts'))).toEqual(['a b.ts', 'c.ts']);
    expect(parseNulList('')).toEqual([]);
  });
});

describe('parseBaseArg', () => {
  it('--base 값을 읽고 없으면 undefined를 돌려준다', () => {
    expect(parseBaseArg(['--base', 'HEAD'])).toBe('HEAD');
    expect(parseBaseArg(['--base=upstream/dev'])).toBe('upstream/dev');
    expect(parseBaseArg([])).toBeUndefined();
    expect(parseBaseArg(['--base='])).toBeUndefined();
  });
});

describe('mergeFileLists', () => {
  it('합치고 중복을 없애 정렬한다', () => {
    expect(mergeFileLists([['b.ts', 'a.ts'], ['a.ts'], [], ['c.md']])).toEqual([
      'a.ts',
      'b.ts',
      'c.md',
    ]);
  });
});

describe('collectChangedFiles', () => {
  const base = {
    'diff --name-only -z origin/main...HEAD': nul('src/a.ts', 'src/gone.ts'),
    'diff --name-only -z --cached': nul('src/b.ts'),
    'diff --name-only -z': nul('src/a.ts', 'tests/c.test.ts'),
    'ls-files --others --exclude-standard -z': nul('scripts/new.ts'),
  };

  it('커밋 변경과 스테이징, 미스테이징, 새 파일을 합치고 지운 파일은 뺀다', () => {
    const files = collectChangedFiles({
      cwd: '/repo',
      git: fakeGit(base),
      exists: (path) => path !== 'src/gone.ts',
    });
    expect(files).toEqual(['scripts/new.ts', 'src/a.ts', 'src/b.ts', 'tests/c.test.ts']);
  });

  it('기준 브랜치가 없으면 경고하고 작업 트리 변경만 모은다', () => {
    const warnings: string[] = [];
    const files = collectChangedFiles({
      cwd: '/repo',
      git: fakeGit({ ...base, 'diff --name-only -z origin/main...HEAD': new Error('bad rev') }),
      exists: () => true,
      warn: (message) => warnings.push(message),
    });
    expect(files).toEqual(['scripts/new.ts', 'src/a.ts', 'src/b.ts', 'tests/c.test.ts']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!).toContain('origin/main');
  });

  it('base를 바꿀 수 있다', () => {
    const files = collectChangedFiles({
      cwd: '/repo',
      base: 'upstream/dev',
      git: fakeGit({ 'diff --name-only -z upstream/dev...HEAD': nul('x.ts') }),
      exists: () => true,
    });
    expect(files).toEqual(['x.ts']);
  });
});

describe('lintTargets와 formatTargets', () => {
  const files = [
    'README.md',
    'eslint.config.js',
    'plugin/skills/a/SKILL.md',
    'scripts/x.ts',
    'src/a.ts',
    'src/view.tsx',
    'tests/a.test.ts',
    'bin/gestalt.ts',
    'packages/core/src/a.ts',
  ];

  it('eslint에는 코드 확장자만 넘긴다', () => {
    expect(lintTargets(files)).toEqual([
      'eslint.config.js',
      'scripts/x.ts',
      'src/a.ts',
      'src/view.tsx',
      'tests/a.test.ts',
      'bin/gestalt.ts',
      'packages/core/src/a.ts',
    ]);
  });

  it('prettier에는 format:check 범위의 ts만 넘긴다', () => {
    expect(formatTargets(files)).toEqual([
      'scripts/x.ts',
      'src/a.ts',
      'tests/a.test.ts',
      'packages/core/src/a.ts',
    ]);
  });
});

describe('planRelatedRun', () => {
  it('src의 ts만 바뀌면 vitest related만 돈다', () => {
    expect(planRelatedRun(['src/a.ts'])).toEqual({
      relatedTargets: ['src/a.ts'],
      pluginDocs: [],
      runPluginChecks: false,
    });
  });

  it('plugin의 md만 바뀌면 플러그인 검사만 돈다', () => {
    expect(planRelatedRun(['plugin/skills/a/SKILL.md'])).toEqual({
      relatedTargets: [],
      pluginDocs: ['plugin/skills/a/SKILL.md'],
      runPluginChecks: true,
    });
  });

  it('plugin 밖 md는 플러그인 검사를 부르지 않는다', () => {
    expect(planRelatedRun(['docs/a.md']).runPluginChecks).toBe(false);
  });
});

describe('verifyScriptNames', () => {
  it('verify:로 시작하는 스크립트를 적힌 순서대로 고른다', () => {
    expect(
      verifyScriptNames({ build: 'tsc', 'verify:b': 'x', test: 'vitest', 'verify:a': 'y' }),
    ).toEqual(['verify:b', 'verify:a']);
  });

  it('빌드 산출물을 보는 verify:plugin은 뺀다', () => {
    expect(verifyScriptNames({ 'verify:plugin': 'x', 'verify:rules': 'y' })).toEqual([
      'verify:rules',
    ]);
  });

  it('레지스트리를 조회하는 verify:audit은 뺀다', () => {
    expect(verifyScriptNames({ 'verify:audit': 'x', 'verify:rules': 'y' })).toEqual([
      'verify:rules',
    ]);
  });
});

describe('runRelated', () => {
  function recorder(statuses: Record<string, number> = {}) {
    const calls: string[] = [];
    const run = (command: string, args: readonly string[]) => {
      const line = [command, ...args].join(' ');
      calls.push(line);
      return statuses[line] ?? 0;
    };
    return { calls, run };
  }

  it('바뀐 파일이 없으면 아무것도 안 돌고 0을 돌려준다', () => {
    const { calls, run } = recorder();
    expect(runRelated([], ['verify:a'], run)).toBe(0);
    expect(calls).toEqual([]);
  });

  it('테스트와 이어지지 않는 파일만 바뀌면 0을 돌려준다', () => {
    const { calls, run } = recorder();
    expect(runRelated(['docs/a.md'], ['verify:a'], run)).toBe(0);
    expect(calls).toEqual([]);
  });

  it('코드 파일은 vitest related로 넘긴다', () => {
    const { calls, run } = recorder();
    expect(runRelated(['src/a.ts', 'docs/a.md'], ['verify:a'], run)).toBe(0);
    expect(calls).toEqual([
      'pnpm exec vitest related --run --passWithNoTests --project unit src/a.ts',
    ]);
  });

  it('plugin md가 바뀌면 verify 스크립트와 스킬, 에이전트 테스트를 돈다', () => {
    const { calls, run } = recorder();
    expect(runRelated(['plugin/skills/a/SKILL.md'], ['verify:a', 'verify:b'], run)).toBe(0);
    expect(calls).toEqual([
      'pnpm run verify:a',
      'pnpm run verify:b',
      'pnpm exec vitest run --project unit tests/unit/skills/ tests/unit/agent/ packages/engine/tests/unit/skills/',
    ]);
  });

  it('앞 단계가 실패하면 그 종료 코드로 멈춘다', () => {
    const { calls, run } = recorder({ 'pnpm run verify:a': 2 });
    expect(runRelated(['plugin/a.md'], ['verify:a', 'verify:b'], run)).toBe(2);
    expect(calls).toEqual(['pnpm run verify:a']);
  });
});
