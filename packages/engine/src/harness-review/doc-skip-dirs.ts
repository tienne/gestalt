import { BASE_SKIP_DIRS } from '#core/utils/walk-files.js';

/** 레포 전체에서 md를 찾을 때 들어가지 않는 디렉토리. 플레이스홀더 풀이와 자기 오염 검사가 같이 쓴다 */
export const DOC_SCAN_SKIP_DIRS: readonly string[] = [
  ...BASE_SKIP_DIRS,
  '.gestalt',
  '.gestalt-test',
  'dist',
];
