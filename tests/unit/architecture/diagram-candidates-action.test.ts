import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { handleArchitecturePassthrough } from '../../../src/mcp/tools/architecture-passthrough.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(root: string, args: string[]): void {
  execFileSync('git', args, { cwd: root, stdio: 'ignore' });
}

function commit(root: string, message: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', message]);
}

describe('ges_architecture candidates', () => {
  it('구조를 실제로 바꾼 커밋만 근거로 싣고 릴리스와 버전 범프 커밋은 뺀다', async () => {
    const root = resolve('.gestalt-test', `arch-candidates-${randomUUID()}`);
    mkdirSync(root, { recursive: true });
    roots.push(root);
    git(root, ['init', '-q', '-b', 'main']);
    git(root, ['config', 'user.email', 'test@example.com']);
    git(root, ['config', 'user.name', 'test']);
    const pkg = (version: string) => `${JSON.stringify({ name: 'demo', version }, null, 2)}\n`;
    const mcp = (version: string) =>
      `${JSON.stringify({ servers: { demo: { args: ['-y', `demo@${version}`] } } }, null, 2)}\n`;
    const workflow = (job: string, note = '') =>
      `name: ci\non: push\njobs:\n  ${job}:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo${note}\n`;
    commit(root, 'init', {
      'package.json': pkg('0.1.0'),
      '.mcp.json': mcp('0.1.0'),
      '.github/workflows/ci.yml': workflow('build'),
    });
    commit(root, 'ci: 잡 이름 바꿈', { '.github/workflows/ci.yml': workflow('test') });
    commit(root, 'ci: 주석만 고침', { '.github/workflows/ci.yml': workflow('test', ' # x') });
    commit(root, 'chore(release): 0.2.0', { 'package.json': pkg('0.2.0') });
    commit(root, 'chore(plugin): bump plugin manifest to v0.2.0', {
      'package.json': pkg('0.2.1'),
      '.mcp.json': mcp('0.2.1'),
    });

    const result = (await handleArchitecturePassthrough(
      { action: 'candidates', repoRoot: root, commits: 4 },
      process.cwd(),
    )) as {
      candidates: {
        id: string;
        changeCount: number;
        commits: { subject: string; changes: number }[];
      }[];
      releaseCommitsSkipped: { subject: string }[];
    };
    expect(result.candidates.map((c) => c.id)).toEqual(['github-actions']);
    const ci = result.candidates[0]!;
    expect(ci.commits.map((c) => c.subject)).toEqual(['ci: 잡 이름 바꿈']);
    expect(ci.changeCount).toBeGreaterThan(0);
    expect(ci.commits[0]!.changes).toBe(ci.changeCount);
    expect(result.releaseCommitsSkipped.map((c) => c.subject)).toEqual([
      'chore(plugin): bump plugin manifest to v0.2.0',
      'chore(release): 0.2.0',
    ]);
    expect(
      result.candidates.some((c) => c.commits.some((x) => x.subject.startsWith('chore(release)'))),
    ).toBe(false);
  });
});
