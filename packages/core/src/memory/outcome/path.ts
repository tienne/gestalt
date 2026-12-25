import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { GIT_READ_CONFIG, tryGit } from '../../utils/git.js';

const OUTCOME_FILENAME = 'outcomes.json';
const GIT_TIMEOUT_MS = 3_000;

/**
 * `dir`이 속한 레포의 기록 파일 경로. 워크트리 어디서 불러도 같은 경로가 나온다.
 *
 * git 공용 디렉토리의 부모가 본체 작업 폴더면 거기 `.gestalt/outcomes.json`이다. bare 레포와 서브모듈은
 * 공용 디렉토리 안의 `gestalt/outcomes.json`이다. 부모에 두면 서브모듈 여럿이 `.git/modules` 아래 한 파일을 같이 쓴다.
 *
 * @returns git 레포가 아니거나 git을 못 부르면 null
 */
export function outcomeFilePath(dir: string): string | null {
  const raw = tryGit(dir, ['rev-parse', '--git-common-dir'], {
    config: GIT_READ_CONFIG,
    timeout: GIT_TIMEOUT_MS,
  });
  if (!raw) return null;
  const common = realpathSync(resolve(dir, raw.replace(/\r?\n$/, '')));
  const main = dirname(common);
  return existsSync(join(main, '.git'))
    ? join(main, '.gestalt', OUTCOME_FILENAME)
    : join(common, 'gestalt', OUTCOME_FILENAME);
}
