import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isExecutableFile, runCommand, type CommandRunner } from '../command.js';
import { DeviceError } from '../types.js';

/** 프로젝트 파일이 폴더를 통째로 가리키는 형식이라 이보다 낮으면 열지 못한다 */
const MIN_XCODE_MAJOR = 16;
/** 처음 켜는 Xcode는 버전을 답하는 데도 오래 걸린다 */
const PROBE_TIMEOUT_MS = 60_000;
const REMEMBER_MS = 60_000;

export interface Xcode {
  /** 명령에 DEVELOPER_DIR로 넘길 자리 */
  developerDir: string;
  version: string;
  build: string;
}

export interface FindXcodeOptions {
  env?: NodeJS.ProcessEnv;
  run?: CommandRunner;
  /** Xcode 앱을 찾을 폴더 */
  applicationDirs?: readonly string[];
  platform?: NodeJS.Platform;
}

function xcodebuildPath(developerDir: string): string {
  return join(developerDir, 'usr', 'bin', 'xcodebuild');
}

/** 이름에 버전이 붙은 앱도 있고 Xcodes.app처럼 이름만 비슷한 앱도 있어 안에 xcodebuild가 있는지로 가른다 */
function installedDeveloperDirs(applicationDirs: readonly string[]): string[] {
  return applicationDirs
    .flatMap((dir) => {
      try {
        return readdirSync(dir)
          .filter((name) => /^xcode.*\.app$/i.test(name))
          .map((name) => join(dir, name, 'Contents', 'Developer'));
      } catch {
        return [];
      }
    })
    .filter((dir) => isExecutableFile(xcodebuildPath(dir)));
}

/** DEVELOPER_DIR에는 앱 경로를 적어도 된다 */
function toDeveloperDir(path: string): string {
  return /\.app\/?$/.test(path) ? join(path, 'Contents', 'Developer') : path;
}

async function probe(developerDir: string, run: CommandRunner): Promise<Xcode> {
  const result = await run(xcodebuildPath(developerDir), ['-version'], {
    env: { DEVELOPER_DIR: developerDir },
    timeoutMs: PROBE_TIMEOUT_MS,
  });
  const output = `${result.stdout.toString('utf8')}\n${result.stderr}`.trim();
  const version = /^Xcode (\S+)/m.exec(output)?.[1];
  const build = /^Build version (\S+)/m.exec(output)?.[1];
  if (result.code !== 0 || !version || !build) {
    throw new DeviceError(
      'tool_missing',
      `Xcode가 있는데 실행이 안 돼요: ${developerDir}\n${output}`,
    );
  }
  if (parseInt(version, 10) < MIN_XCODE_MAJOR) {
    throw new DeviceError(
      'tool_missing',
      `iOS 러너를 빌드하려면 Xcode ${MIN_XCODE_MAJOR} 이상이 필요해요. ${developerDir}는 ${version}이에요`,
    );
  }
  return { developerDir, version, build };
}

/** 빌드 번호로는 못 가린다. 정식판인 Xcode 16.0도 시험판처럼 소문자로 끝난다(16A242d) */
function isRelease({ developerDir }: Xcode): boolean {
  try {
    const license = readFileSync(
      join(developerDir, '..', 'Resources', 'LicenseInfo.plist'),
      'utf8',
    );
    return /<key>licenseType<\/key>\s*<string>GM<\/string>/.test(license);
  } catch {
    return false;
  }
}

function preferred(a: Xcode, b: Xcode): number {
  return (
    Number(isRelease(b)) - Number(isRelease(a)) ||
    b.version.localeCompare(a.version, 'en', { numeric: true })
  );
}

async function selectedDeveloperDir(run: CommandRunner): Promise<string> {
  const selected = await run('/usr/bin/xcode-select', ['-p']).catch(() => null);
  return selected?.code === 0 ? selected.stdout.toString('utf8').trim() : '';
}

/**
 * 사용자가 정한 DEVELOPER_DIR, xcode-select로 고른 것, 설치된 앱 순서로 찾는다.
 * 명령줄 도구만 골라져 있어도 Xcode 앱이 있으면 그것을 쓴다. 시스템 설정은 바꾸지 않는다.
 */
export async function findXcode(options: FindXcodeOptions = {}): Promise<Xcode> {
  const {
    env = process.env,
    run = runCommand,
    applicationDirs = ['/Applications', join(homedir(), 'Applications')],
    platform = process.platform,
  } = options;
  if (platform !== 'darwin') {
    throw new DeviceError('unsupported', 'iOS 기기는 Xcode를 쓸 수 있는 macOS에서만 다뤄요');
  }

  const requested = env['DEVELOPER_DIR'];
  if (requested) {
    const developerDir = toDeveloperDir(requested);
    if (isExecutableFile(xcodebuildPath(developerDir))) return probe(developerDir, run);
    throw new DeviceError(
      'tool_missing',
      `DEVELOPER_DIR이 가리키는 곳에 Xcode가 없어요: ${requested}`,
    );
  }

  const selectedDir = await selectedDeveloperDir(run);
  if (selectedDir && isExecutableFile(xcodebuildPath(selectedDir))) return probe(selectedDir, run);

  const installed = installedDeveloperDirs(applicationDirs);
  const probed = await Promise.allSettled(installed.map((dir) => probe(dir, run)));
  const usable = probed.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  const [best] = usable.sort(preferred);
  if (best) return best;
  const failed = probed.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
  throw new DeviceError(
    'tool_missing',
    'Xcode를 못 찾았어요. Xcode를 설치하거나 DEVELOPER_DIR로 위치를 알려 주세요',
  );
}

/** 찾은 Xcode를 잠깐 기억한다. 고른 Xcode가 바뀌었으면 다시 찾고 못 찾은 결과는 기억하지 않는다 */
export function rememberXcode(options: FindXcodeOptions = {}): () => Promise<Xcode> {
  let found: { choice: string; xcode: Xcode; until: number } | undefined;
  return async () => {
    const { env = process.env, run = runCommand } = options;
    const choice = env['DEVELOPER_DIR'] || (await selectedDeveloperDir(run));
    if (found?.choice === choice && Date.now() < found.until) return found.xcode;
    const xcode = await findXcode(options);
    found = { choice, xcode, until: Date.now() + REMEMBER_MS };
    return xcode;
  };
}

/** 고른 Xcode에 든 도구를 부른다 */
export async function runXcodeTool(
  xcode: Xcode,
  tool: string,
  args: readonly string[],
  run: CommandRunner = runCommand,
): Promise<string> {
  const result = await run('/usr/bin/xcrun', [tool, ...args], {
    env: { DEVELOPER_DIR: xcode.developerDir },
    timeoutMs: PROBE_TIMEOUT_MS,
  });
  if (result.code === 0) return result.stdout.toString('utf8');
  throw new DeviceError('failed', `${tool} 명령이 실패했어요\n${result.stderr.trim()}`);
}
