import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8' });
}

export interface FixtureRepo {
  root: string;
  /** 파일을 쓴다. 커밋은 하지 않는다 */
  write(path: string, content: string): void;
  /** 지금 작업 트리를 전부 커밋하고 해시를 돌려준다 */
  commit(message?: string): string;
  cleanup(): void;
}

export function createRepo(files: Record<string, string> = {}): FixtureRepo {
  const root = mkdtempSync(join(tmpdir(), 'gestalt-command-trust-'));
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'test');
  git(root, 'config', 'commit.gpgsign', 'false');
  // 사용자 전역 gitignore에 gestalt.json 같은 이름이 있으면 커밋에서 빠진다
  git(root, 'config', 'core.excludesFile', devNull);

  const write = (path: string, content: string): void => {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
  const commit = (message = 'commit'): string => {
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '--allow-empty', '-m', message);
    return git(root, 'rev-parse', 'HEAD').trim();
  };

  for (const [path, content] of Object.entries(files)) write(path, content);
  return { root, write, commit, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** 테스트마다 따로 쓰는 `~/.gestalt` 자리 */
export function createTestHome(): { home: string; cleanup: () => void } {
  const home = resolve('.gestalt-test', `command-trust-${randomUUID()}`);
  mkdirSync(home, { recursive: true });
  return { home, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

export const PNPM_PACKAGE_JSON = JSON.stringify({
  name: 'fixture',
  scripts: { test: 'vitest run', build: 'tsc -p .' },
});
