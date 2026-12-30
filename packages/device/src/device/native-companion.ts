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
  /** 빌드 산출물과 서명 키를 두는 자리. 패키지 폴더 밖이다 */
  buildCacheDir: string;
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
  return { name, sourceDir, version, buildCacheDir: join(nativeCacheDir(name), version) };
}

export function compareInstalled(installed: string | null, expected: string): InstalledState {
  if (installed === null) return 'missing';
  return installed === expected ? 'current' : 'outdated';
}
