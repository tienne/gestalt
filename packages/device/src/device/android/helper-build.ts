import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { isExecutableFile, runCommand, type CommandRunner } from '../command.js';
import {
  compareInstalled,
  listCompanionSources,
  resolveCompanion,
  type InstalledState,
  type NativeCompanion,
} from '../native-companion.js';
import { DeviceError } from '../types.js';
import { readOutput, sdkRootCandidates, type AdbRunner } from './adb.js';

export const HELPER_NAME = 'android-helper';
export const HELPER_PACKAGE = 'io.github.tienne.gestalt.devicehelper';

/** 안내 글이 떠 있는지 알려주는 접근성 API가 여기부터 있다 */
const MIN_SDK = 26;
const TARGET_SDK = 35;
const MIN_BUILD_TOOLS_MAJOR = 30;
const JAVA_LEVEL = '11';

const TOOL_TIMEOUT_MS = 120_000;
const INSTALL_TIMEOUT_MS = 120_000;

const KEY_ALIAS = 'gestalt';
/** 키 파일은 사용자만 읽을 수 있는 캐시에 있다. 비밀번호는 keytool이 꼭 받아서 정해 둔 값이다 */
const KEY_PASSWORD = 'android';
const PRIVATE_DIR_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;

const EXE = process.platform === 'win32' ? '.exe' : '';

export interface AndroidBuildTools {
  buildToolsDir: string;
  androidJar: string;
  javaHome: string;
}

function subdirectories(path: string): string[] {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}

function compareVersions(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

function findBuildTools(sdkRoot: string): string | null {
  const root = join(sdkRoot, 'build-tools');
  const version = subdirectories(root)
    .filter((name) => /^\d+\.\d+\.\d+$/.test(name) && parseInt(name, 10) >= MIN_BUILD_TOOLS_MAJOR)
    .sort(compareVersions)
    .reverse()
    .find((name) => existsSync(join(root, name, 'lib', 'd8.jar')));
  return version ? join(root, version) : null;
}

/** 정식 플랫폼(android-35, android-36.1)을 먼저 쓰고 없을 때만 확장판(android-35-ext15)을 쓴다 */
function findAndroidJar(sdkRoot: string): string | null {
  const root = join(sdkRoot, 'platforms');
  const usable = subdirectories(root)
    .filter((name) => Number(/^android-(\d+)/.exec(name)?.[1]) >= MIN_SDK)
    .filter((name) => existsSync(join(root, name, 'android.jar')))
    .sort(compareVersions)
    .reverse();
  const platform =
    usable.find((name) => /^android-\d+(\.\d+)?$/.test(name)) ??
    usable.find((name) => /^android-\d+(\.\d+)?-ext\d+$/.test(name));
  return platform ? join(root, platform, 'android.jar') : null;
}

async function javaHomeCandidates(env: NodeJS.ProcessEnv, run: CommandRunner): Promise<string[]> {
  const candidates = [env['JAVA_HOME']];
  if (process.platform === 'darwin') {
    const found = await run('/usr/libexec/java_home', ['-v', `${JAVA_LEVEL}+`]).catch(() => null);
    if (found?.code === 0) candidates.push(found.stdout.toString('utf8').trim());
    candidates.push(
      ...['/Applications', join(homedir(), 'Applications')].map((dir) =>
        join(dir, 'Android Studio.app', 'Contents', 'jbr', 'Contents', 'Home'),
      ),
    );
  }
  candidates.push(
    ...(env['PATH'] ?? '')
      .split(delimiter)
      .filter((dir) => dir && isExecutableFile(join(dir, `javac${EXE}`)))
      .map((dir) => dirname(dir)),
  );
  return candidates.filter((path): path is string => Boolean(path));
}

/** 경로만 맞고 실행이 안 되는 자바(버전 관리 도구의 빈 껍데기)가 있어 직접 돌려 보고 고른다 */
async function findJavaHome(env: NodeJS.ProcessEnv, run: CommandRunner): Promise<string | null> {
  for (const home of await javaHomeCandidates(env, run)) {
    const javac = join(home, 'bin', `javac${EXE}`);
    if (!isExecutableFile(javac)) continue;
    const result = await run(javac, ['-version']).catch(() => null);
    const major = /javac (\d+)/.exec(`${result?.stdout.toString('utf8')}${result?.stderr}`)?.[1];
    if (result?.code === 0 && Number(major) >= Number(JAVA_LEVEL)) return home;
  }
  return null;
}

export async function findAndroidBuildTools(
  env: NodeJS.ProcessEnv = process.env,
  run: CommandRunner = runCommand,
): Promise<AndroidBuildTools> {
  const missing = (what: string): DeviceError =>
    new DeviceError('tool_missing', `보조 앱을 빌드하려면 ${what} 필요해요`);

  const sdkRoot = sdkRootCandidates(env).find(findBuildTools);
  const buildToolsDir = sdkRoot && findBuildTools(sdkRoot);
  if (!sdkRoot || !buildToolsDir) {
    throw missing(`Android SDK의 build-tools ${MIN_BUILD_TOOLS_MAJOR} 이상이`);
  }
  const androidJar = findAndroidJar(sdkRoot);
  if (!androidJar) throw missing(`Android SDK의 platforms;android-${MIN_SDK} 이상이`);
  const javaHome = await findJavaHome(env, run);
  if (!javaHome) throw missing(`JDK ${JAVA_LEVEL} 이상이`);
  return { buildToolsDir, androidJar, javaHome };
}

export interface HelperBuildOptions {
  companion?: NativeCompanion;
  env?: NodeJS.ProcessEnv;
  run?: CommandRunner;
}

export function helperApkPath(companion: NativeCompanion): string {
  return join(companion.buildCacheDir, `${companion.name}.apk`);
}

/** 지금 소스를 이 컴퓨터에서 빌드하면 놓이는 자리. 아직 빌드하지 않았으면 파일이 없다 */
export function builtHelperApk(): string {
  return helperApkPath(resolveCompanion(HELPER_NAME));
}

/** 소스가 그대로면 전에 빌드한 것을 다시 쓴다. 산출물과 키는 사용자 캐시에만 생긴다 */
export async function buildAndroidHelper(options: HelperBuildOptions = {}): Promise<string> {
  const {
    companion = resolveCompanion(HELPER_NAME),
    env = process.env,
    run = runCommand,
  } = options;
  const apk = helperApkPath(companion);
  if (existsSync(apk)) return apk;

  const { buildToolsDir, androidJar, javaHome } = await findAndroidBuildTools(env, run);
  const java = join(javaHome, 'bin', `java${EXE}`);
  const step = async (name: string, file: string, args: readonly string[]): Promise<void> => {
    const result = await run(file, args, { timeoutMs: TOOL_TIMEOUT_MS });
    if (result.code === 0) return;
    const output = `${result.stderr}\n${result.stdout.toString('utf8')}`.trim();
    throw new DeviceError('failed', `보조 앱 빌드가 ${name}에서 실패했어요\n${output}`);
  };

  mkdirSync(companion.buildCacheDir, { recursive: true, mode: PRIVATE_DIR_MODE });
  const work = join(companion.buildCacheDir, `build-${randomUUID()}`);
  const [classes, dex] = [join(work, 'classes'), join(work, 'dex')];
  mkdirSync(classes, { recursive: true });
  mkdirSync(dex);
  try {
    const base = join(work, 'base.apk');
    await step('aapt2', join(buildToolsDir, `aapt2${EXE}`), [
      ...['link', '-o', base, '-I', androidJar],
      ...['--manifest', join(companion.sourceDir, 'AndroidManifest.xml')],
      ...['--min-sdk-version', String(MIN_SDK), '--target-sdk-version', String(TARGET_SDK)],
      ...['--version-code', '1', '--version-name', companion.version],
    ]);
    const sources = listCompanionSources(companion.sourceDir)
      .filter((path) => path.endsWith('.java'))
      .map((path) => join(companion.sourceDir, path));
    await step('javac', join(javaHome, 'bin', `javac${EXE}`), [
      ...['-encoding', 'UTF-8', '-source', JAVA_LEVEL, '-target', JAVA_LEVEL, '-Xlint:-options'],
      ...['-classpath', androidJar, '-d', classes, ...sources],
    ]);
    const classFiles = readdirSync(classes, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.class'))
      .map((entry) => join(entry.parentPath, entry.name));
    await step('d8', java, [
      ...['-cp', join(buildToolsDir, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--release'],
      ...['--min-api', String(MIN_SDK), '--lib', androidJar, '--output', dex, ...classFiles],
    ]);
    await step('jar', join(javaHome, 'bin', `jar${EXE}`), [
      ...['--update', '--no-manifest', '--file', base, '-C', dex, 'classes.dex'],
    ]);
    const aligned = join(work, 'aligned.apk');
    await step('zipalign', join(buildToolsDir, `zipalign${EXE}`), ['-p', '4', base, aligned]);

    const keystore = await ensureSigningKey(companion, javaHome, step);
    const signed = join(work, 'signed.apk');
    await step('apksigner', java, [
      ...['-jar', join(buildToolsDir, 'lib', 'apksigner.jar'), 'sign', '--ks', keystore],
      ...['--ks-key-alias', KEY_ALIAS, '--ks-pass', `pass:${KEY_PASSWORD}`],
      ...['--out', signed, aligned],
    ]);
    placeOnce(signed, apk);
    return apk;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * 동시에 돌던 다른 빌드가 먼저 만들었으면 그것을 쓴다.
 * 같은 소스라도 빌드할 때마다 내용이 달라서 덮어쓰면 먼저 깐 기기의 보조 앱과 어긋난다.
 */
function placeOnce(draft: string, target: string): void {
  try {
    linkSync(draft, target);
  } catch (e) {
    if (!existsSync(target)) throw e;
  }
}

async function ensureSigningKey(
  { signingDir }: NativeCompanion,
  javaHome: string,
  step: (name: string, file: string, args: readonly string[]) => Promise<void>,
): Promise<string> {
  const keystore = join(signingDir, 'debug.keystore');
  if (existsSync(keystore)) return keystore;

  mkdirSync(signingDir, { recursive: true, mode: PRIVATE_DIR_MODE });
  const draft = join(signingDir, `${randomUUID()}.keystore`);
  try {
    await step('keytool', join(javaHome, 'bin', `keytool${EXE}`), [
      ...['-genkeypair', '-noprompt', '-keystore', draft, '-storetype', 'PKCS12'],
      ...['-storepass', KEY_PASSWORD, '-keypass', KEY_PASSWORD, '-alias', KEY_ALIAS],
      ...['-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000'],
      ...['-dname', 'CN=Gestalt Device Helper'],
    ]);
    chmodSync(draft, PRIVATE_FILE_MODE);
    placeOnce(draft, keystore);
    return keystore;
  } finally {
    rmSync(draft, { force: true });
  }
}

export const HELPER_STATE_MESSAGE: Record<Exclude<InstalledState, 'current'>, string> = {
  missing: '보조 앱이 안 깔려 있어요',
  outdated: '깔린 보조 앱이 이 컴퓨터에서 빌드한 것과 달라요',
};

/**
 * 깔린 보조 앱이 이 컴퓨터에서 빌드한 파일과 같은지 본다.
 * 패키지 이름과 버전은 다른 앱도 똑같이 적을 수 있어서 파일의 해시로 견준다.
 */
export async function readHelperState(
  adb: AdbRunner,
  deviceId: string,
  apk: string = builtHelperApk(),
): Promise<InstalledState> {
  const script = `for apk in $(pm path ${HELPER_PACKAGE} | cut -d: -f2-); do sha256sum "$apk" || exit 1; done`;
  const result = await adb.run(['-s', deviceId, 'shell', script]);
  const hashes = readOutput(result, '보조 앱이 깔렸는지 보다가').match(/^[0-9a-f]{64}(?= )/gm);
  const expected = existsSync(apk)
    ? createHash('sha256').update(readFileSync(apk)).digest('hex')
    : null;
  return compareInstalled(hashes?.join(' ') ?? null, expected);
}

export async function installAndroidHelper(
  adb: AdbRunner,
  deviceId: string,
  apk: string,
): Promise<void> {
  const install = async (): Promise<string | null> => {
    const result = await adb
      .run(['-s', deviceId, 'install', '-r', apk], { timeoutMs: INSTALL_TIMEOUT_MS })
      .catch((e: unknown) => {
        if (!(e instanceof DeviceError) || e.code !== 'timeout') throw e;
        // 저장 공간이 모자라면 기기가 거절하지 않고 공간을 비우려고 계속 기다린다
        throw new DeviceError(
          'timeout',
          '보조 앱 설치가 안 끝나요. 기기의 저장 공간이 모자라지 않은지, 설치 확인 창이 떠 있지 않은지 봐 주세요',
          { cause: e },
        );
      });
    if (result.code === 0) return null;
    const output = `${result.stderr}\n${result.stdout.toString('utf8')}`;
    const reason = /INSTALL_\w+/.exec(output)?.[0];
    // 설치 거절이 아니면 기기에 닿지 못한 것이라 그 이유로 던진다
    if (!reason) readOutput(result, '보조 앱을 깔다가');
    return reason ?? null;
  };

  let refused = await install();
  if (refused === 'INSTALL_FAILED_UPDATE_INCOMPATIBLE') {
    // 다른 컴퓨터의 키로 서명한 보조 앱이 깔려 있다. 저장하는 데이터가 없어 지우고 다시 깐다
    const removed = await adb.run(['-s', deviceId, 'uninstall', HELPER_PACKAGE]);
    readOutput(removed, '전에 깔린 보조 앱을 지우다가');
    refused = await install();
  }
  if (refused === null) return;
  const hint = refused.includes('USER_RESTRICTED')
    ? '. 개발자 옵션에서 USB로 앱 설치를 허용하고 기기에 뜨는 확인 창을 눌러 주세요'
    : '';
  throw new DeviceError('rejected', `기기가 보조 앱 설치를 거절했어요 (${refused})${hint}`);
}
