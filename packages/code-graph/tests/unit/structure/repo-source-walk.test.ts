import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { workingTreeSource } from '#code-graph/structure/repo-source.js';

// git 최상위가 아닌 디렉토리는 walkFiles로 직접 걷는다. 그 경로의 결과를 고정한다
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = resolve(tmpdir(), `repo-source-walk-${randomUUID()}`);
  dirs.push(root);
  mkdirSync(root, { recursive: true });
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(join(root, f, '..'), { recursive: true });
    writeFileSync(join(root, f), body);
  }
  return root;
}

describe('workingTreeSource 직접 걷기', () => {
  it('.git 파일과 .git, node_modules, .gestalt 디렉토리를 빼고 정렬해 돌려준다', () => {
    // 워크트리의 .git은 파일이다. 없는 gitdir을 가리켜 git 최상위로 안 잡힌다
    const root = tree({
      '.git': 'gitdir: /nonexistent/worktree\n',
      'src/a.ts': '',
      'src/.git': 'gitdir: /nonexistent/sub\n',
      'b.ts': '',
      'node_modules/x.js': '',
      '.gestalt/cache.json': '',
      'lib/node_modules/y.js': '',
    });
    expect(workingTreeSource(root).listFiles()).toEqual(['b.ts', 'src/a.ts']);
  });

  it('디렉토리 심링크는 따라가지 않는다', () => {
    const root = tree({ 'real/a.ts': '' });
    symlinkSync(join(root, 'real'), join(root, 'link'), 'dir');
    expect(workingTreeSource(root).listFiles()).toEqual(['real/a.ts']);
  });

  it('루트가 없으면 빈 목록 대신 ENOENT로 던진다', () => {
    const root = resolve(tmpdir(), `repo-source-walk-missing-${randomUUID()}`);
    expect(() => workingTreeSource(root).listFiles()).toThrow(/ENOENT/);
  });
});
