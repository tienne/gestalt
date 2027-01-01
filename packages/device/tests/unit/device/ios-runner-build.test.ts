import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packagePath } from '#core/core/package-root.js';
import type { CommandOptions, CommandResult, CommandRunner } from '#device/device/command.js';
import { iosDoctorSteps, runDoctor } from '#device/device/doctor.js';
import { listRealDevices, listSimulators } from '#device/device/ios/devices.js';
import {
  buildIosRunner,
  MIN_IOS_VERSION,
  readRunnerState,
  RUNNER_NAME,
  type RunnerTarget,
} from '#device/device/ios/runner-build.js';
import {
  RUNNER_METHODS,
  RUNNER_PORT_VARIABLE,
  RUNNER_READY_KEY,
  RUNNER_TOKEN_VARIABLE,
} from '#device/device/ios/runner-protocol.js';
import { deviceSettingsPath } from '#device/device/ios/signing-config.js';
import { findXcode, rememberXcode, type Xcode } from '#device/device/ios/xcode.js';
import { PROTOCOL_VERSION, REMOTE_ERROR_CODES } from '#device/device/local-transport.js';
import { resolveCompanion } from '#device/device/native-companion.js';
import { iosSetupSteps, runSetup } from '#device/device/setup.js';
import type { StepTarget } from '#device/device/steps.js';

const TEAM = 'TEAM'.padEnd(10, '0');
const SIMULATOR_16 = '00000000-0000-0000-0000-000000000016';
const SIMULATOR_27 = '00000000-0000-0000-0000-000000000027';
const PHONE = '00000000-000000000000PHONE';
const OLD_PHONE = '00000000-0000000OLD0PHONE';
const COMMAND_LINE_TOOLS = '/Library/Developer/CommandLineTools';

interface Call {
  file: string;
  args: readonly string[];
  options: CommandOptions;
}

type Reply = Partial<{ stdout: string; stderr: string; code: number }>;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), `gestalt-ios-runner-${randomUUID()}-`));
  vi.stubEnv('GESTALT_HOME', join(dir, 'home'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function write(path: string, content = ''): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** 앱 폴더에 Xcode를 놓고 DEVELOPER_DIR로 쓸 경로를 돌려준다 */
function placeXcode(name: string, licenseType = 'GM'): string {
  const contents = join(dir, 'apps', name, 'Contents');
  const developerDir = join(contents, 'Developer');
  const xcodebuild = join(developerDir, 'usr', 'bin', 'xcodebuild');
  write(xcodebuild);
  chmodSync(xcodebuild, 0o755);
  const license = `<plist><dict>\n<key>licenseType</key>\n\t<string>${licenseType}</string></dict></plist>`;
  write(join(contents, 'Resources', 'LicenseInfo.plist'), license);
  return developerDir;
}

function fakeRunner(reply: (call: Call) => Reply): { run: CommandRunner; calls: Call[] } {
  const calls: Call[] = [];
  const run: CommandRunner = async (file, args, options = {}): Promise<CommandResult> => {
    const call = { file, args, options };
    calls.push(call);
    const { stdout = '', stderr = '', code = 0 } = reply(call);
    return { stdout: Buffer.from(stdout), stderr, code };
  };
  return { run, calls };
}

describe('Xcode 찾기', () => {
  /** 앱 이름에 적힌 버전과 빌드 번호로 답한다 */
  function search(
    selected: string,
    env: NodeJS.ProcessEnv = {},
    versions = new Map<string, string>(),
  ) {
    const { run, calls } = fakeRunner(({ file, options }) => {
      if (file.endsWith('xcode-select')) return { stdout: `${selected}\n` };
      const [version, build] = versions.get(options.env!['DEVELOPER_DIR']!)!.split(' ');
      return { stdout: `Xcode ${version}\nBuild version ${build}\n` };
    });
    const found = findXcode({ env, run, applicationDirs: [join(dir, 'apps')], platform: 'darwin' });
    return { found, calls };
  }

  it('명령줄 도구만 골라져 있어도 이름에 버전이 붙은 Xcode를 찾는다', async () => {
    const xcode = placeXcode('Xcode-27.1.0.app');
    mkdirSync(join(dir, 'apps', 'Xcodes.app', 'Contents'), { recursive: true });
    const { found } = search(COMMAND_LINE_TOOLS, {}, new Map([[xcode, '27.1 27A1']]));
    expect(await found).toEqual({ developerDir: xcode, version: '27.1', build: '27A1' });
  });

  it('여럿이면 정식판 가운데 가장 높은 버전을 고른다', async () => {
    const versions = new Map([
      [placeXcode('Xcode.app'), '26.10 26K1'],
      [placeXcode('Xcode-26.9.app'), '26.9 26J1'],
      [placeXcode('Xcode-beta.app', 'Beta'), '27.0 27A5209h'],
    ]);
    const { found } = search(COMMAND_LINE_TOOLS, {}, versions);
    expect(await found).toMatchObject({ version: '26.10' });
  });

  it.each([
    ['16.2 16C5032a', '16.1 16B40', 'GM', '16.2'],
    ['16.0 16A242d', '27.0 27A5209h', 'Beta', '16.0'],
  ])('빌드 번호가 소문자로 끝나도 정식판이면 고른다(%s)', async (release, other, type, version) => {
    const versions = new Map([
      [placeXcode('Xcode.app'), release],
      [placeXcode('Xcode-other.app', type), other],
    ]);
    const { found } = search(COMMAND_LINE_TOOLS, {}, versions);
    expect(await found).toMatchObject({ version });
  });

  it('정식판인지 알 수 없으면 정식판보다 뒤에 둔다', async () => {
    const unknown = placeXcode('Xcode-27.app');
    rmSync(join(unknown, '..', 'Resources'), { recursive: true });
    const versions = new Map([
      [unknown, '27.0 27A1'],
      [placeXcode('Xcode-26.app'), '26.0 26A1'],
    ]);
    const { found } = search(COMMAND_LINE_TOOLS, {}, versions);
    expect(await found).toMatchObject({ version: '26.0' });
  });

  it('찾은 Xcode를 1분 동안 기억하고 고른 것이 바뀌면 바로 다시 찾는다', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const old = placeXcode('Xcode-26.app');
    const next = placeXcode('Xcode-27.app');
    let selected = old;
    const { run, calls } = fakeRunner(({ file, options }) => {
      if (file.endsWith('xcode-select')) return { stdout: `${selected}\n` };
      const version = options.env!['DEVELOPER_DIR'] === old ? '26.0' : '27.0';
      return { stdout: `Xcode ${version}\nBuild version A1\n` };
    });
    const probes = () => calls.filter(({ file }) => file.endsWith('xcodebuild')).length;
    try {
      const find = rememberXcode({ env: {}, run, platform: 'darwin' });
      await find();
      expect(await find()).toMatchObject({ version: '26.0' });
      expect(probes()).toBe(1);
      selected = next;
      expect(await find()).toMatchObject({ version: '27.0' });
      expect(probes()).toBe(2);
      vi.advanceTimersByTime(60_000);
      await find();
      expect(probes()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('못 찾은 결과는 기억하지 않는다', async () => {
    const { run } = fakeRunner(({ file }) =>
      file.endsWith('xcode-select') ? { code: 2 } : { stdout: 'Xcode 27.0\nBuild version A1\n' },
    );
    const applicationDirs = [join(dir, 'apps')];
    const find = rememberXcode({ env: {}, run, applicationDirs, platform: 'darwin' });
    await expect(find()).rejects.toMatchObject({ code: 'tool_missing' });
    placeXcode('Xcode.app');
    expect(await find()).toMatchObject({ version: '27.0' });
  });

  it('하나가 실행이 안 돼도 나머지에서 고른다', async () => {
    const broken = placeXcode('Xcode-beta.app');
    const working = placeXcode('Xcode.app');
    const { run } = fakeRunner(({ file, options }) => {
      if (file.endsWith('xcode-select')) return { stdout: COMMAND_LINE_TOOLS };
      if (options.env!['DEVELOPER_DIR'] === broken) return { code: 69 };
      return { stdout: 'Xcode 26.0\nBuild version 26A1\n' };
    });
    const applicationDirs = [join(dir, 'apps')];
    const found = await findXcode({ env: {}, run, applicationDirs, platform: 'darwin' });
    expect(found.developerDir).toBe(working);
  });

  it('xcode-select로 고른 Xcode가 있으면 더 높은 버전이 있어도 그것을 쓴다', async () => {
    const selected = placeXcode('Xcode-26.app');
    placeXcode('Xcode-27.app');
    const { found } = search(selected, {}, new Map([[selected, '26.0 26A1']]));
    expect(await found).toMatchObject({ developerDir: selected });
  });

  it.each(['', '/Contents/Developer'])(
    '사용자가 준 DEVELOPER_DIR(%s)을 먼저 따른다',
    async (suffix) => {
      const requested = placeXcode('Xcode-26.app');
      const env = { DEVELOPER_DIR: join(dir, 'apps', 'Xcode-26.app') + suffix };
      const { found, calls } = search(
        placeXcode('Xcode.app'),
        env,
        new Map([[requested, '26.0 26A1']]),
      );
      expect(await found).toMatchObject({ developerDir: requested });
      expect(calls.some(({ file }) => file.endsWith('xcode-select'))).toBe(false);
    },
  );

  it('DEVELOPER_DIR이 틀리면 다른 Xcode로 넘어가지 않고 알린다', async () => {
    placeXcode('Xcode.app');
    const { found } = search(COMMAND_LINE_TOOLS, { DEVELOPER_DIR: '/nowhere' });
    await expect(found).rejects.toMatchObject({
      code: 'tool_missing',
      message: expect.stringContaining('/nowhere'),
    });
  });

  it('Xcode가 있는데 실행이 안 되면 없다고 하지 않고 이유를 보여준다', async () => {
    placeXcode('Xcode.app');
    const { run } = fakeRunner(({ file }) =>
      file.endsWith('xcode-select')
        ? { stdout: COMMAND_LINE_TOOLS }
        : { code: 69, stderr: '사용권에 동의하지 않았어요' },
    );
    const found = findXcode({
      env: {},
      run,
      applicationDirs: [join(dir, 'apps')],
      platform: 'darwin',
    });
    await expect(found).rejects.toMatchObject({
      code: 'tool_missing',
      message: expect.stringMatching(/Xcode가 있는데[\s\S]*사용권/),
    });
  });

  it('프로젝트를 못 여는 낮은 버전이면 필요한 버전을 알린다', async () => {
    const old = placeXcode('Xcode.app');
    const { found } = search(old, {}, new Map([[old, '15.4 15F31d']]));
    await expect(found).rejects.toMatchObject({ message: expect.stringContaining('16 이상') });
  });

  it('하나도 없으면 찾는 방법을, macOS가 아니면 못 쓴다고 알린다', async () => {
    await expect(search(COMMAND_LINE_TOOLS).found).rejects.toMatchObject({
      code: 'tool_missing',
      message: expect.stringContaining('DEVELOPER_DIR'),
    });
    await expect(findXcode({ platform: 'linux' })).rejects.toMatchObject({ code: 'unsupported' });
  });
});

const SIMCTL_DEVICES = {
  devices: {
    'com.apple.CoreSimulator.SimRuntime.iOS-16-4': [
      { udid: SIMULATOR_16, name: 'iPhone 14', state: 'Booted', isAvailable: false },
    ],
    'com.apple.CoreSimulator.SimRuntime.iOS-27-0': [
      { udid: SIMULATOR_27, name: 'iPhone 18 Pro', state: 'Shutdown', isAvailable: true },
    ],
    'com.apple.CoreSimulator.SimRuntime.watchOS-27-0': [
      { udid: 'WATCH', name: 'Watch', state: 'Booted', isAvailable: true },
    ],
  },
};

function realDevice(overrides: Record<string, Record<string, unknown>> = {}) {
  return {
    hardwareProperties: {
      udid: PHONE,
      platform: 'iOS',
      reality: 'physical',
      ...overrides['hardwareProperties'],
    },
    deviceProperties: {
      name: '시험용 폰',
      osVersionNumber: '26.1',
      developerModeStatus: 'enabled',
      ...overrides['deviceProperties'],
    },
    connectionProperties: {
      pairingState: 'paired',
      tunnelState: 'disconnected',
      ...overrides['connectionProperties'],
    },
  };
}

/** Xcode 27.1의 devicectl은 시뮬레이터도 꺼졌는지와 상관없이 이렇게 돌려준다 */
function simulatorInDevicectl(udid: string) {
  return realDevice({
    hardwareProperties: { udid, reality: 'simulated' },
    connectionProperties: { transportType: 'sameMachine' },
  });
}

describe('기기 목록', () => {
  const xcode: Xcode = {
    developerDir: '/X.app/Contents/Developer',
    version: '27.1',
    build: '27A1',
  };

  it('쓸 수 있는 iOS 시뮬레이터만 고르고 켜졌는지 구분한다', async () => {
    const { run, calls } = fakeRunner(() => ({ stdout: JSON.stringify(SIMCTL_DEVICES) }));
    expect(await listSimulators(xcode, run)).toEqual([
      {
        id: SIMULATOR_27,
        platform: 'ios',
        kind: 'simulator',
        osVersion: '27.0',
        name: 'iPhone 18 Pro',
        state: 'unavailable',
        stateDetail: expect.any(String),
      },
    ]);
    expect(calls[0]!.options.env).toEqual({ DEVELOPER_DIR: xcode.developerDir });
  });

  it.each(['{', '[]', '{}', '{"devices":[]}'])(
    'simctl 출력의 형식이 다르면(%s) 기기가 없다고 하지 않고 알린다',
    async (stdout) => {
      const { run } = fakeRunner(() => ({ stdout }));
      await expect(listSimulators(xcode, run)).rejects.toMatchObject({
        code: 'failed',
        message: expect.stringContaining('simctl'),
      });
    },
  );

  it.each(['{', '{}', '{"result":{}}', '{"result":{"devices":{}}}'])(
    'devicectl 출력의 형식이 다르면(%s) 기기가 없다고 하지 않고 알린다',
    async (output) => {
      const { run } = fakeRunner(({ args }) => {
        writeFileSync(args.at(-1)!, output);
        return {};
      });
      await expect(listRealDevices(xcode, run)).rejects.toMatchObject({
        code: 'failed',
        message: expect.stringContaining('devicectl'),
      });
    },
  );

  it.each([
    ['바로 쓸 수 있으면 ready다', {}, 'ready', undefined],
    [
      '짝짓지 않았으면 신뢰하라고 안내한다',
      { connectionProperties: { pairingState: 'unpaired' } },
      'unavailable',
      '신뢰',
    ],
    [
      '연결이 안 되면 연결하라고 안내한다',
      { connectionProperties: { tunnelState: 'unavailable' } },
      'unavailable',
      '연결',
    ],
    [
      'Wi-Fi로만 이어져 있으면 케이블로 연결하라고 안내한다',
      { connectionProperties: { transportType: 'localNetwork', tunnelState: 'connected' } },
      'unavailable',
      '케이블',
    ],
    [
      '개발자 모드가 꺼져 있으면 켜라고 안내한다',
      { deviceProperties: { developerModeStatus: 'disabled' } },
      'unavailable',
      '개발자 모드',
    ],
  ])('실기기가 %s', async (_name, overrides, state, detail) => {
    const { run } = fakeRunner(({ args }) => {
      const watch = { hardwareProperties: { udid: 'WATCH', platform: 'watchOS' } };
      const devices = [realDevice(overrides), watch];
      writeFileSync(args.at(-1)!, JSON.stringify({ result: { devices } }));
      return {};
    });
    const devices = await listRealDevices(xcode, run);
    expect(devices).toMatchObject([{ id: PHONE, kind: 'real', osVersion: '26.1', state }]);
    if (detail) expect(devices[0]!.stateDetail).toContain(detail);
  });

  it('devicectl이 함께 돌려준 시뮬레이터는 빼고 reality가 없는 실기기는 남긴다', async () => {
    const disconnected = realDevice({
      hardwareProperties: { udid: OLD_PHONE, reality: undefined },
      connectionProperties: { tunnelState: 'unavailable' },
    });
    const { run } = fakeRunner(({ args }) => {
      const devices = [simulatorInDevicectl(SIMULATOR_27), realDevice(), disconnected];
      writeFileSync(args.at(-1)!, JSON.stringify({ result: { devices } }));
      return {};
    });
    expect(await listRealDevices(xcode, run)).toMatchObject([
      { id: PHONE, kind: 'real', state: 'ready' },
      { id: OLD_PHONE, state: 'unavailable', stateDetail: expect.stringContaining('연결') },
    ]);
  });
});

const EXPIRED = '2020-01-01T00:00:00Z';
const VALID = '2999-01-01T00:00:00Z';

function argAfter(args: readonly string[], name: string): string {
  return args[args.indexOf(name) + 1]!;
}

/** xcodebuild가 놓는 자리에 러너를 놓는다 */
function produceRunner({ args }: Call, expiration?: string): void {
  const products = join(argAfter(args, '-derivedDataPath'), 'Build', 'Products');
  write(join(products, 'GestaltDeviceRunner.xctestrun'), randomUUID());
  write(join(products, 'Release', 'GestaltDeviceRunner.app', 'GestaltDeviceRunner'));
  const app = join(products, 'Release', 'GestaltDeviceRunnerUITests-Runner.app');
  write(join(app, 'GestaltDeviceRunnerUITests-Runner'));
  if (expiration) {
    write(
      join(app, 'embedded.mobileprovision'),
      `\x30\x82<plist><key>ExpirationDate</key>\n\t<date>${expiration}</date></plist>\x00`,
    );
  }
}

describe('러너 빌드', () => {
  const xcode: Xcode = {
    developerDir: '/X.app/Contents/Developer',
    version: '27.1',
    build: '27A1',
  };
  const simulator: RunnerTarget = { kind: 'simulator' };
  const real: RunnerTarget = {
    kind: 'real',
    deviceId: PHONE,
    signing: { teamId: TEAM, appId: 'io.example.runner', provisioningProfile: null },
  };

  it('소스를 캐시로 옮겨 빌드하고 산출물만 캐시에 남긴다', async () => {
    const companion = resolveCompanion(RUNNER_NAME);
    const before = readdirSync(companion.sourceDir, { recursive: true });
    const { run, calls } = fakeRunner((call) => {
      const project = argAfter(call.args, '-project');
      expect(existsSync(join(project, 'project.pbxproj'))).toBe(true);
      expect(project.startsWith(companion.buildCacheDir)).toBe(true);
      produceRunner(call);
      return {};
    });
    const { xctestrun, expiresAt } = await buildIosRunner(xcode, simulator, { run, arch: 'arm64' });

    expect(existsSync(xctestrun)).toBe(true);
    expect(expiresAt).toBeNull();
    expect(readdirSync(companion.buildCacheDir)).toEqual(['simulator-27A1-arm64']);
    expect(readdirSync(companion.sourceDir, { recursive: true })).toEqual(before);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.options.env).toEqual({ DEVELOPER_DIR: xcode.developerDir });
    expect(calls[0]!.args).toContain('CODE_SIGN_IDENTITY=-');
  });

  it('빌드해 둔 것은 다시 쓰고 Xcode나 서명 설정, 기기가 바뀌면 새로 빌드한다', async () => {
    const { run, calls } = fakeRunner((call) => {
      produceRunner(call, VALID);
      return {};
    });
    const first = await buildIosRunner(xcode, real, { run });
    expect(await buildIosRunner(xcode, real, { run })).toEqual(first);
    expect(calls).toHaveLength(1);

    const otherTeam = { ...real, signing: { ...real.signing, teamId: 'OTHER'.padEnd(10, '0') } };
    const targets: [Xcode, RunnerTarget][] = [
      [{ ...xcode, build: '27B1' }, real],
      [xcode, otherTeam],
      [xcode, { ...real, deviceId: 'OTHER-PHONE' }],
      [xcode, simulator],
    ];
    for (const [index, [with_, target]] of targets.entries()) {
      expect(readRunnerState(with_, target)).toBe('missing');
      await buildIosRunner(with_, target, { run });
      expect(calls).toHaveLength(index + 2);
    }
  });

  it('서명이 끝난 러너는 expired로 알리고 다시 빌드해 바꿔 놓는다', async () => {
    const dates = [EXPIRED, VALID];
    const { run } = fakeRunner((call) => {
      produceRunner(call, dates.shift());
      return {};
    });
    await buildIosRunner(xcode, real, { run });
    expect(readRunnerState(xcode, real)).toBe('expired');
    const rebuilt = await buildIosRunner(xcode, real, { run });
    expect(rebuilt.expiresAt).toEqual(new Date(VALID));
    expect(readRunnerState(xcode, real)).toBe('current');
  });

  it('프로파일이 여럿이면 가장 먼저 끝나는 날을 따른다', async () => {
    const { run } = fakeRunner((call) => {
      produceRunner(call, VALID);
      const products = join(argAfter(call.args, '-derivedDataPath'), 'Build', 'Products');
      write(
        join(products, 'Release', 'Z.app', 'embedded.mobileprovision'),
        `<key>ExpirationDate</key><date>${EXPIRED}</date>`,
      );
      return {};
    });
    expect((await buildIosRunner(xcode, real, { run })).expiresAt).toEqual(new Date(EXPIRED));
    expect(readRunnerState(xcode, real)).toBe('expired');
  });

  it('인텔 맥에서는 x86_64용으로 따로 빌드한다', async () => {
    const { run, calls } = fakeRunner((call) => {
      produceRunner(call);
      return {};
    });
    await buildIosRunner(xcode, simulator, { run, arch: 'x64' });
    expect(calls[0]!.args).toEqual(
      expect.arrayContaining(['generic/platform=iOS Simulator', 'ARCHS=x86_64']),
    );
    expect(readdirSync(resolveCompanion(RUNNER_NAME).buildCacheDir)).toEqual([
      'simulator-27A1-x86_64',
    ]);
  });

  it('빌드하다 꺼져 남은 폴더는 지우고 도는 중인 것은 둔다', async () => {
    const { buildCacheDir } = resolveCompanion(RUNNER_NAME);
    const abandoned = [
      join(buildCacheDir, 'build-old'),
      join(buildCacheDir, '..', 'older-source', 'build-old'),
    ];
    const running = join(buildCacheDir, 'build-running');
    const kept = join(buildCacheDir, '..', 'older-source', 'simulator-old');
    for (const path of [...abandoned, running, kept]) mkdirSync(path, { recursive: true });
    for (const path of [...abandoned, kept]) utimesSync(path, new Date(0), new Date(0));
    const almostTimedOut = new Date(Date.now() - 16 * 60_000);
    utimesSync(running, almostTimedOut, almostTimedOut);
    const { run } = fakeRunner((call) => {
      produceRunner(call);
      return {};
    });
    await buildIosRunner(xcode, simulator, { run });
    expect(abandoned.filter((path) => existsSync(path))).toEqual([]);
    expect([running, kept].every((path) => existsSync(path))).toBe(true);
  });

  it('빌드해 둔 러너를 다시 쓸 때도 꺼져 남은 폴더를 지운다', async () => {
    const { run, calls } = fakeRunner((call) => {
      produceRunner(call);
      return {};
    });
    await buildIosRunner(xcode, simulator, { run });
    const abandoned = join(resolveCompanion(RUNNER_NAME).buildCacheDir, 'build-old');
    mkdirSync(abandoned);
    utimesSync(abandoned, new Date(0), new Date(0));
    await buildIosRunner(xcode, simulator, { run });
    expect(existsSync(abandoned)).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['xctestrun', ({ xctestrun }: { xctestrun: string }) => xctestrun],
    [
      '러너 앱',
      ({ xctestrun }: { xctestrun: string }) =>
        join(dirname(xctestrun), 'Release', 'GestaltDeviceRunnerUITests-Runner.app'),
    ],
    [
      '호스트 앱',
      ({ xctestrun }: { xctestrun: string }) =>
        join(dirname(xctestrun), 'Release', 'GestaltDeviceRunner.app'),
    ],
  ])('빌드해 둔 폴더에서 %s이 빠졌으면 다시 빌드해 채운다', async (_name, missing) => {
    const { run, calls } = fakeRunner((call) => {
      produceRunner(call);
      return {};
    });
    const first = await buildIosRunner(xcode, simulator, { run });
    rmSync(missing(first), { recursive: true });
    expect(readRunnerState(xcode, simulator)).toBe('missing');

    const rebuilt = await buildIosRunner(xcode, simulator, { run });
    expect(calls).toHaveLength(2);
    expect(existsSync(rebuilt.xctestrun)).toBe(true);
    expect(readRunnerState(xcode, simulator)).toBe('current');
  });

  it('동시에 빌드해도 먼저 놓인 하나를 같이 쓴다', async () => {
    const produced: string[] = [];
    const { run } = fakeRunner((call) => {
      produceRunner(call);
      const products = join(argAfter(call.args, '-derivedDataPath'), 'Build', 'Products');
      produced.push(readFileSync(join(products, 'GestaltDeviceRunner.xctestrun'), 'utf8'));
      return {};
    });
    const built = await Promise.all([1, 2].map(() => buildIosRunner(xcode, simulator, { run })));
    const contents = built.map(({ xctestrun }) => readFileSync(xctestrun, 'utf8'));
    expect(produced).toHaveLength(2);
    expect(contents).toEqual([produced[0], produced[0]]);
  });

  it('성공했다는데 러너가 없으면 빠진 파일을 알린다', async () => {
    const { run } = fakeRunner(({ args }) => {
      const products = join(argAfter(args, '-derivedDataPath'), 'Build', 'Products');
      write(join(products, 'GestaltDeviceRunner.xctestrun'));
      return {};
    });
    await expect(buildIosRunner(xcode, simulator, { run })).rejects.toMatchObject({
      code: 'failed',
      message: expect.stringContaining('GestaltDeviceRunnerUITests-Runner'),
    });
  });

  it('실패하면 이유를 알리고 캐시에 아무것도 남기지 않는다', async () => {
    const { run } = fakeRunner((call) => {
      produceRunner(call);
      return { code: 65, stdout: 'error: 컴파일이 안 돼요\n** TEST BUILD FAILED **' };
    });
    await expect(buildIosRunner(xcode, simulator, { run })).rejects.toMatchObject({
      code: 'failed',
      message: expect.stringContaining('error: 컴파일이 안 돼요'),
    });
    expect(readdirSync(resolveCompanion(RUNNER_NAME).buildCacheDir)).toEqual([]);
    expect(readRunnerState(xcode, simulator)).toBe('missing');
  });
});

describe('iOS 셋업과 점검', () => {
  /** 따로 안 주면 시뮬레이터 하나와 폰 하나가 있는 컴퓨터 */
  function computer(
    simulatorState: 'Booted' | 'Shutdown' = 'Booted',
    { runtime = 'iOS-27-0', phones = [realDevice()] } = {},
  ) {
    const developerDir = placeXcode('Xcode-27.app');
    const simulator = { udid: SIMULATOR_27, name: 'iPhone 18 Pro', state: simulatorState };
    const simulators = {
      devices: { [`com.apple.CoreSimulator.SimRuntime.${runtime}`]: [simulator] },
    };
    const { run, calls } = fakeRunner((call) => {
      const { file, args } = call;
      if (file.endsWith('xcode-select')) return { stdout: COMMAND_LINE_TOOLS };
      if (args[0] === '-version') return { stdout: 'Xcode 27.1\nBuild version 27A1\n' };
      if (args[0] === 'simctl') return { stdout: JSON.stringify(simulators) };
      if (args[0] === 'devicectl') {
        writeFileSync(args.at(-1)!, JSON.stringify({ result: { devices: phones } }));
        return {};
      }
      produceRunner(call, call.args.includes('CODE_SIGN_IDENTITY=-') ? undefined : VALID);
      return {};
    });
    const options = {
      env: {},
      run,
      applicationDirs: [join(dir, 'apps')],
      platform: 'darwin',
    } as const;
    return {
      developerDir,
      builds: () => calls.filter(({ args }) => args[0] === 'build-for-testing'),
      tools: () => calls.map(({ args }) => args[0]),
      setup: (target: Omit<StepTarget, 'platform'>) =>
        runSetup({ platform: 'ios', ...target }, { ios: () => iosSetupSteps(options) }),
      doctor: (target: Omit<StepTarget, 'platform'>) =>
        runDoctor({ platform: 'ios', ...target }, { ios: () => iosDoctorSteps(options) }),
    };
  }

  it('시뮬레이터가 꺼져 있어도 러너를 빌드하고 무엇을 썼는지 알린다', async () => {
    const mac = computer('Shutdown');
    const report = await mac.setup({ kind: 'simulator' });
    expect(report.exitCode).toBe(0);
    expect(report.steps[0]!.detail).toContain(mac.developerDir);
    expect(mac.builds()).toHaveLength(1);
    expect(mac.tools()).not.toContain('devicectl');
    expect(existsSync(deviceSettingsPath())).toBe(false);
    expect(report.steps.at(-1)!.detail).toContain('빌드했어요');

    const abandoned = join(resolveCompanion(RUNNER_NAME).buildCacheDir, 'build-old');
    mkdirSync(abandoned);
    utimesSync(abandoned, new Date(0), new Date(0));
    const again = await mac.setup({ kind: 'simulator' });
    expect(again.steps.at(-1)!.detail).toBe('이미 빌드해 뒀어요');
    expect(existsSync(abandoned)).toBe(false);
    expect(mac.builds()).toHaveLength(1);
  });

  it('점검은 빌드하지 않고 러너가 없으면 setup을 안내한다', async () => {
    const mac = computer();
    const before = await mac.doctor({ kind: 'simulator' });
    expect(before.steps.at(-1)).toMatchObject({
      status: 'failed',
      code: 'helper_required',
      detail: expect.stringContaining('device setup'),
    });
    expect(mac.builds()).toHaveLength(0);
    expect(existsSync(join(dir, 'home'))).toBe(false);

    await mac.setup({ kind: 'simulator' });
    expect((await mac.doctor({ kind: 'simulator' })).exitCode).toBe(0);
  });

  it('점검은 켜진 시뮬레이터가 없으면 못 쓴다고 알린다', async () => {
    const report = await computer('Shutdown').doctor({ kind: 'simulator' });
    expect(report.steps[1]).toMatchObject({ status: 'failed', code: 'device_unavailable' });
  });

  it('실기기는 팀 ID가 없으면 빌드하기 전에 알리고 있으면 그 기기용으로 빌드한다', async () => {
    const mac = computer();
    const without = await mac.setup({ kind: 'real' });
    expect(without.steps[2]).toMatchObject({
      id: 'signing',
      status: 'failed',
      detail: expect.stringContaining('ios.teamId'),
    });
    expect(mac.builds()).toHaveLength(0);

    write(deviceSettingsPath(), JSON.stringify({ ios: { teamId: TEAM } }));
    const done = await mac.setup({ kind: 'real' });
    expect(done.exitCode).toBe(0);
    expect(done.steps[2]!.detail).toContain('이 기기가 팀에 등록');
    expect(mac.builds()[0]!.args).toEqual(
      expect.arrayContaining([`id=${PHONE}`, `DEVELOPMENT_TEAM=${TEAM}`]),
    );
    expect((await mac.doctor({ kind: 'real' })).exitCode).toBe(0);
  });

  it('점검은 앱 ID가 없으면 setup을 안내하고 설정 파일을 바꾸지 않는다', async () => {
    const settings = JSON.stringify({ ios: { teamId: TEAM } });
    write(deviceSettingsPath(), settings);
    const report = await computer().doctor({ kind: 'real' });
    expect(report.steps[2]).toMatchObject({
      id: 'signing',
      status: 'failed',
      code: 'helper_required',
    });
    expect(readFileSync(deviceSettingsPath(), 'utf8')).toBe(settings);
  });

  it('대상을 안 정했는데 쓸 수 있는 기기가 없으면 시뮬레이터용으로 빌드한다', async () => {
    const mac = computer('Shutdown', { phones: [] });
    expect((await mac.setup({})).exitCode).toBe(0);
    expect(mac.builds()[0]!.args).toContain('CODE_SIGN_IDENTITY=-');
    expect((await mac.doctor({})).steps[1]).toMatchObject({ status: 'failed' });
  });

  it('devicectl에 시뮬레이터가 섞여 나와도 실기기로 고르지 않는다', async () => {
    const mac = computer('Shutdown', { phones: [simulatorInDevicectl(SIMULATOR_27)] });
    expect((await mac.setup({})).exitCode).toBe(0);
    expect(mac.builds()[0]!.args).toContain('CODE_SIGN_IDENTITY=-');
    expect((await mac.setup({ kind: 'real', deviceId: SIMULATOR_27 })).steps[1]).toMatchObject({
      status: 'failed',
      code: 'device_not_found',
    });
  });

  it('못 쓰는 폰이 있으면 시뮬레이터용으로 빌드하면서 이유를 알린다', async () => {
    const phones = [realDevice({ connectionProperties: { pairingState: 'unpaired' } })];
    const mac = computer('Shutdown', { phones });
    const report = await mac.setup({});
    expect(report.exitCode).toBe(0);
    expect(report.steps[1]!.detail).toMatch(
      /시뮬레이터용.*시험용 폰.*신뢰.*--target real.*kind: "real"/,
    );
    expect(mac.builds()[0]!.args).toContain('CODE_SIGN_IDENTITY=-');
  });

  it('연결된 폰의 iOS가 낮아도 시뮬레이터용으로 빌드하면서 이유를 알린다', async () => {
    const phones = [realDevice({ deviceProperties: { osVersionNumber: '9.3' } })];
    const report = await computer('Shutdown', { phones }).setup({});
    expect(report.exitCode).toBe(0);
    expect(report.steps[1]!.detail).toContain('iOS 15.0 미만');
  });

  it('지정한 폰을 못 쓰면 시뮬레이터로 대신 빌드하지 않는다', async () => {
    const phones = [realDevice({ connectionProperties: { pairingState: 'unpaired' } })];
    const mac = computer('Shutdown', { phones });
    const report = await mac.setup({ deviceId: PHONE });
    expect(report.steps[1]).toMatchObject({ status: 'failed', code: 'device_unavailable' });
    expect(mac.builds()).toHaveLength(0);
  });

  it('꺼진 시뮬레이터를 지정하면 셋업은 하고 점검은 켜라고 알린다', async () => {
    const mac = computer('Shutdown');
    expect((await mac.setup({ deviceId: SIMULATOR_27 })).exitCode).toBe(0);
    expect((await mac.doctor({ deviceId: SIMULATOR_27 })).steps[1]).toMatchObject({
      status: 'failed',
      code: 'device_unavailable',
    });
  });

  it('러너가 못 도는 낮은 iOS는 빌드하기 전에 알린다', async () => {
    const phones = [realDevice({ deviceProperties: { osVersionNumber: '9.3' } })];
    const withPhone = computer('Shutdown', { phones });
    expect((await withPhone.setup({ kind: 'real' })).steps[1]).toMatchObject({
      status: 'failed',
      code: 'unsupported',
    });
    const withSimulator = computer('Booted', { runtime: 'iOS-14-5' });
    expect((await withSimulator.setup({ kind: 'simulator' })).steps[1]).toMatchObject({
      status: 'failed',
      code: 'device_not_found',
    });
    expect([...withPhone.builds(), ...withSimulator.builds()]).toEqual([]);
  });

  it('platform이 ios면 셋업과 점검이 iOS 단계를 돈다', async () => {
    vi.stubEnv('DEVELOPER_DIR', '/nowhere');
    const steps = ['xcode', 'device', 'signing', 'runner'];
    for (const start of [runSetup, runDoctor]) {
      const report = await start({ platform: 'ios' });
      expect(report.steps.map(({ id }) => id)).toEqual(steps);
      expect(report.exitCode).not.toBe(0);
    }
  });

  it('켜진 시뮬레이터와 폰이 다 있으면 고르지 않고 묻는다', async () => {
    const report = await computer().setup({});
    expect(report.steps[1]).toMatchObject({ status: 'failed', code: 'invalid_input' });
  });

  it('지정한 시뮬레이터가 없으면 다른 것으로 하지 않는다', async () => {
    const mac = computer();
    const report = await mac.setup({ kind: 'simulator', deviceId: SIMULATOR_16 });
    expect(report.steps[1]).toMatchObject({ status: 'failed', code: 'device_not_found' });
    expect(mac.builds()).toHaveLength(0);
  });
});

describe('러너 소스', () => {
  const native = packagePath('packages', 'device', 'native', RUNNER_NAME);
  const swift = (name: string) =>
    readFileSync(join(native, 'GestaltDeviceRunnerUITests', name), 'utf8');

  it('주고받는 값이 호스트와 같다', () => {
    const source = swift('RunnerProtocol.swift');
    const constant = (name: string) =>
      new RegExp(`static let ${name} = "?([^"\\n]+)"?`).exec(source)?.[1];
    const cases = (name: string) => {
      const body = new RegExp(`enum ${name}: String \\{([^}]*)\\}`).exec(source)![1]!;
      return [...body.matchAll(/= "(\w+)"/g)].map((match) => match[1]);
    };
    expect(constant('version')).toBe(String(PROTOCOL_VERSION));
    expect(constant('readyKey')).toBe(RUNNER_READY_KEY);
    expect(constant('tokenVariable')).toBe(RUNNER_TOKEN_VARIABLE);
    expect(constant('portVariable')).toBe(RUNNER_PORT_VARIABLE);
    expect(cases('Method')).toEqual(Object.values(RUNNER_METHODS));
    expect(cases('ErrorCode')).toEqual([...REMOTE_ERROR_CODES]);
  });

  it('기기 자신의 주소로만 요청을 받는다', () => {
    expect(swift('RequestServer.swift')).toContain('s_addr = INADDR_LOOPBACK.bigEndian');
  });

  it('프로젝트에 팀과 프로파일이 없고 최소 버전이 호스트와 같다', () => {
    const project = readFileSync(
      join(native, 'GestaltDeviceRunner.xcodeproj', 'project.pbxproj'),
      'utf8',
    );
    expect(project).not.toMatch(/DEVELOPMENT_TEAM|PROVISIONING_PROFILE|DevelopmentTeam/);
    const versions = [...project.matchAll(/IPHONEOS_DEPLOYMENT_TARGET = ([\d.]+);/g)];
    expect(new Set(versions.map((match) => match[1]))).toEqual(new Set([MIN_IOS_VERSION]));
  });
});
