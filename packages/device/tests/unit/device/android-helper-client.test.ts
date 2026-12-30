import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { packagePath } from '#core/core/package-root.js';
import { AndroidDriver } from '#device/device/android/android-driver.js';
import { HELPER_NAME, HELPER_PACKAGE } from '#device/device/android/helper-build.js';
import {
  createAndroidHelperPort,
  HelperClient,
  HELPER_METHODS,
  HELPER_READY_KEY,
} from '#device/device/android/helper-client.js';
import { CleanupScope } from '#device/device/cleanup.js';
import { PROTOCOL_VERSION, REMOTE_ERROR_CODES } from '#device/device/local-transport.js';
import { listCompanionSources } from '#device/device/native-companion.js';
import { createSessionToken } from '#device/device/session-token.js';
import { ADDRESS_FORM_DUMP, ADDRESS_FORM_HELPER } from './android-fixtures.js';
import { FakeAdb, HELPER_QUERY, installedApk } from './fake-adb.js';
import { FakeCompanion, type CompanionHandler } from './fake-companion.js';

const ID = 'emulator-5554';
const BUILT = '이 컴퓨터에서 빌드한 보조 앱';

let dir = '';
const apk = () => join(dir, 'helper.apk');
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'gestalt-helper-client-'));
  writeFileSync(apk(), BUILT);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const answerAll: CompanionHandler = (method) => ({
  ok: true,
  result: method === HELPER_METHODS.readTree ? ADDRESS_FORM_HELPER : {},
});

let companion: FakeCompanion | null = null;
afterEach(async () => {
  await companion?.stop();
  companion = null;
});

/** adb가 보조 앱을 띄울 때 받은 토큰으로 가짜 보조 앱을 켜고 그 포트를 이어 준 것처럼 답한다 */
class HelperAdb extends FakeAdb {
  removeFailure: string | null = null;

  constructor(
    private readonly handler: CompanionHandler,
    installed: string | null = BUILT,
  ) {
    super([
      [HELPER_QUERY, installedApk(installed)],
      [/uiautomator dump/, { stdout: `Physical size: 1080x2400\n${ADDRESS_FORM_DUMP}` }],
      [
        /forward --remove/,
        () => (this.removeFailure ? { code: 1, stderr: this.removeFailure } : {}),
      ],
      [/forward tcp:0/, () => ({ stdout: `${companion!.endpoint.port}\n` })],
    ]);
  }

  override async run(args: readonly string[], options?: { stdin?: string }) {
    if (args.includes('tcp:0')) {
      const token = /'token' '([0-9a-f]+)'/.exec(this.stdins.find(Boolean)!)![1]!;
      companion = await FakeCompanion.start(token, this.handler);
    }
    return super.run(args, options);
  }
}

describe('Android 보조 앱 연결', () => {
  it('깔려 있으면 띄워서 토큰으로 부르고 끝나면 남기지 않는다', async () => {
    const adb = new HelperAdb(answerAll);
    const scope = new CleanupScope();
    const helper = createAndroidHelperPort({ adb, apk });
    const driver = new AndroidDriver({ adb, helper, cleanup: scope });

    expect((await driver.readScreen(ID)).source).toBe('android-helper');
    expect(await driver.inputText(ID, '서울시')).toEqual({ status: 'done' });
    expect(companion!.handled).toContainEqual({
      method: HELPER_METHODS.inputText,
      params: { text: '서울시' },
    });

    const [, token, socket] = /'token' '([0-9a-f]+)'.*'socket' '(gestalt-[\w-]+)'/.exec(
      adb.stdins.find(Boolean)!,
    )!;
    expect(adb.commands.join('\n')).not.toContain(token!);
    expect(adb.markers).toEqual([`${HELPER_READY_KEY}=${socket}`]);
    expect(adb.commands).toContain(`-s ${ID} forward tcp:0 localabstract:${socket}`);

    const { port } = companion!.endpoint;
    expect(await scope.close()).toEqual([]);
    expect(companion!.handled.at(-1)?.method).toBe(HELPER_METHODS.close);
    expect(adb.stopped).toBe(1);
    expect(adb.commands.at(-1)).toBe(`-s ${ID} forward --remove tcp:${port}`);
  });

  it.each([
    ['안 깔려 있으면', null, '안 깔려'],
    ['이름이 같은 다른 앱이면', '다른 컴퓨터에서 빌드한 앱', '빌드한 것과 달라요'],
  ])('%s 띄우지 않고 이유를 알린다', async (_when, installed, reason) => {
    const adb = new HelperAdb(answerAll, installed);
    const helper = createAndroidHelperPort({ adb, apk });
    const driver = new AndroidDriver({ adb, helper, cleanup: new CleanupScope() });

    expect((await driver.readScreen(ID)).source).toBe('adb');
    const result = await driver.inputText(ID, '서울시');
    expect(result.status).toBe('not_sent');
    expect(result.failReason?.message).toContain(reason);
    expect(adb.stdins.some(Boolean)).toBe(false);
  });

  it('띄운 뒤 연결하지 못하면 보조 앱과 포트를 정리하고 adb로 읽는다', async () => {
    const adb = new HelperAdb(() => ({
      ok: false,
      error: { code: 'internal', message: '못 해요' },
    }));
    const helper = createAndroidHelperPort({ adb, apk });

    const driver = new AndroidDriver({ adb, helper, cleanup: new CleanupScope() });
    expect((await driver.readScreen(ID)).source).toBe('adb');
    expect(adb.stopped).toBe(1);
    expect(adb.matching(/force-stop/)).toHaveLength(1);
    expect(adb.matching(/forward --remove/)).toHaveLength(1);
  });

  it('보조 앱이 안 뜨면 끄고 adb로 읽는다', async () => {
    const adb = new HelperAdb(answerAll);
    adb.startFailure = new Error('안 떠요');
    const helper = createAndroidHelperPort({ adb, apk });
    const driver = new AndroidDriver({ adb, helper, cleanup: new CleanupScope() });
    expect((await driver.readScreen(ID)).source).toBe('adb');
    expect(adb.matching(/force-stop/)).toHaveLength(1);
    expect(adb.matching(/forward/)).toEqual([]);
  });

  it('닫아 달라는 요청이 안 통하면 강제로 끈다', async () => {
    const adb = new HelperAdb((method) =>
      method === HELPER_METHODS.close
        ? { ok: false, error: { code: 'internal', message: '못 닫아요' } }
        : answerAll(method, {}),
    );
    const scope = new CleanupScope();
    const helper = createAndroidHelperPort({ adb, apk });
    await new AndroidDriver({ adb, helper, cleanup: scope }).readScreen(ID);
    expect(await scope.close()).toEqual([]);
    expect(adb.matching(/force-stop/)).toHaveLength(1);
  });

  it('정리하다 실패한 것은 알리고 다시 부르면 그것만 다시 정리한다', async () => {
    const adb = new HelperAdb(answerAll);
    const scope = new CleanupScope();
    const connection = await createAndroidHelperPort({ adb, apk }).connect(ID);
    if (!connection.connected) throw new Error(connection.reason);
    const session = scope.track('보조 앱 세션', () => connection.helper.close());

    adb.removeFailure = 'adb: error: 못 풀어요';
    await expect(session.release()).rejects.toThrow('이어 둔 포트를 풀다가');
    expect(adb.stopped).toBe(1);

    adb.removeFailure = null;
    expect(await scope.close()).toEqual([]);
    expect(adb.stopped).toBe(1);
    expect(adb.matching(/forward --remove/)).toHaveLength(2);
    expect(companion!.handled.filter(({ method }) => method === HELPER_METHODS.close)).toHaveLength(
      1,
    );
  });

  it('같은 자리에 다른 프로그램이 있으면 입력할 글을 보내지 않는다', async () => {
    companion = await FakeCompanion.start(createSessionToken(), answerAll);
    const client = new HelperClient(companion.endpoint, createSessionToken());
    await expect(client.inputText('서울시')).rejects.toMatchObject({
      code: 'unverified',
      mayHaveRun: false,
    });
    expect(companion.received.join()).not.toContain('서울시');
  });

  it('모양이 다른 화면은 받지 않는다', async () => {
    const token = createSessionToken();
    companion = await FakeCompanion.start(token, () => ({
      ok: true,
      result: { package: null, width: 10, height: 10, root: { class: 'View', bounds: [0, 0] } },
    }));
    await expect(new HelperClient(companion.endpoint, token).readTree()).rejects.toMatchObject({
      code: 'bad_response',
    });
  });
});

describe('보조 앱 소스', () => {
  const sourceDir = packagePath('packages', 'device', 'native', HELPER_NAME);
  const java = listCompanionSources(sourceDir)
    .filter((path) => path.endsWith('.java'))
    .map((path) => readFileSync(join(sourceDir, path), 'utf8'))
    .join('\n');
  const constants = new Map(
    [...java.matchAll(/static final (?:String|int) (\w+) = "?([\w.]+)"?;/g)].map((m) => [
      m[1]!,
      m[2]!,
    ]),
  );
  const protocolStrings = [
    ...readFileSync(
      join(sourceDir, 'java', ...HELPER_PACKAGE.split('.'), 'Protocol.java'),
      'utf8',
    ).matchAll(/static final String (\w+) = "(\w+)";/g),
  ].map((m) => [m[1]!, m[2]!] as const);
  const manifest = readFileSync(join(sourceDir, 'AndroidManifest.xml'), 'utf8');

  it('호스트와 같은 형식 버전, 요청 이름, 실패 코드를 쓴다', () => {
    expect(constants.get('VERSION')).toBe(String(PROTOCOL_VERSION));
    expect(constants.get('STATUS_READY')).toBe(HELPER_READY_KEY);
    expect(constants.get('ARG_TOKEN')).toBe('token');
    expect(constants.get('ARG_SOCKET')).toBe('socket');
    const methods = [...constants].filter(([name]) => name.startsWith('METHOD_'));
    expect(methods.map(([, value]) => value).sort()).toEqual(Object.values(HELPER_METHODS).sort());
    expect(protocolStrings.filter(([name]) => !name.startsWith('METHOD_')).sort()).toEqual(
      REMOTE_ERROR_CODES.map((code) => [code.toUpperCase(), code]).sort(),
    );
    expect(manifest).toContain(`package="${HELPER_PACKAGE}"`);
  });

  it('호스트와 같은 방법으로 증명을 계산한다', () => {
    expect(constants.get('PROOF_ALGORITHM')).toBe('HmacSHA256');
    expect(java).toContain('String.format("%02x", value)');
    expect(java).toContain('greeting.optString("nonce")');
    expect(java).toContain('put("proof"');
  });

  // 여기서는 Java를 돌릴 수 없어서 거르는 코드가 빠지거나 순서가 바뀌는 것만 잡는다
  it('adb가 아닌 접속을 끊고 토큰을 확인한 뒤에만 요청을 처리한다', () => {
    expect(java).toMatch(/uid != Process\.SHELL_UID && uid != ROOT_UID\) return;/);
    const steps = [
      'getPeerCredentials()',
      'prove(readLine(input))',
      'dispatch(readLine(input))',
      'if (!MessageDigest.isEqual(received, token)) {',
      'switch (method)',
    ].map((code) => java.indexOf(code));
    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('권한을 요청하지 않아 네트워크를 열 수 없다', () => {
    expect(manifest).not.toContain('uses-permission');
    expect(java).not.toMatch(/java\.net\.|ServerSocket\((?!socketName)/);
  });
});
