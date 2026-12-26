import { existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, relative, resolve, sep } from 'node:path';
import { isInsideRoot } from '../utils/inside-root.js';

/** 테스트 설정이 `1`로 켠다. 환경 변수라 테스트가 띄운 하위 프로세스도 물려받는다 */
export const TEST_WRITE_GUARD_ENV = 'GESTALT_TEST_WRITE_GUARD';

const TEST_DIR = '.gestalt-test';

/**
 * 테스트에서 실제 기록 파일에 쓰려 하면 던진다. 가드를 안 켰으면 아무것도 안 한다.
 *
 * OS 임시 폴더 아래이거나 경로에 `.gestalt-test`가 든 자리만 통과한다. 예외로 여는 스위치는 두지 않는다.
 * 실제 경로에 써야 하는 테스트가 있으면 임시 경로로 고친다.
 */
export function assertTestWritable(path: string): void {
  if (process.env[TEST_WRITE_GUARD_ENV] !== '1') return;

  const target = resolve(path);
  // 아직 없는 파일이라 있는 조상에서 링크를 푼다. 안 풀면 임시 폴더에 둔 링크로 실제 레포에 쓴다
  let existing = target;
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  if (isInsideRoot(tmpdir(), existing)) return;
  const real = resolve(realpathSync(existing), relative(existing, target));
  if (real.split(sep).includes(TEST_DIR)) return;

  throw new Error(
    `테스트가 실제 기록 파일에 쓰려 했어요: ${path}. 임시 폴더나 ${TEST_DIR} 아래 경로를 쓰세요`,
  );
}
