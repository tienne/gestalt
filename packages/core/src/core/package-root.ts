import { readFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);

/**
 * 배포 패키지(@tienne/gestalt) 루트. 소스로 돌면 레포 루트, 빌드로 돌면 `dist/`다.
 * 이 파일은 `packages/core/src/core/`에 있고 빌드하면 `dist/packages/core/src/core/`로 나가서 두 경우 모두 네 단계 위가 루트다.
 * postbuild가 plugin, schemas, package.json을 `dist/` 아래로 복사해서 두 경우 모두 같은 상대 경로로 자산을 찾는다.
 * 패키지 루트 위치를 가정하는 코드는 이 파일 하나에만 둔다. 패키지를 나누면 여기만 고친다.
 */
export const PACKAGE_ROOT = resolve(dirname(SELF), '..', '..', '..', '..');

/** 이 프로세스가 소스(`.ts`)로 도는지 빌드(`.js`)로 도는지. 같은 패키지의 다른 엔트리 확장자를 고를 때 쓴다 */
export const RUNTIME_EXT = extname(SELF);

/** 패키지 루트 기준 경로 */
export function packagePath(...segments: string[]): string {
  return resolve(PACKAGE_ROOT, ...segments);
}

let cachedVersion: string | undefined;

/** 패키지 package.json의 version */
export function packageVersion(): string {
  cachedVersion ??= (
    JSON.parse(readFileSync(packagePath('package.json'), 'utf-8')) as { version: string }
  ).version;
  return cachedVersion;
}
