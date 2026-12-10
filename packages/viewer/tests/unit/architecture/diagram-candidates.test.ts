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

  it('의존성을 바꾼 매니페스트나 잠금 파일만 바뀐 커밋은 릴리스가 아니다', () => {
    expect(isReleaseCommit(c('1', 'deps: zod 올림', [['package.json', false]]))).toBe(false);
    expect(isReleaseCommit(c('2', 'deps', [['pnpm-lock.yaml']]))).toBe(false);
    expect(isReleaseCommit(c('3', 'release 1.0', [['package.json', true], ['src/a.ts']]))).toBe(
      false,
    );
  });
});

describe('recommendDiagramCandidates', () => {
  it('sources가 바뀐 추출기를 근거 커밋과 함께 많이 바뀐 순으로 낸다', () => {
    const commits = [
      c('a3', 'routes: 장바구니', [['src/routes/cart.ts'], ['src/routes/index.ts']]),
      c('a2', 'routes: 결제', [['src/routes/pay.ts']]),
      c('a1', 'ci: 캐시', [['.github/workflows/ci.yml']]),
    ];
    const result = recommendDiagramCandidates(commits, [manifests, routes, ci]);
    expect(result.candidates.map((x) => [x.id, x.commitCount, x.fileCount])).toEqual([
      ['routes', 2, 3],
      ['ci', 1, 1],
    ]);
    expect(result.candidates[0]!.commits[0]).toEqual({
      sha: 'a3',
      subject: 'routes: 장바구니',
      files: ['src/routes/cart.ts', 'src/routes/index.ts'],
    });
  });

  it('릴리스 커밋만으로 걸린 후보는 빠진다', () => {
    const commits = [
      c('r2', 'chore(release): 0.2.0', [['package.json', true], ['CHANGELOG.md']]),
      c('r1', '0.1.1', [['package.json', true]]),
      c('f1', 'routes: 홈', [['src/routes/home.ts']]),
    ];
    const result = recommendDiagramCandidates(commits, [manifests, routes]);
    expect(result.candidates.map((x) => x.id)).toEqual(['routes']);
    expect(result.releaseCommitsSkipped.map((x) => x.sha)).toEqual(['r2', 'r1']);
  });
});

describe('readRecentCommits', () => {
  it('버전 범프 커밋을 실제 git 이력에서 릴리스로 알아본다', () => {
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

    const result = recommendDiagramCandidates(commits, [manifests, routes]);
    expect(result.releaseCommitsSkipped.map((x) => x.sha)).toEqual([bump]);
    const deps = result.candidates.find((x) => x.id === 'workspace-deps');
    expect(deps?.commits.map((x) => x.sha)).toContain(depChange);
    expect(deps?.commits.map((x) => x.sha)).not.toContain(bump);
  });

  it('git 레포가 아니면 빈 배열이다', () => {
    const root = resolve('.gestalt-test', `diagram-candidates-${randomUUID()}`);
    mkdirSync(root, { recursive: true });
    roots.push(root);
    expect(readRecentCommits(join(root, 'missing'))).toEqual([]);
  });
});
