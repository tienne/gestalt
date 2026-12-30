import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { gestaltPath } from '#core/core/home.js';
import { packagePath } from '#core/core/package-root.js';

const VERSION_LENGTH = 12;

/** 기기에 까는 네이티브 프로그램 하나. 소스만 배포하고 사용자 컴퓨터에서 빌드한다 */
export interface NativeCompanion {
  name: string;
  sourceDir: string;
  /** 소스 내용으로 만든 값. 소스가 바뀌면 다시 빌드하고 다시 깐다 */
  version: string;
  /** 빌드 산출물을 두는 자리. 버전마다 다르고 패키지 폴더 밖이다 */
  buildCacheDir: string;
  /** 서명 키를 두는 자리. 키가 바뀌면 덮어 깔지 못해 지우고 다시 깔아야 해서 버전이 바뀌어도 같은 자리를 쓴다 */
  signingDir: string;
}

export type InstalledState = 'missing' | 'outdated' | 'current';

export function nativeCacheDir(name: string): string {
  return gestaltPath('cache', 'device', 'native', name);
}

/**
 * 빌드에 들어가는 파일만 본다. 점 파일은 npm이 패키지에 안 싣는 것이 있어서 넣으면
 * 레포에서 돌 때와 설치해서 돌 때 버전이 달라진다. 문서는 빌드 결과에 영향이 없다.
 */
export function listCompanionSources(sourceDir: string): string[] {
  return readdirSync(sourceDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(sourceDir, join(entry.parentPath, entry.name)))
    .filter((path) => !path.split(sep).some((part) => part.startsWith('.')))
    .filter((path) => !path.endsWith('.md'))
    .sort();
}

export function sourceVersion(sourceDir: string): string {
  const hash = createHash('sha256');
  for (const path of listCompanionSources(sourceDir)) {
    const content = readFileSync(join(sourceDir, path));
    hash.update(`${path.split(sep).join('/')}\0${content.length}\0`).update(content);
  }
  return hash.digest('hex').slice(0, VERSION_LENGTH);
}

export function resolveCompanion(
  name: string,
  sourceDir: string = packagePath('packages', 'device', 'native', name),
): NativeCompanion {
  const version = sourceVersion(sourceDir);
  const cacheDir = nativeCacheDir(name);
  return {
    name,
    sourceDir,
    version,
    buildCacheDir: join(cacheDir, version),
    signingDir: join(cacheDir, 'signing'),
  };
}

/** expected가 null이면 견줄 것이 없는 것이라 깔려 있어도 믿지 않는다 */
export function compareInstalled(
  installed: string | null,
  expected: string | null,
): InstalledState {
  if (installed === null) return 'missing';
  return installed === expected ? 'current' : 'outdated';
}
