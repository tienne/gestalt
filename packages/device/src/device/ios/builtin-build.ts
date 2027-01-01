import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { packagePath, RUNTIME_EXT } from '#core/core/package-root.js';
import { isPlainObject } from '#core/core/json-file.js';
import { isExecutableFile, runCommand, type CommandRunner } from '../command.js';
import { resolveCompanion, sourceVersion, type NativeCompanion } from '../native-companion.js';
import { DeviceError } from '../types.js';

const NAME = 'ios-transport';
const EXECUTABLE = 'gestalt-ios-transport';
const BUILD_TIMEOUT_MS = 15 * 60_000;
const building = new Map<string, Promise<BuiltBuiltinTransport>>();

export interface BuiltBuiltinTransport {
  executable: string;
  version: string;
}

export interface BuiltinBuildOptions {
  sourceDir?: string;
  run?: CommandRunner;
}

/** 현재 소스와 잠금 파일에 맞는 브리지가 캐시에 있는지 읽는다. */
export function findBuiltBuiltinTransport(sourceDir?: string): BuiltBuiltinTransport | null {
  const companion = readCompanion(sourceDir);
  const executable = join(cacheLocation(companion), EXECUTABLE);
  return isTrustedExecutable(executable) ? { executable, version: companion.version } : null;
}

/** 잠금 파일로 브리지를 빌드하고 캐시에 실행 파일 하나를 둔다. */
export async function buildIosBuiltinTransport({
  sourceDir,
  run = runCommand,
}: BuiltinBuildOptions = {}): Promise<BuiltBuiltinTransport> {
  const companion = readCompanion(sourceDir);
  const cacheDir = cacheLocation(companion);
  const executable = join(cacheDir, EXECUTABLE);
  if (isTrustedExecutable(executable)) return { executable, version: companion.version };

  const active = building.get(executable);
  if (active) return active;
  const build = buildBridge(companion, executable, cacheDir, run);
  building.set(executable, build);
  try {
    return await build;
  } finally {
    building.delete(executable);
  }
}

function ownedAndPrivate(path: string, kind: 'directory' | 'file'): boolean {
  try {
    const entry = lstatSync(path);
    const expectedKind = kind === 'directory' ? entry.isDirectory() : entry.isFile();
    const uid = process.getuid?.();
    return expectedKind && (uid === undefined || entry.uid === uid) && (entry.mode & 0o022) === 0;
  } catch {
    return false;
  }
}

function assertTrustedParents(path: string): void {
  const uid = process.getuid?.();
  for (let dir = path; ; dir = resolve(dir, '..')) {
    const entry = lstatSync(dir);
    const trustedOwner = uid === undefined || entry.uid === uid || entry.uid === 0;
    // /tmp처럼 sticky bit가 있는 공용 폴더는 다른 사용자가 기존 하위 폴더를 바꿀 수 없다.
    const replaceable = (entry.mode & 0o022) !== 0 && (entry.mode & 0o1000) === 0;
    if (!entry.isDirectory() || !trustedOwner || replaceable) {
      throw new DeviceError(
        'failed',
        'iOS USB 브리지 캐시의 상위 폴더 소유자와 쓰기 권한을 확인해 주세요',
      );
    }
    if (resolve(dir, '..') === dir) return;
  }
}

function isTrustedExecutable(path: string): boolean {
  return ownedAndPrivate(path, 'file') && isExecutableFile(path);
}

function readCompanion(sourceDir?: string): NativeCompanion {
  try {
    return resolveCompanion(NAME, sourceDir === undefined ? undefined : resolve(sourceDir));
  } catch {
    throw new DeviceError(
      'tool_missing',
      'iOS USB 브리지 소스를 찾을 수 없어요. Gestalt를 다시 설치해 주세요',
    );
  }
}

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === '' || (path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path));
}

function cacheLocation(companion: NativeCompanion): string {
  const source = realpathSync(companion.sourceDir);
  const packageRoot = realpathSync(RUNTIME_EXT === '.ts' ? packagePath() : packagePath('..'));
  function assertOutsidePackage(path: string): void {
    if ([source, packageRoot].some((root) => contains(root, path))) {
      throw new DeviceError(
        'failed',
        'GESTALT_HOME을 Gestalt 설치 폴더와 브리지 소스 밖으로 옮겨 주세요',
      );
    }
  }
  try {
    const cacheDir = resolve(companion.buildCacheDir);
    assertOutsidePackage(cacheDir);
    // 가장 가까운 기존 디렉터리부터 따라가야 심볼릭 링크 안쪽에 빌드 폴더를 만들지 않는다.
    const missing: string[] = [];
    let parent = cacheDir;
    for (;;) {
      try {
        parent = realpathSync(parent);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        missing.unshift(relative(resolve(parent, '..'), parent));
        parent = resolve(parent, '..');
      }
    }
    const canonical = join(parent, ...missing);
    assertOutsidePackage(canonical);
    assertTrustedParents(parent);
    if (missing.length === 0 && !ownedAndPrivate(canonical, 'directory')) {
      throw new DeviceError('failed', 'iOS USB 브리지 캐시의 소유자와 쓰기 권한을 확인해 주세요');
    }
    return canonical;
  } catch (error) {
    if (error instanceof DeviceError) throw error;
    throw new DeviceError(
      'failed',
      'iOS USB 브리지 캐시를 만들지 못했어요. GESTALT_HOME의 쓰기 권한을 확인해 주세요',
    );
  }
}

async function buildBridge(
  companion: NativeCompanion,
  executable: string,
  cacheDir: string,
  run: CommandRunner,
): Promise<BuiltBuiltinTransport> {
  let work: string | undefined;
  try {
    mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    assertTrustedParents(cacheDir);
    if (!ownedAndPrivate(cacheDir, 'directory')) {
      throw new DeviceError('failed', 'iOS USB 브리지 캐시의 소유자와 쓰기 권한을 확인해 주세요');
    }
    work = mkdtempSync(join(cacheDir, 'build-'));
    const target = join(work, 'target');
    const manifest = join(companion.sourceDir, 'Cargo.toml');
    const result = await run(
      'cargo',
      ['build', '--locked', '--release', '--manifest-path', manifest, '--message-format=json'],
      {
        cwd: work,
        env: { CARGO_TARGET_DIR: target, CARGO_BUILD_BUILD_DIR: target },
        timeoutMs: BUILD_TIMEOUT_MS,
      },
    );
    if (result.code !== 0) throw cargoFailure(result.stderr, result.code);

    const binary = cargoExecutable(result.stdout);
    if (
      !binary ||
      !isAbsolute(binary) ||
      !contains(target, realpathSync(binary)) ||
      !lstatSync(binary).isFile() ||
      !isExecutableFile(binary)
    ) {
      throw new DeviceError(
        'failed',
        'Cargo 빌드 결과에서 iOS USB 브리지를 찾지 못했어요. Rust 도구 체인과 Cargo의 빌드 설정을 확인해 주세요',
      );
    }
    if (sourceVersion(companion.sourceDir) !== companion.version) {
      throw new DeviceError(
        'failed',
        '빌드 도중 iOS USB 브리지 소스가 바뀌었어요. 빌드를 다시 실행해 주세요',
      );
    }
    chmodSync(binary, 0o700);
    renameSync(binary, executable);
    return { executable, version: companion.version };
  } catch (error) {
    if (error instanceof DeviceError) {
      if (error.code === 'tool_missing') {
        throw new DeviceError(
          'tool_missing',
          'cargo를 실행하지 못했어요. Rust 도구 체인을 설치하고 cargo가 PATH에 있는지 확인해 주세요',
        );
      }
      if (error.code === 'timeout') {
        throw new DeviceError(
          'timeout',
          'iOS USB 브리지 빌드 시간이 지났어요. 네트워크와 Rust 도구 체인을 확인하고 다시 시도해 주세요',
        );
      }
      throw error;
    }
    throw new DeviceError(
      'failed',
      'iOS USB 브리지를 캐시에 저장하지 못했어요. GESTALT_HOME의 디스크 공간과 쓰기 권한을 확인해 주세요',
    );
  } finally {
    if (work) {
      try {
        rmSync(work, { recursive: true, force: true });
      } catch {
        // 임시 폴더 정리 실패로 설치된 브리지나 Cargo의 실패 원인을 가리지 않는다.
      }
    }
  }
}

function cargoExecutable(stdout: Buffer): string | undefined {
  for (const line of stdout.toString('utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (
      isPlainObject(message) &&
      message['reason'] === 'compiler-artifact' &&
      isPlainObject(message['target']) &&
      message['target']['name'] === EXECUTABLE &&
      typeof message['executable'] === 'string'
    )
      return message['executable'];
  }
  return undefined;
}

function cargoFailure(stderr: string, code: number): DeviceError {
  if (
    /no (?:default )?toolchain|rustc (?:is not supported|\d+\.\d+\.\d+ is not supported)|requires rustc/i.test(
      stderr,
    )
  ) {
    return new DeviceError(
      'failed',
      'Cargo가 필요한 Rust 버전으로 빌드하지 못했어요. Rust 도구 체인을 업데이트해 주세요',
    );
  }
  if (
    /failed to download|failed to get .* as a dependency|failed to fetch|could not resolve host/i.test(
      stderr,
    )
  ) {
    return new DeviceError(
      'failed',
      'Cargo가 빌드 의존성을 받지 못했어요. crates.io 연결을 확인하고 다시 시도해 주세요',
    );
  }
  if (/linker .* not found|xcrun: error|invalid active developer path/i.test(stderr)) {
    return new DeviceError(
      'failed',
      'Cargo가 macOS 컴파일 도구를 찾지 못했어요. Xcode Command Line Tools 설치 상태를 확인해 주세요',
    );
  }
  return new DeviceError(
    'failed',
    `iOS USB 브리지 빌드가 실패했어요 (Cargo 종료 코드 ${code}). Rust 도구 체인을 확인하고 소스 폴더 밖에서 CARGO_TARGET_DIR을 임시 폴더로 지정한 뒤 cargo build --locked --release --manifest-path <Cargo.toml>로 원인을 확인해 주세요`,
  );
}
