import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { runCommand, type CommandRunner } from '../command.js';
import {
  listCompanionSources,
  resolveCompanion,
  type NativeCompanion,
} from '../native-companion.js';
import { DeviceError } from '../types.js';
import {
  deviceSigningArgs,
  simulatorSigningArgs,
  type IosSigningConfig,
} from './signing-config.js';
import { xcodebuildError } from './signing-errors.js';
import type { Xcode } from './xcode.js';

export const RUNNER_NAME = 'ios-runner';
/** 프로젝트의 IPHONEOS_DEPLOYMENT_TARGET과 같다 */
export const MIN_IOS_VERSION = '15.0';

const PROJECT = 'GestaltDeviceRunner.xcodeproj';
const SCHEME = 'GestaltDeviceRunner';
const BUILD_TIMEOUT_MS = 15 * 60_000;
const WORK_PREFIX = 'build-';
/** 도는 중인 빌드는 이 시간을 넘길 수 없다 */
const ABANDONED_AFTER_MS = 4 * BUILD_TIMEOUT_MS;
/** 이 파일들이 다 있어야 러너를 띄울 수 있다 */
const RUNNER_FILES = [
  '.xctestrun',
  join('GestaltDeviceRunner.app', 'GestaltDeviceRunner'),
  join('GestaltDeviceRunnerUITests-Runner.app', 'GestaltDeviceRunnerUITests-Runner'),
];
const PRIVATE_DIR_MODE = 0o700;
const KEY_LENGTH = 12;

/** 실기기용은 서명에 기기 목록이 들어가서 기기마다 따로 빌드한다 */
export type RunnerTarget =
  | { kind: 'simulator' }
  | { kind: 'real'; deviceId: string; signing: IosSigningConfig };

export interface BuiltRunner {
  /** xcodebuild test-without-building에 넘길 파일 */
  xctestrun: string;
  /** 실기기 서명이 끝나는 때. 시뮬레이터용이면 null */
  expiresAt: Date | null;
}

export type RunnerState = 'missing' | 'expired' | 'current';

export const RUNNER_STATE_MESSAGE: Record<Exclude<RunnerState, 'current'>, string> = {
  missing: '지금 소스와 Xcode, 서명 설정으로 빌드한 러너가 없어요',
  expired: '러너의 서명이 만료됐어요',
};

export interface RunnerBuildOptions {
  companion?: NativeCompanion;
  run?: CommandRunner;
  arch?: NodeJS.Architecture;
  now?: () => Date;
}

interface BuildPlan {
  outputDir: string;
  args: string[];
}

function planBuild(
  xcode: Xcode,
  target: RunnerTarget,
  companion: NativeCompanion,
  arch: NodeJS.Architecture,
): BuildPlan {
  if (target.kind === 'simulator') {
    const targetArch = arch === 'arm64' ? 'arm64' : 'x86_64';
    return {
      outputDir: join(companion.buildCacheDir, `simulator-${xcode.build}-${targetArch}`),
      args: [
        ...['-destination', 'generic/platform=iOS Simulator'],
        ...[`ARCHS=${targetArch}`, ...simulatorSigningArgs()],
      ],
    };
  }
  const args = ['-destination', `id=${target.deviceId}`, ...deviceSigningArgs(target.signing)];
  const key = createHash('sha256').update(JSON.stringify(args)).digest('hex').slice(0, KEY_LENGTH);
  return { outputDir: join(companion.buildCacheDir, `device-${xcode.build}-${key}`), args };
}

function filesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

/** 프로파일은 서명된 파일이지만 안에 든 plist는 글자 그대로 들어 있다 */
function profileExpiration(path: string): Date | null {
  const content = readFileSync(path, 'latin1');
  const date = /<key>ExpirationDate<\/key>\s*<date>([^<]+)<\/date>/.exec(content)?.[1];
  return date === undefined ? null : new Date(date);
}

function readBuilt(outputDir: string): BuiltRunner | null {
  const files = filesIn(outputDir);
  const required = RUNNER_FILES.map((name) => files.find((path) => path.endsWith(name)));
  const xctestrun = required[0];
  if (xctestrun === undefined || required.includes(undefined)) return null;
  const [expiresAt = null] = files
    .filter((path) => path.endsWith('.mobileprovision'))
    .flatMap((path) => profileExpiration(path) ?? [])
    .sort((a, b) => a.getTime() - b.getTime());
  return { xctestrun, expiresAt };
}

function stateOf(built: BuiltRunner | null, now: Date): RunnerState {
  if (built === null) return 'missing';
  return built.expiresAt !== null && built.expiresAt <= now ? 'expired' : 'current';
}

/** 지금 소스와 Xcode, 서명 설정으로 빌드해 둔 러너를 찾는다. 빌드하지 않는다 */
export function findBuiltRunner(
  xcode: Xcode,
  target: RunnerTarget,
  options: RunnerBuildOptions = {},
): { state: 'current'; built: BuiltRunner } | { state: Exclude<RunnerState, 'current'> } {
  const {
    companion = resolveCompanion(RUNNER_NAME),
    arch = process.arch,
    now = () => new Date(),
  } = options;
  const built = readBuilt(planBuild(xcode, target, companion, arch).outputDir);
  const state = stateOf(built, now());
  if (built === null || state !== 'current') {
    return { state: state === 'expired' ? 'expired' : 'missing' };
  }
  return { state, built };
}

export function readRunnerState(
  xcode: Xcode,
  target: RunnerTarget,
  options: RunnerBuildOptions = {},
): RunnerState {
  return findBuiltRunner(xcode, target, options).state;
}

/** 빌드하다 꺼지면 작업 폴더가 남는다. 소스가 바뀌면 캐시 폴더도 바뀌므로 예전 소스의 폴더까지 본다 */
function removeAbandonedBuilds(cacheRoot: string, now: Date): void {
  for (const version of readdirSync(cacheRoot, { withFileTypes: true })) {
    if (!version.isDirectory()) continue;
    const dir = join(cacheRoot, version.name);
    for (const name of readdirSync(dir)) {
      if (!name.startsWith(WORK_PREFIX)) continue;
      const startedAt = statSync(join(dir, name), { throwIfNoEntry: false })?.mtimeMs;
      if (startedAt !== undefined && now.getTime() - startedAt > ABANDONED_AFTER_MS) {
        rmSync(join(dir, name), { recursive: true, force: true });
      }
    }
  }
}

/**
 * 빌드해 둔 것이 있으면 다시 쓴다. 서명이 끝났으면 다시 빌드한다.
 * Xcode가 프로젝트 폴더에 파일을 만들고 패키지 폴더에는 못 쓸 수도 있어 소스를 캐시로 옮겨 빌드한다.
 */
export async function buildIosRunner(
  xcode: Xcode,
  target: RunnerTarget,
  options: RunnerBuildOptions = {},
): Promise<BuiltRunner> {
  const {
    companion = resolveCompanion(RUNNER_NAME),
    run = runCommand,
    arch = process.arch,
    now = () => new Date(),
  } = options;
  const { outputDir, args } = planBuild(xcode, target, companion, arch);
  mkdirSync(companion.buildCacheDir, { recursive: true, mode: PRIVATE_DIR_MODE });
  removeAbandonedBuilds(dirname(companion.buildCacheDir), now());
  const existing = readBuilt(outputDir);
  if (existing !== null && stateOf(existing, now()) === 'current') return existing;

  const work = join(companion.buildCacheDir, `${WORK_PREFIX}${randomUUID()}`);
  try {
    const source = join(work, 'source');
    for (const path of listCompanionSources(companion.sourceDir)) {
      const copy = join(source, path);
      mkdirSync(dirname(copy), { recursive: true });
      copyFileSync(join(companion.sourceDir, path), copy);
    }
    const derivedData = join(work, 'derived');
    const result = await run(
      join(xcode.developerDir, 'usr', 'bin', 'xcodebuild'),
      [
        'build-for-testing',
        ...['-project', join(source, PROJECT), '-scheme', SCHEME],
        ...['-derivedDataPath', derivedData, ...args],
      ],
      { env: { DEVELOPER_DIR: xcode.developerDir }, cwd: source, timeoutMs: BUILD_TIMEOUT_MS },
    );
    if (result.code !== 0) {
      throw xcodebuildError(`${result.stdout.toString('utf8')}\n${result.stderr}`);
    }
    // 만료됐거나 파일이 빠진 폴더는 비운다. 그사이 다른 빌드가 놓은 것은 그대로 쓴다
    if (stateOf(readBuilt(outputDir), now()) !== 'current') {
      rmSync(outputDir, { recursive: true, force: true });
    }
    placeOnce(join(derivedData, 'Build', 'Products'), outputDir);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const built = readBuilt(outputDir);
  if (built === null) {
    throw new DeviceError(
      'failed',
      `iOS 러너 빌드가 끝났는데 있어야 할 파일이 없어요: ${RUNNER_FILES.join(', ')}`,
    );
  }
  return built;
}

/** 동시에 돌던 다른 빌드가 먼저 놓았으면 그것을 쓴다. 비어 있지 않은 폴더로는 이름을 못 바꾼다 */
function placeOnce(draft: string, target: string): void {
  try {
    renameSync(draft, target);
  } catch (e) {
    if (!existsSync(target)) throw e;
  }
}
