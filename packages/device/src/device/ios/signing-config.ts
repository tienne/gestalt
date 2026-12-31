import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { errorMessage } from '#core/core/errors.js';
import { gestaltPath } from '#core/core/home.js';
import { isPlainObject, writeJsonAtomic } from '#core/core/json-file.js';
import { DeviceError } from '../types.js';

export const DEVICE_SETTINGS_FILE = 'device.json';

/** 시뮬레이터에는 서명도 계정도 필요 없어서 모두가 같은 앱 ID를 쓴다 */
export const SIMULATOR_APP_ID = 'io.github.tienne.gestalt.devicerunner';

const APP_ID_RANDOM_BYTES = 8;
const PRIVATE_FILE_MODE = 0o600;
const PRIVATE_DIR_MODE = 0o700;

/** 실기기에 깔 러너의 서명 설정. 정하지 않은 칸은 null이다 */
export interface IosSigningConfig {
  teamId: string | null;
  appId: string | null;
  /** 있으면 Xcode 자동 서명 대신 이 프로파일로 서명한다. 이름이나 UUID */
  provisioningProfile: string | null;
}

/** xcodebuild가 값 안의 $(...)를 빌드 설정으로 풀어서 그 글자가 든 값은 안 받는다 */
const FIELDS: Record<keyof IosSigningConfig, { pattern: RegExp; expected: string }> = {
  teamId: { pattern: /^[A-Z0-9]{10}$/, expected: '영문 대문자와 숫자 열 글자' },
  appId: {
    pattern: /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/,
    expected: '점으로 이은 영문과 숫자, 하이픈',
  },
  provisioningProfile: {
    pattern: /^[^\p{Cc}$]*[^\p{Cc}$\s][^\p{Cc}$]*$/u,
    expected: '프로파일 이름이나 UUID',
  },
};

export function deviceSettingsPath(): string {
  return gestaltPath(DEVICE_SETTINGS_FILE);
}

function invalid(detail: string, cause?: unknown): DeviceError {
  return new DeviceError('invalid_input', `${deviceSettingsPath()} ${detail}`, { cause });
}

function readSettings(): Record<string, unknown> {
  const path = deviceSettingsPath();
  if (!existsSync(path)) return {};
  let settings: unknown;
  try {
    settings = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw invalid(`파일을 못 읽었어요 (${errorMessage(e)})`, e);
  }
  if (!isPlainObject(settings)) throw invalid('파일의 맨 바깥이 객체가 아니에요');
  return settings;
}

function iosSection(settings: Record<string, unknown>): Record<string, unknown> {
  const ios = settings['ios'] ?? {};
  if (!isPlainObject(ios)) throw invalid('파일의 ios 칸이 객체가 아니에요');
  return ios;
}

/**
 * 사용자 홈의 `device.json`만 읽고 레포의 `gestalt.json`은 안 본다.
 * 레포 설정으로 정할 수 있으면 남의 레포가 내 계정으로 서명할 앱을 고르게 된다.
 * 값이 틀리면 비어 있는 것으로 치지 않고 던진다. 넘어가면 다른 방식으로 서명된다.
 */
export function readIosSigningConfig(): IosSigningConfig {
  const ios = iosSection(readSettings());
  const read = (key: keyof IosSigningConfig): string | null => {
    const value = ios[key] ?? null;
    if (value === null) return null;
    const { pattern, expected } = FIELDS[key];
    if (typeof value === 'string' && pattern.test(value)) return value;
    throw invalid(`파일의 ios.${key} 값이 틀렸어요. ${expected}로 적어 주세요`);
  };
  return {
    teamId: read('teamId'),
    appId: read('appId'),
    provisioningProfile: read('provisioningProfile'),
  };
}

/**
 * 앱 ID는 애플 전체에서 하나뿐이어야 해서 사용자마다 다르게 만든다.
 * 무료 계정은 새로 만들 수 있는 앱 ID 수가 정해져 있어 한 번 만든 것을 계속 쓴다.
 */
export function ensureIosAppId(): string {
  const { appId } = readIosSigningConfig();
  if (appId !== null) return appId;
  const created = `${SIMULATOR_APP_ID}.u${randomBytes(APP_ID_RANDOM_BYTES).toString('hex')}`;
  const settings = readSettings();
  const next = { ...settings, ios: { ...iosSection(settings), appId: created } };
  writeJsonAtomic(deviceSettingsPath(), next, {
    mode: PRIVATE_FILE_MODE,
    dirMode: PRIVATE_DIR_MODE,
  });
  return created;
}

/** 실기기용 러너를 빌드할 때 xcodebuild에 붙이는 인자. 프로젝트 파일에는 이 값이 없다 */
export function deviceSigningArgs(config: IosSigningConfig): string[] {
  const { teamId, appId, provisioningProfile } = config;
  if (appId === null) throw new Error('앱 ID를 만든 다음에 불러야 해요');
  const team = teamId === null ? [] : [`DEVELOPMENT_TEAM=${teamId}`];
  if (provisioningProfile !== null) {
    return [
      `GESTALT_RUNNER_APP_ID=${appId}`,
      ...team,
      'CODE_SIGN_STYLE=Manual',
      `PROVISIONING_PROFILE_SPECIFIER=${provisioningProfile}`,
    ];
  }
  if (teamId === null) {
    throw new DeviceError(
      'invalid_input',
      `애플 개발 팀이 안 정해져 있어요. ${deviceSettingsPath()} 파일의 ios.teamId에 팀 ID를 적어 주세요`,
    );
  }
  return [
    `GESTALT_RUNNER_APP_ID=${appId}`,
    ...team,
    'CODE_SIGN_STYLE=Automatic',
    '-allowProvisioningUpdates',
    '-allowProvisioningDeviceRegistration',
  ];
}

/** 시뮬레이터는 계정 없이 이 컴퓨터에서만 통하는 서명으로 돈다 */
export function simulatorSigningArgs(): string[] {
  return [
    `GESTALT_RUNNER_APP_ID=${SIMULATOR_APP_ID}`,
    'CODE_SIGN_STYLE=Manual',
    'CODE_SIGN_IDENTITY=-',
    'DEVELOPMENT_TEAM=',
    'PROVISIONING_PROFILE_SPECIFIER=',
  ];
}
