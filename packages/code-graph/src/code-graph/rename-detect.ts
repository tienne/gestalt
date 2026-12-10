import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/** 큰 이동 커밋의 name-status 출력도 받도록 넉넉히 잡는다 */
const GIT_DIFF_MAX_BUFFER = 64 * 2 ** 20;

/** git이 이름 바뀜으로 본 파일 하나. 경로는 부르는 쪽이 넘긴 기준(상대 또는 절대)을 따른다 */
export interface RenameRecord {
  oldPath: string;
  newPath: string;
  /** git이 매긴 내용 유사도. 0~100 */
  similarity: number;
}

/** git diff 한 번으로 읽은 변경. 이름 바뀐 파일은 files에 새 경로 하나로만 들어간다 */
export interface GitChangeSet {
  files: string[];
  renames: RenameRecord[];
}

/**
 * `git diff --name-status -z -M` 출력을 읽는다.
 *
 * -z라 경로에 공백이나 탭이 있어도 갈리지 않는다. R과 C 줄은 경로를 둘 싣는데
 * 복사(C)는 원본이 그대로 남아 있으므로 새 경로만 변경으로 본다.
 */
export function parseNameStatus(output: string): GitChangeSet {
  const parts = output.split('\0');
  const files: string[] = [];
  const renames: RenameRecord[] = [];
  let i = 0;
  while (i < parts.length) {
    const status = parts[i]!;
    i += 1;
    if (status === '') continue;
    const code = status[0]!;
    if (code === 'R' || code === 'C') {
      const oldPath = parts[i];
      const newPath = parts[i + 1];
      i += 2;
      if (!oldPath || !newPath) break;
      files.push(newPath);
      if (code === 'R') {
        const similarity = Number.parseInt(status.slice(1), 10);
        renames.push({
          oldPath,
          newPath,
          similarity: Number.isNaN(similarity) ? 100 : similarity,
        });
      }
      continue;
    }
    const path = parts[i];
    i += 1;
    if (path) files.push(path);
  }
  return { files, renames };
}

/**
 * git diff로 바뀐 파일과 이름 바뀜을 함께 읽어 repoRoot 기준 절대 경로로 돌려준다.
 * git이 없거나 레포가 아니면 빈 결과다.
 */
export function gitChangeSet(repoRoot: string, diffArgs: string[]): GitChangeSet {
  let output: string;
  try {
    output = execFileSync('git', ['diff', '--name-status', '-z', '-M', ...diffArgs, '--'], {
      cwd: repoRoot,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: GIT_DIFF_MAX_BUFFER,
    });
  } catch {
    return { files: [], renames: [] };
  }
  const parsed = parseNameStatus(output);
  return {
    files: parsed.files.map((f) => resolve(repoRoot, f)),
    renames: parsed.renames.map((r) => ({
      ...r,
      oldPath: resolve(repoRoot, r.oldPath),
      newPath: resolve(repoRoot, r.newPath),
    })),
  };
}
