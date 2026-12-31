import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
} from 'node:fs';
import { isAbsolute, join } from 'node:path';

// 런처가 npm에 주는 제한 시간과 같다. 이보다 최근에 바뀐 폴더는 아직 설치 중일 수 있다.
// 잠금을 안 쓰는 옛 npm은 이 시간으로만 가릴 수 있다.
const SETTLED_MS = 180_000;

// 네이티브 빌드는 안쪽 파일만 바꾸므로 맨 위 폴더의 시각만 보면 설치 중인 것을 놓친다.
const settled = (path, before) => {
  const stat = lstatSync(path);
  if (stat.mtimeMs >= before) return false;
  return (
    !stat.isDirectory() || readdirSync(path).every((name) => settled(join(path, name), before))
  );
};

/**
 * 설치가 중간에 끊겨 node_modules만 남은 npx 캐시를 치운다. 치웠으면 true를 돌려준다.
 * npm exec는 이런 폴더를 설치가 끝난 것으로 보고 없는 package.json을 읽다가 매번 ENOENT로 끝난다.
 * spec은 npm exec의 --package 값과 글자까지 같아야 한다. npm이 그 값으로 폴더 이름을 만든다.
 */
export function clearBrokenNpxCache(cache, spec, now = Date.now()) {
  if (!isAbsolute(cache)) return false;
  const npx = join(cache, '_npx');
  const dir = join(npx, createHash('sha512').update(spec).digest('hex').slice(0, 16));
  const modules = join(dir, 'node_modules');
  const broken = () =>
    existsSync(join(modules, '@tienne/gestalt/package.json')) &&
    !existsSync(join(dir, 'package.json')) &&
    settled(modules, now - SETTLED_MS);

  const lock = join(dir, 'concurrency.lock');
  let locked = false;
  let trash;
  try {
    if (!broken()) return false;
    // npm이 설치하는 동안 잡는 잠금이다. 이미 있으면 다른 npm이 쓰는 중이라 EEXIST로 물러난다.
    mkdirSync(lock);
    locked = true;
    if (!broken()) return false;
    trash = mkdtempSync(join(npx, '.gestalt-broken-'));
    // 지우는 도중의 폴더를 다른 npm이 읽지 않게 옮긴 뒤에 지운다.
    renameSync(modules, join(trash, 'node_modules'));
    rmSync(join(dir, 'package-lock.json'), { force: true });
    return true;
  } catch {
    return false;
  } finally {
    try {
      if (locked) rmdirSync(lock);
      if (trash) rmSync(trash, { recursive: true, force: true });
    } catch {
      // 남은 찌꺼기는 다음 설치를 막지 않는다.
    }
  }
}
