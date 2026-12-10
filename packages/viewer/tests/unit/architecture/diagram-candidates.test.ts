import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  isReleaseCommit,
  readRecentCommits,
  recommendDiagramCandidates,
  type CandidateCommit,
  type DiagramSource,
  type MeasureCommitChanges,
} from '#viewer/architecture/diagram-candidates.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}

function makeRepo(): string {
  const root = resolve('.gestalt-test', `diagram-candidates-${randomUUID()}`);
  mkdirSync(root, { recursive: true });
  roots.push(root);
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.email', 'test@example.com']);
  git(root, ['config', 'user.name', 'test']);
  return root;
}

function commit(root: string, message: string, files: Record<string, string>): string {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']).trim();
}

function source(id: string, test: (p: string) => boolean): DiagramSource {
  return { id, family: 'generic', matches: test };
}

const manifests = source('workspace-deps', (p) => p.endsWith('package.json'));
const routes = source('routes', (p) => p.startsWith('src/routes/'));
const ci = source('ci', (p) => p.startsWith('.github/workflows/'));

function c(sha: string, subject: string, files: [string, boolean?][]): CandidateCommit {
  return {
    sha,
    subject,
    files: files.map(([path, versionOnly]) => ({
      path,
      added: 1,
      deleted: 1,
      ...(versionOnly === undefined ? {} : { versionOnly }),
    })),
  };
}

describe('isReleaseCommit', () => {
  it('버전 줄만 바뀐 매니페스트와 체인지로그는 릴리스다', () => {
    expect(isReleaseCommit(c('1', 'anything', [['package.json', true], ['CHANGELOG.md']]))).toBe(
      true,
    );
    expect(isReleaseCommit(c('2', 'docs', [['CHANGELOG.md']]))).toBe(true);
    expect(
      isReleaseCommit(
        c('3', 'chore(release): 1.2.0', [['package.json', false], ['pnpm-lock.yaml']]),
      ),
    ).toBe(true);
    expect(isReleaseCommit(c('4', 'v1.2.0', [['packages/a/package.json', false]]))).toBe(true);
  });

  it('매니페스트 버전 줄과 다른 파일의 버전 핀만 바꾼 범프 커밋은 제목과 무관하게 릴리스다', () => {
    expect(
      isReleaseCommit(
        c('5', 'chore(plugin): bump plugin manifest to v1.2.0', [
          ['.claude-plugin/plugin.json', true],
          ['plugin/mcp.json', true],
          ['.mcp.json', true],
        ]),
      ),
    ).toBe(true);
    // 매니페스트 버전은 그대로 두고 다른 파일의 버전 숫자만 바꾼 커밋은 의존성 갱신이다
    expect(isReleaseCommit(c('6', 'ci: checkout 올림', [['.github/workflows/ci.yml', true]]))).toBe(
      false,
    );
  });

  it('의존성을 바꾼 매니페스트나 잠금 파일만 바뀐 커밋은 릴리스가 아니다', () => {
    expect(isReleaseCommit(c('1', 'deps: zod 올림', [['package.json', false]]))).toBe(false);
    expect(isReleaseCommit(c('2', 'deps', [['pnpm-lock.yaml']]))).toBe(false);
    expect(isReleaseCommit(c('3', 'release 1.0', [['package.json', true], ['src/a.ts']]))).toBe(
      false,
    );
  });
});

/** 커밋마다 추출기별 구조 변경 수를 표로 돌려주는 가짜 측정 */
function measured(table: Record<string, Record<string, number>>): MeasureCommitChanges {
  return async (commit, ids) => {
    const row = table[commit.sha];
    if (!row) return undefined;
    return Object.fromEntries(ids.map((id) => [id, row[id] ?? 0]));
  };
}

describe('recommendDiagramCandidates', () => {
  it('실제 구조 변경 수가 많은 순으로 내고 근거 커밋마다 변경 수를 싣는다', async () => {
    const commits = [
      c('a3', 'routes: 장바구니', [['src/routes/cart.ts'], ['src/routes/index.ts']]),
      c('a2', 'routes: 결제', [['src/routes/pay.ts']]),
      c('a1', 'ci: 캐시', [['.github/workflows/ci.yml']]),
    ];
    const result = await recommendDiagramCandidates(
      commits,
      [manifests, routes, ci],
      measured({ a3: { routes: 1 }, a2: { routes: 1 }, a1: { ci: 5 } }),
    );
    expect(result.candidates.map((x) => [x.id, x.changeCount, x.commitCount, x.fileCount])).toEqual(
      [
        ['ci', 5, 1, 1],
        ['routes', 2, 2, 3],
      ],
    );
    expect(result.candidates[1]!.commits[0]).toEqual({
      sha: 'a3',
      subject: 'routes: 장바구니',
      files: ['src/routes/cart.ts', 'src/routes/index.ts'],
      changes: 1,
    });
  });

  it('sources 파일만 건드리고 구조는 안 바꾼 커밋은 근거에서 빠지고 변경이 0인 추출기는 후보가 아니다', async () => {
    const commits = [
      c('b2', 'routes: 주석', [['src/routes/cart.ts'], ['package.json', false]]),
      c('b1', 'routes: 새 화면', [['src/routes/new.ts']]),
    ];
    const result = await recommendDiagramCandidates(
      commits,
      [manifests, routes],
      measured({ b2: { routes: 0, 'workspace-deps': 0 }, b1: { routes: 3 } }),
    );
    expect(result.candidates.map((x) => x.id)).toEqual(['routes']);
    expect(result.candidates[0]!.commits.map((x) => x.sha)).toEqual(['b1']);
    expect(result.candidates[0]!.fileCount).toBe(1);
  });

  it('부모가 없어 못 잰 커밋은 근거에서 빼고 따로 알린다', async () => {
    const commits = [
      c('d2', 'routes: 홈', [['src/routes/home.ts']]),
      c('d1', 'init', [['src/routes/index.ts']]),
    ];
    const result = await recommendDiagramCandidates(
      commits,
      [routes],
      measured({ d2: { routes: 1 } }),
    );
    expect(result.candidates[0]!.commits.map((x) => x.sha)).toEqual(['d2']);
    expect(result.unmeasuredCommits.map((x) => x.sha)).toEqual(['d1']);
  });

  it('측정은 sources에 걸린 추출기만 넘기고 릴리스 커밋은 재지 않는다', async () => {
    const asked: [string, string[]][] = [];
    const commits = [
      c('r2', 'chore(release): 0.2.0', [['package.json', true], ['CHANGELOG.md']]),
      c('r1', '0.1.1', [['package.json', true]]),
      c('f1', 'routes: 홈', [['src/routes/home.ts']]),
      c('f0', 'docs: 읽어보기', [['README.md']]),
    ];
    const result = await recommendDiagramCandidates(
      commits,
      [manifests, routes],
      async (cm, ids) => {
        asked.push([cm.sha, ids]);
        return { routes: 1 };
      },
    );
    expect(asked).toEqual([['f1', ['routes']]]);
    expect(result.candidates.map((x) => x.id)).toEqual(['routes']);
    expect(result.releaseCommitsSkipped.map((x) => x.sha)).toEqual(['r2', 'r1']);
  });
});

describe('readRecentCommits', () => {
  it('버전 범프 커밋을 실제 git 이력에서 릴리스로 알아본다', async () => {
    const root = makeRepo();
    const pkg = (version: string, deps: Record<string, string> = {}) =>
      `${JSON.stringify({ name: 'demo', version, dependencies: deps }, null, 2)}\n`;
    commit(root, 'init', { 'package.json': pkg('0.1.0'), 'src/routes/home.ts': 'export {};\n' });
    const depChange = commit(root, 'deps: left-pad 추가', {
      'package.json': pkg('0.1.0', { 'left-pad': '^1.0.0' }),
    });
    const bump = commit(root, '버전 올림', {
      'package.json': pkg('0.2.0', { 'left-pad': '^1.0.0' }),
      'CHANGELOG.md': '## 0.2.0\n',
    });

    const commits = readRecentCommits(root, { limit: 10 });
    expect(commits.map((x) => x.sha)).toEqual([bump, depChange, expect.any(String)]);
    expect(commits[0]!.files.find((f) => f.path === 'package.json')?.versionOnly).toBe(true);
    expect(commits[1]!.files[0]?.versionOnly).toBe(false);

    const result = await recommendDiagramCandidates(commits, [manifests, routes], async (_, ids) =>
      Object.fromEntries(ids.map((id) => [id, 1])),
    );
    expect(result.releaseCommitsSkipped.map((x) => x.sha)).toEqual([bump]);
    const deps = result.candidates.find((x) => x.id === 'workspace-deps');
    expect(deps?.commits.map((x) => x.sha)).toContain(depChange);
    expect(deps?.commits.map((x) => x.sha)).not.toContain(bump);
  });

  it('매니페스트 버전과 다른 설정 파일의 버전 핀만 바꾼 커밋을 릴리스로 알아본다', async () => {
    const root = makeRepo();
    const plugin = (version: string) =>
      `${JSON.stringify({ name: 'demo', version, description: 'x' }, null, 2)}\n`;
    const mcp = (version: string, extra = '') =>
      `${JSON.stringify({ servers: { demo: { command: 'npx', args: ['-y', `demo@${version}`, 'serve'] } }, extra }, null, 2)}\n`;
    const init = commit(root, 'init', {
      '.claude-plugin/plugin.json': plugin('0.1.0'),
      'plugin/mcp.json': mcp('0.1.0'),
      'src/routes/home.ts': 'export {};\n',
    });
    const bump = commit(root, 'chore(plugin): bump plugin manifest to v0.2.0', {
      '.claude-plugin/plugin.json': plugin('0.2.0'),
      'plugin/mcp.json': mcp('0.2.0'),
    });
    const pinAndMore = commit(root, 'chore(plugin): mcp 설정 손봄', {
      '.claude-plugin/plugin.json': plugin('0.3.0'),
      'plugin/mcp.json': mcp('0.3.0', 'y'),
    });

    const commits = readRecentCommits(root, { limit: 10 });
    expect(commits.map((x) => x.sha)).toEqual([pinAndMore, bump, init]);
    expect(commits[1]!.files.every((f) => f.versionOnly)).toBe(true);
    expect(commits[0]!.files.find((f) => f.path === 'plugin/mcp.json')?.versionOnly).toBe(false);

    const pluginAssets = source('plugin-assets', (p) => p.includes('plugin'));
    const result = await recommendDiagramCandidates(commits, [pluginAssets], async (_, ids) =>
      Object.fromEntries(ids.map((id) => [id, 1])),
    );
    expect(result.releaseCommitsSkipped.map((x) => x.sha)).toEqual([bump]);
    expect(result.candidates[0]!.commits.map((x) => x.sha)).toEqual([pinAndMore, init]);
  });

  it('git 레포가 아니면 빈 배열이다', () => {
    const root = resolve('.gestalt-test', `diagram-candidates-${randomUUID()}`);
    mkdirSync(root, { recursive: true });
    roots.push(root);
    expect(readRecentCommits(join(root, 'missing'))).toEqual([]);
  });
});
