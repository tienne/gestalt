import { realpathSync } from 'node:fs';
import { relative, isAbsolute, sep } from 'node:path';

/**
 * path가 심링크를 다 푼 실제 위치로 root 안에 있는지 본다. root와 path를 둘 다 여기서 풀어서
 * 부르는 쪽이 root를 미리 풀었는지에 기대지 않는다. 없는 경로는 밖으로 친다
 */
export function isInsideRoot(root: string, path: string): boolean {
  let realRoot: string;
  let realPath: string;
  try {
    realRoot = realpathSync(root);
    realPath = realpathSync(path);
  } catch {
    return false;
  }
  const rel = relative(realRoot, realPath);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
}
