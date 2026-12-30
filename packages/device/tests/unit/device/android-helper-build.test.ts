import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildAndroidHelper,
  findAndroidBuildTools,
  installAndroidHelper,
} from '#device/device/android/helper-build.js';
import type { CommandRunner } from '#device/device/command.js';
import { resolveCompanion } from '#device/device/native-companion.js';
import { DeviceError } from '#device/device/types.js';
import { FakeAdb } from './fake-adb.js';

const OK = { stdout: Buffer.from('javac 21.0.1'), stderr: '', code: 0 };

describe('Android 보조 앱 빌드', () => {
  let dir: string;
  let env: NodeJS.ProcessEnv;
  let commands: string[];

  function executable(path: string): void {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '', { mode: 0o755 });
  }

  /** 도구가 만들 파일을 대신 만든다 */
  const run: CommandRunner = async (file, args) => {
    commands.push([file, ...args].join(' '));
    if (args.includes('sign')) writeFileSync(args[args.indexOf('--out') + 1]!, 'signed');
    if (args.includes('-genkeypair')) writeFileSync(args[args.indexOf('-keystore') + 1]!, 'key');
    return OK;
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), `gestalt-helper-build-${randomUUID()}-`));
    vi.stubEnv('GESTALT_HOME', join(dir, 'home'));
    commands = [];
    const sdk = join(dir, 'sdk');
    for (const version of ['9.0.0', '34.0.0', '35.0.1', '36.0.0-rc1']) {
      executable(join(sdk, 'build-tools', version, 'lib', 'd8.jar'));
    }
    for (const platform of ['android-9', 'android-35', 'android-35-ext14']) {
      executable(join(sdk, 'platforms', platform, 'android.jar'));
    }
    executable(join(dir, 'jdk', 'bin', 'javac'));
    env = { ANDROID_HOME: sdk, JAVA_HOME: join(dir, 'jdk') };
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  function companion() {
    const sourceDir = join(dir, 'source');
    mkdirSync(sourceDir, { recursive: true });
    writeFileSync(join(sourceDir, 'Main.java'), 'class Main {}');
    return resolveCompanion('android-helper', sourceDir);
  }

  it('정식 버전 중 가장 새 도구를 고른다', async () => {
    const tools = await findAndroidBuildTools(env, run);
    expect(tools.buildToolsDir).toBe(join(dir, 'sdk', 'build-tools', '35.0.1'));
    expect(tools.androidJar).toBe(join(dir, 'sdk', 'platforms', 'android-35', 'android.jar'));
  });

  it.each([
    [['android-35', 'android-36.1', 'android-37-ext20'], 'android-36.1'],
    [['android-25', 'android-35-ext15'], 'android-35-ext15'],
  ])('플랫폼이 %j이면 %s을 쓴다', async (platforms, expected) => {
    const root = join(dir, 'sdk', 'platforms');
    rmSync(root, { recursive: true });
    for (const platform of platforms) executable(join(root, platform, 'android.jar'));
    expect((await findAndroidBuildTools(env, run)).androidJar).toBe(
      join(root, expected, 'android.jar'),
    );
  });

  it('쓸 수 있는 플랫폼이 없으면 무엇이 필요한지 알린다', async () => {
    const root = join(dir, 'sdk', 'platforms');
    rmSync(root, { recursive: true });
    executable(join(root, 'android-25', 'android.jar'));
    await expect(findAndroidBuildTools(env, run)).rejects.toMatchObject({
      code: 'tool_missing',
      message: expect.stringContaining('platforms;android-26'),
    });
  });

  it('산출물과 키를 사용자 캐시에만 두고 같은 소스면 다시 빌드하지 않는다', async () => {
    const target = companion();
    const apk = await buildAndroidHelper({ companion: target, env, run });

    const cache = join(dir, 'home');
    expect(apk.startsWith(cache)).toBe(true);
    const keystore = /--ks (\S+)/.exec(commands.find((c) => c.includes(' sign '))!)![1]!;
    expect(keystore.startsWith(cache)).toBe(true);
    expect(statSync(keystore).mode & 0o777).toBe(0o600);
    expect(existsSync(join(target.sourceDir, 'Main.class'))).toBe(false);

    const ran = commands.length;
    expect(await buildAndroidHelper({ companion: target, env, run })).toBe(apk);
    expect(commands).toHaveLength(ran);
  });

  it('빌드가 겹쳐도 먼저 만든 apk를 덮지 않는다', async () => {
    const target = companion();
    let signed = 0;
    const waiting: (() => void)[] = [];
    // 둘 다 서명 단계에 들어온 뒤에 하나씩 끝낸다
    const gated: CommandRunner = async (file, args, options) => {
      const result = await run(file, args, options);
      if (args.includes('sign')) {
        writeFileSync(args[args.indexOf('--out') + 1]!, `빌드 ${++signed}`);
        await new Promise<void>((resolve) => waiting.push(resolve));
      }
      return result;
    };
    const build = () => buildAndroidHelper({ companion: target, env, run: gated });
    const builds = [build(), build()];
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[0]!();
    const apk = await Promise.race(builds);
    const first = readFileSync(apk, 'utf8');
    waiting[1]!();
    expect(await Promise.all(builds)).toEqual([apk, apk]);
    expect(readFileSync(apk, 'utf8')).toBe(first);
  });

  it('도구가 실패하면 어느 단계인지 알리고 반쪽 산출물을 남기지 않는다', async () => {
    const target = companion();
    const failing: CommandRunner = async (file, args, options) =>
      args.includes('-classpath')
        ? { stdout: Buffer.from(''), stderr: 'Main.java:1: error', code: 1 }
        : run(file, args, options);
    await expect(buildAndroidHelper({ companion: target, env, run: failing })).rejects.toThrow(
      /javac에서 실패했어요\nMain\.java:1: error/,
    );
    expect(readdirSync(target.buildCacheDir)).toEqual([]);
  });

  it('서명하다 실패해도 서명 안 된 apk를 남기지 않는다', async () => {
    const target = companion();
    const failing: CommandRunner = async (file, args, options) => {
      const result = await run(file, args, options);
      return args.includes('sign') ? { ...result, stderr: 'keystore error', code: 1 } : result;
    };
    await expect(buildAndroidHelper({ companion: target, env, run: failing })).rejects.toThrow(
      'apksigner에서 실패했어요',
    );
    expect(readdirSync(target.buildCacheDir)).toEqual([]);
  });
});

describe('Android 보조 앱 설치', () => {
  it('다른 키로 서명한 보조 앱이 있으면 그것만 지우고 다시 깐다', async () => {
    let installs = 0;
    const adb = new FakeAdb([
      [
        / install /,
        () =>
          ++installs === 1
            ? { code: 1, stderr: 'Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: ...]' }
            : {},
      ],
    ]);
    await installAndroidHelper(adb, 'S1', '/cache/helper.apk');
    expect(adb.commands).toEqual([
      '-s S1 install -r /cache/helper.apk',
      '-s S1 uninstall io.github.tienne.gestalt.devicehelper',
      '-s S1 install -r /cache/helper.apk',
    ]);
  });

  it('기기가 설치를 막으면 이유와 함께 알리고 지우지 않는다', async () => {
    const adb = new FakeAdb([
      [/ install /, { code: 1, stderr: 'Failure [INSTALL_FAILED_USER_RESTRICTED: ...]' }],
    ]);
    await expect(installAndroidHelper(adb, 'S1', 'x.apk')).rejects.toThrow('USB로 앱 설치를 허용');
    expect(adb.commands).toHaveLength(1);
  });

  it('설치가 안 끝나면 기기에서 볼 것을 알린다', async () => {
    const adb = new FakeAdb([
      [
        / install /,
        () => {
          throw new DeviceError('timeout', 'adb 명령이 안 끝났어요');
        },
      ],
    ]);
    await expect(installAndroidHelper(adb, 'S1', 'x.apk')).rejects.toMatchObject({
      code: 'timeout',
      message: expect.stringContaining('저장 공간'),
    });
  });
});
