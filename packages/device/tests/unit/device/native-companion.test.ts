import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compareInstalled,
  listCompanionSources,
  resolveCompanion,
  sourceVersion,
} from '#device/device/native-companion.js';

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gestalt-companion-'));
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'Main.java'), 'class Main {}');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe('네이티브 보조 프로그램', () => {
  it('소스가 바뀌면 버전이 바뀐다', () => {
    const before = sourceVersion(dir);
    expect(sourceVersion(dir)).toBe(before);
    writeFileSync(join(dir, 'src', 'Main.java'), 'class Main { }');
    expect(sourceVersion(dir)).not.toBe(before);
  });

  it('패키지에 안 실리는 점 파일과 문서는 버전에 안 넣는다', () => {
    const before = sourceVersion(dir);
    writeFileSync(join(dir, '.gitignore'), '*.apk');
    writeFileSync(join(dir, 'README.md'), '설명');
    expect(sourceVersion(dir)).toBe(before);
    expect(listCompanionSources(dir)).toEqual([join('src', 'Main.java')]);
  });

  it('빌드 산출물은 패키지 폴더 밖 사용자 캐시에 둔다', () => {
    vi.stubEnv('GESTALT_HOME', dir);
    const { buildCacheDir, version } = resolveCompanion('sample', join(dir, 'src'));
    expect(buildCacheDir).toBe(
      join(dir, '.gestalt', 'cache', 'device', 'native', 'sample', version),
    );
  });

  it('깔린 것을 없음, 다른 것, 같은 것으로 가른다', () => {
    expect(compareInstalled(null, 'a')).toBe('missing');
    expect(compareInstalled('b', 'a')).toBe('outdated');
    expect(compareInstalled('a', 'a')).toBe('current');
    expect(compareInstalled('a', null)).toBe('outdated');
  });
});
