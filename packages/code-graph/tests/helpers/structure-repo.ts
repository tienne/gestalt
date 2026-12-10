import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const roots: string[] = [];

/** 테스트용 임시 레포. 병렬로 돌아도 안 겹치게 고유 경로를 쓴다 */
export function makeTempRepo(files: Record<string, string> = {}): string {
  const root = resolve('.gestalt-test', `structure-${randomUUID()}`);
  mkdirSync(root, { recursive: true });
  roots.push(root);
  writeFiles(root, files);
  return root;
}

export function writeFiles(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    const abs = join(root, path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
}

export function removeFiles(root: string, paths: string[]): void {
  for (const p of paths) rmSync(join(root, p), { force: true });
}

/** 테스트 레포에서 git을 돌린다. CI 러너에는 사용자 정보가 없어서 커밋을 만드는 명령은 이걸 거친다 */
export function git(root: string, args: string[]): string {
  return execFileSync(
    'git',
    [
      '-c',
      'user.email=test@example.com',
      '-c',
      'user.name=test',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd: root, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] },
  );
}

/** git 레포로 만들고 첫 커밋을 남긴다. 커밋 sha를 돌려준다 */
export function initGitRepo(root: string): string {
  git(root, ['init', '-q', '-b', 'main']);
  return commitAll(root, 'init');
}

export function commitAll(root: string, message: string): string {
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '--allow-empty', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']).trim();
}

/** afterEach에서 부른다 */
export function cleanupTempRepos(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}
