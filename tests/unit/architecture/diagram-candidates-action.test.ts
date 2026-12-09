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
  it('구조 추출기 sources가 바뀐 커밋으로 후보를 내고 릴리스 커밋은 뺀다', async () => {
    const root = resolve('.gestalt-test', `arch-candidates-${randomUUID()}`);
    mkdirSync(root, { recursive: true });
    roots.push(root);
    git(root, ['init', '-q', '-b', 'main']);
    git(root, ['config', 'user.email', 'test@example.com']);
    git(root, ['config', 'user.name', 'test']);
    const pkg = (version: string) => `${JSON.stringify({ name: 'demo', version }, null, 2)}\n`;
    const workflow = (step: string) =>
      `name: ci\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ${step}\n`;
    commit(root, 'init', {
      'package.json': pkg('0.1.0'),
      '.github/workflows/ci.yml': workflow('a'),
    });
    commit(root, 'ci: 단계 바꿈', { '.github/workflows/ci.yml': workflow('b') });
    commit(root, 'chore(release): 0.2.0', { 'package.json': pkg('0.2.0') });

    const result = (await handleArchitecturePassthrough(
      { action: 'candidates', repoRoot: root, commits: 2 },
      process.cwd(),
    )) as {
      candidates: { id: string; commits: { subject: string }[] }[];
      releaseCommitsSkipped: { subject: string }[];
    };
    expect(result.candidates.map((c) => c.id)).toContain('github-actions');
    const ci = result.candidates.find((c) => c.id === 'github-actions');
    expect(ci?.commits.map((c) => c.subject)).toEqual(['ci: 단계 바꿈']);
    expect(result.releaseCommitsSkipped.map((c) => c.subject)).toEqual(['chore(release): 0.2.0']);
    expect(
      result.candidates.some((c) => c.commits.some((x) => x.subject.startsWith('chore(release)'))),
    ).toBe(false);
  });
});
