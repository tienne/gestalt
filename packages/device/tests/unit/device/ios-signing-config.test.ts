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
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deviceSettingsPath,
  deviceSigningArgs,
  ensureIosAppId,
  readIosSigningConfig,
  simulatorSigningArgs,
} from '#device/device/ios/signing-config.js';

const TEAM = 'TEAM'.padEnd(10, '0');

describe('iOS 서명 설정', () => {
  let dir: string;
  let repo: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), `gestalt-ios-signing-${randomUUID()}-`));
    repo = join(dir, 'repo');
    mkdirSync(repo);
    vi.stubEnv('GESTALT_HOME', join(dir, 'home'));
    vi.spyOn(process, 'cwd').mockReturnValue(repo);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  function writeSettings(content: unknown): void {
    mkdirSync(dirname(deviceSettingsPath()), { recursive: true });
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    writeFileSync(deviceSettingsPath(), text);
  }

  it('서명 설정을 홈에만 저장하고 프로파일 지정을 따른다', () => {
    const repoConfig = JSON.stringify({ ios: { teamId: 'REPO'.padEnd(10, '0') } });
    writeFileSync(join(repo, 'gestalt.json'), repoConfig);
    writeSettings({ ios: { teamId: TEAM } });

    const appId = ensureIosAppId();

    expect(deviceSettingsPath()).toBe(join(dir, 'home', '.gestalt', 'device.json'));
    expect(readIosSigningConfig()).toEqual({ teamId: TEAM, appId, provisioningProfile: null });
    expect(readdirSync(repo)).toEqual(['gestalt.json']);
    expect(readFileSync(join(repo, 'gestalt.json'), 'utf8')).toBe(repoConfig);

    expect(deviceSigningArgs(readIosSigningConfig())).toEqual([
      `GESTALT_RUNNER_APP_ID=${appId}`,
      `DEVELOPMENT_TEAM=${TEAM}`,
      'CODE_SIGN_STYLE=Automatic',
      '-allowProvisioningUpdates',
      '-allowProvisioningDeviceRegistration',
    ]);

    writeSettings({ ios: { teamId: TEAM, appId, provisioningProfile: 'Runner Dev' } });
    const manual = deviceSigningArgs(readIosSigningConfig());
    expect(manual).toEqual([
      `GESTALT_RUNNER_APP_ID=${appId}`,
      `DEVELOPMENT_TEAM=${TEAM}`,
      'CODE_SIGN_STYLE=Manual',
      'PROVISIONING_PROFILE_SPECIFIER=Runner Dev',
    ]);
  });

  it('앱 ID를 사용자마다 다르게 한 번만 만든다', () => {
    const first = ensureIosAppId();
    expect(ensureIosAppId()).toBe(first);
    expect(statSync(deviceSettingsPath()).mode & 0o777).toBe(0o600);

    vi.stubEnv('GESTALT_HOME', join(dir, 'other-home'));
    expect(ensureIosAppId()).not.toBe(first);
  });

  it('앱 ID를 저장할 때 다른 칸을 남긴다', () => {
    writeSettings({ other: 1, ios: { teamId: TEAM, note: 'keep' } });
    const appId = ensureIosAppId();
    expect(JSON.parse(readFileSync(deviceSettingsPath(), 'utf8'))).toEqual({
      other: 1,
      ios: { teamId: TEAM, note: 'keep', appId },
    });
  });

  it('설정 파일이 없으면 비어 있고 읽기만 해서는 만들지 않는다', () => {
    expect(readIosSigningConfig()).toEqual({
      teamId: null,
      appId: null,
      provisioningProfile: null,
    });
    expect(existsSync(deviceSettingsPath())).toBe(false);
  });

  it.each([
    ['깨진 JSON', '{'],
    ['객체가 아닌 파일', []],
    ['객체가 아닌 ios 칸', { ios: 'x' }],
    ['짧은 팀 ID', { ios: { teamId: 'SHORT' } }],
    ['문자열이 아닌 팀 ID', { ios: { teamId: 1 } }],
    ['점이 없는 앱 ID', { ios: { appId: 'runner' } }],
    ['빌드 설정이 풀리는 앱 ID', { ios: { appId: 'a.$(HOME)' } }],
    ['빈 프로파일', { ios: { provisioningProfile: ' ' } }],
    ['빌드 설정이 풀리는 프로파일', { ios: { provisioningProfile: '$(HOME)' } }],
  ])('%s이면 파일을 그대로 두고 알린다', (_name, content) => {
    writeSettings(content);
    const before = readFileSync(deviceSettingsPath(), 'utf8');
    expect(() => ensureIosAppId()).toThrow(
      expect.objectContaining({
        code: 'invalid_input',
        message: expect.stringContaining(deviceSettingsPath()),
      }),
    );
    expect(readFileSync(deviceSettingsPath(), 'utf8')).toBe(before);
  });

  it('자동 서명인데 팀이 없으면 적을 자리를 알린다', () => {
    const appId = ensureIosAppId();
    const config = { teamId: null, appId, provisioningProfile: null };
    expect(() => deviceSigningArgs(config)).toThrow(/ios\.teamId/);
    expect(deviceSigningArgs({ ...config, provisioningProfile: 'Runner Dev' })).toEqual([
      `GESTALT_RUNNER_APP_ID=${appId}`,
      'CODE_SIGN_STYLE=Manual',
      'PROVISIONING_PROFILE_SPECIFIER=Runner Dev',
    ]);
  });

  it('시뮬레이터는 설정 없이 계정이 필요 없는 서명을 쓴다', () => {
    const args = simulatorSigningArgs();
    expect(args).toContain('CODE_SIGN_IDENTITY=-');
    expect(args.some((arg) => arg.startsWith('-allowProvisioning'))).toBe(false);
    expect(existsSync(deviceSettingsPath())).toBe(false);
  });
});
