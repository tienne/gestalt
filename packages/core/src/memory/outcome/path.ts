import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  GIT_READ_CONFIG,
  isGitTimeout,
  runGit,
  tryGit,
  type GitDeadline,
} from '../../utils/git.js';
import { assertTestWritable } from '../test-write-guard.js';

const OUTCOME_FILENAME = 'outcomes.json';
const MAIN_FOLDER = '.gestalt';
// 잠금 파일과 임시 파일, 깨져서 옮긴 파일까지 함께 뺀다
const EXCLUDE_LINE = `${MAIN_FOLDER}/${OUTCOME_FILENAME}*`;
const GIT_TIMEOUT_MS = 3_000;

/**
 * `dir`이 속한 레포의 기록 파일 경로. 워크트리 어디서 불러도 같은 경로가 나온다.
 *
 * git 공용 디렉토리가 본체 작업 폴더의 `.git`이면 그 폴더의 `.gestalt/outcomes.json`이다.
 * bare 레포나 서브모듈처럼 그렇지 않은 레포는 공용 디렉토리 안의 `gestalt/outcomes.json`이다.
 * 부모에 두면 서브모듈 여럿이 `.git/modules` 아래 한 파일을 같이 쓰고
 * 다른 레포 안에 놓인 bare 레포는 기록이 바깥 레포에 섞이기 때문이다.
 *
 * @returns git 레포가 아니거나 git을 못 부르면 null. `deadline`을 줬는데 그때까지 git이 안 끝나면 던진다
 */
export function outcomeFilePath(dir: string, { deadline }: GitDeadline = {}): string | null {
  const raw = commonDirOf(dir, deadline);
  if (!raw) return null;
  // git은 심링크를 푼 폴더를 기준으로 상대 경로를 준다
  const common = realpathSync(resolve(realpathSync(dir), raw.replace(/\r?\n$/, '')));
  const main = dirname(common);
  return isGitDirOf(main, common)
    ? join(main, MAIN_FOLDER, OUTCOME_FILENAME)
    : join(common, 'gestalt', OUTCOME_FILENAME);
}

function commonDirOf(dir: string, deadline: number | undefined): string | null {
  try {
    return runGit(dir, ['rev-parse', '--git-common-dir'], {
      config: GIT_READ_CONFIG,
      timeout: GIT_TIMEOUT_MS,
      ...(deadline === undefined ? {} : { deadline }),
    });
  } catch (e) {
    if (deadline !== undefined && isGitTimeout(e)) {
      throw new Error(`git이 시간 안에 안 끝나서 기록 파일 자리를 못 찾았어요: ${dir}`, {
        cause: e,
      });
    }
    return null;
  }
}

function isGitDirOf(worktree: string, common: string): boolean {
  const dotGit = join(worktree, '.git');
  return existsSync(dotGit) && realpathSync(dotGit) === common;
}

/**
 * 본체 `.gestalt/` 아래에 두는 기록 파일이 커밋에 섞이지 않게 `.git/info/exclude`에 적는다.
 * 이미 무시되는 파일이거나 git 디렉토리 안에 두는 기록이면 아무것도 안 한다. 쓰기가 실패하면 던진다.
 * `deadline`까지 git이 안 끝나면 무시되지 않는 파일로 보고 적는다
 */
export function excludeOutcomeFile(path: string, limit: GitDeadline = {}): void {
  const folder = dirname(path);
  if (basename(folder) !== MAIN_FOLDER) return;
  const main = dirname(folder);
  const ignored = tryGit(main, ['check-ignore', path], {
    config: GIT_READ_CONFIG,
    timeout: GIT_TIMEOUT_MS,
    ...limit,
  });
  if (ignored) return;

  const excludePath = join(realpathSync(join(main, '.git')), 'info', 'exclude');
  assertTestWritable(excludePath);
  const current = existsSync(excludePath) ? readFileSync(excludePath, 'utf8') : '';
  if (current.split(/\r?\n/).includes(EXCLUDE_LINE)) return;
  mkdirSync(dirname(excludePath), { recursive: true });
  const separator = current && !current.endsWith('\n') ? '\n' : '';
  appendFileSync(excludePath, `${separator}${EXCLUDE_LINE}\n`);
}
