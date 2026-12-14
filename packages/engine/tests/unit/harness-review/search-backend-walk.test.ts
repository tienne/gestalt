import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalCloneBackend } from '#engine/harness-review/search-backend.js';

const roots: string[] = [];

function scratch(): string {
  const root = join(tmpdir(), `search-backend-walk-${randomUUID()}`);
  mkdirSync(root, { recursive: true });
  roots.push(root);
  return root;
}

function tree(root: string, files: Record<string, string>): void {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('LocalCloneBackend의 git 아닌 디렉토리 훑기', () => {
  it('디렉토리 심링크 안까지 찾고 .git과 node_modules는 건너뛴다', async () => {
    const root = scratch();
    tree(root, {
      'real/a.txt': 'WALK_TOKEN\n',
      '.git': 'WALK_TOKEN\n',
      'node_modules/x.txt': 'WALK_TOKEN\n',
      'lib/node_modules/y.txt': 'WALK_TOKEN\n',
    });
    symlinkSync(join(root, 'real'), join(root, 'link'), 'dir');

    const r = await new LocalCloneBackend([{ repo: 'acme/plain', dir: root }]).search(
      'WALK_TOKEN',
      ['acme/plain'],
    );

    expect(r.skipped).toEqual([]);
    expect(r.hits.map((h) => h.path)).toEqual(['link/a.txt', 'real/a.txt']);
  });

  // 지금은 레포 밖을 가리키는 심링크도 따라간다. 막을지는 후속에서 정하고 여기서는 현재 동작만 고정한다
  it('레포 밖 디렉토리를 가리키는 심링크도 따라간다', async () => {
    const root = scratch();
    const outside = scratch();
    tree(root, { 'in.txt': 'WALK_TOKEN\n' });
    tree(outside, { 'out.txt': 'WALK_TOKEN\n' });
    symlinkSync(outside, join(root, 'ext'), 'dir');

    const r = await new LocalCloneBackend([{ repo: 'acme/plain', dir: root }]).search(
      'WALK_TOKEN',
      ['acme/plain'],
    );

    expect(r.hits.map((h) => h.path)).toEqual(['ext/out.txt', 'in.txt']);
  });

  it('조상을 가리키는 심링크는 따라가지 않아 같은 파일이 한 번만 나온다', async () => {
    const root = scratch();
    tree(root, { 'docs/a.txt': 'WALK_TOKEN\n' });
    symlinkSync(root, join(root, 'docs/loop'), 'dir');

    const r = await new LocalCloneBackend([{ repo: 'acme/plain', dir: root }]).search(
      'WALK_TOKEN',
      ['acme/plain'],
    );

    expect(r.hits.map((h) => h.path)).toEqual(['docs/a.txt']);
  });

  it('없는 디렉토리는 예외 대신 skipped로 알린다', async () => {
    const root = join(tmpdir(), `search-backend-walk-missing-${randomUUID()}`);

    const r = await new LocalCloneBackend([{ repo: 'acme/plain', dir: root }]).search(
      'WALK_TOKEN',
      ['acme/plain'],
    );

    expect(r.hits).toEqual([]);
    expect(r.skipped).toHaveLength(1);
    expect(r.skipped[0]!.repo).toBe('acme/plain');
  });
});
