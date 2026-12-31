import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const NATIVE = 'packages/device/native';
const ARTIFACTS = [
  'android-helper/helper.apk',
  'android-helper/classes.dex',
  'android-helper/debug.keystore',
  'android-helper/build/Main.class',
  'ios-runner/Runner_iphoneos.xctestrun',
  'ios-runner/Runner.mobileprovision',
  'ios-runner/Runner.app/Info.plist',
  'ios-runner/DerivedData/Build/Runner.o',
  'ios-runner/Run.xcresult/Info.plist',
  'ios-runner/GestaltDeviceRunner.xcodeproj/xcuserdata/me.xcuserdatad/state.plist',
];

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort();
}

describe('기기 프로그램 배포 목록', () => {
  // npm은 점 파일을 싣지 않는 것이 있어 소스로 치지 않는다
  const sources = filesUnder(NATIVE).filter((path) => !basename(path).startsWith('.'));
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), `gestalt-pack-${randomUUID()}-`));
    for (const path of ['package.json', '.npmignore', NATIVE]) {
      cpSync(path, join(root, path), { recursive: true });
    }
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  /** dist를 새로 빌드하지 않아도 되게 postbuild에서 네이티브 폴더를 다루는 명령만 돌린다 */
  function copyNative(): void {
    const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    const commands = scripts['postbuild']!.split(' && ').filter(
      (command) => command.startsWith('mkdir') || command.includes(NATIVE),
    );
    execFileSync('sh', ['-ec', commands.join('\n')], { cwd: root });
  }

  function packedFiles(): string[] {
    const output = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const [packed] = JSON.parse(output) as { files: { path: string }[] }[];
    return packed!.files.map(({ path }) => path);
  }

  it('네이티브 소스만 싣고 산출물과 plugin 안 사본은 없다', () => {
    copyNative();
    const prefix = `dist/${NATIVE}/`;
    const packed = packedFiles()
      .filter((path) => path.startsWith(prefix))
      .map((path) => path.slice(prefix.length))
      .sort();
    expect(sources).toContain('README.md');
    expect(packed).toEqual(sources);

    const names = new Set(
      sources.map((path) => basename(path)).filter((name) => name !== 'README.md'),
    );
    expect(filesUnder('plugin').filter((path) => names.has(basename(path)))).toEqual([]);
    expect(existsSync('plugin/native')).toBe(false);
  });

  it('소스 폴더에 산출물이 생겨도 싣지 않는다', () => {
    for (const path of ARTIFACTS) {
      const target = join(root, NATIVE, path);
      mkdirSync(join(target, '..'), { recursive: true });
      writeFileSync(target, 'x');
    }
    copyNative();
    const packed = packedFiles();
    expect(packed.length).toBeGreaterThan(0);
    for (const path of ARTIFACTS) {
      expect(packed.some((file) => file.endsWith(`/${path}`))).toBe(false);
    }
  });
});
