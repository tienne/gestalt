import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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
import { FakeAdb } from './fake-adb.js';
import { FakeCompanion, type CompanionHandler } from './fake-companion.js';

const ID = 'emulator-5554';
const VERSION = 'abc123';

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
  constructor(
    private readonly handler: CompanionHandler,
    installed: string | null = VERSION,
  ) {
    super([
      [/dumpsys package/, { stdout: installed ? `    versionName=${installed}\n` : 'none\n' }],
      [/uiautomator dump/, { stdout: `Physical size: 1080x2400\n${ADDRESS_FORM_DUMP}` }],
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
    const helper = createAndroidHelperPort({ adb, expectedVersion: () => VERSION });
    const driver = new AndroidDriver({ adb, helper, cleanup: scope });

    expect((await driver.readScreen(ID)).source).toBe('android-helper');
    expect(await driver.inputText(ID, '서울시')).toEqual({ status: 'done' });
    expect(companion!.handled).toContainEqual({
      method: HELPER_METHODS.inputText,
      params: { text: '서울시' },
    });

    const token = /'token' '([0-9a-f]+)'/.exec(adb.stdins.find(Boolean)!)![1]!;
    expect(adb.commands.join('\n')).not.toContain(token);

    const { port } = companion!.endpoint;
    expect(await scope.close()).toEqual([]);
    expect(companion!.handled.at(-1)?.method).toBe(HELPER_METHODS.close);
    expect(adb.stopped).toBe(1);
    expect(adb.commands.at(-1)).toBe(`-s ${ID} forward --remove tcp:${port}`);
  });

  it.each([
    ['안 깔려 있으면', null, '안 깔려'],
    ['버전이 다르면', 'old', '버전이 달라요'],
  ])('%s 띄우지 않고 이유를 알린다', async (_when, installed, reason) => {
    const adb = new HelperAdb(answerAll, installed);
    const helper = createAndroidHelperPort({ adb, expectedVersion: () => VERSION });
    const driver = new AndroidDriver({ adb, helper });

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
    const helper = createAndroidHelperPort({ adb, expectedVersion: () => VERSION });

    expect((await new AndroidDriver({ adb, helper }).readScreen(ID)).source).toBe('adb');
    expect(adb.stopped).toBe(1);
    expect(adb.matching(/force-stop/)).toHaveLength(1);
    expect(adb.matching(/forward --remove/)).toHaveLength(1);
  });

  it('토큰이 틀리면 보조 앱이 아무것도 하지 않는다', async () => {
    companion = await FakeCompanion.start(createSessionToken(), answerAll);
    const client = new HelperClient(companion.endpoint, createSessionToken());
    await expect(client.inputText('서울시')).rejects.toMatchObject({
      code: 'unauthorized',
      mayHaveRun: false,
    });
    expect(companion.handled).toEqual([]);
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
  const manifest = readFileSync(join(sourceDir, 'AndroidManifest.xml'), 'utf8');

  it('호스트와 같은 형식 버전, 요청 이름, 실패 코드를 쓴다', () => {
    expect(constants.get('VERSION')).toBe(String(PROTOCOL_VERSION));
    expect(constants.get('STATUS_READY')).toBe(HELPER_READY_KEY);
    const methods = [...constants].filter(([name]) => name.startsWith('METHOD_'));
    expect(methods.map(([, value]) => value).sort()).toEqual(Object.values(HELPER_METHODS).sort());
    for (const code of REMOTE_ERROR_CODES) expect(constants.get(code.toUpperCase())).toBe(code);
    expect(manifest).toContain(`package="${HELPER_PACKAGE}"`);
  });

  it('권한을 요청하지 않아 네트워크를 열 수 없다', () => {
    expect(manifest).not.toContain('uses-permission');
    expect(java).not.toMatch(/java\.net\.|ServerSocket\((?!socketName)/);
  });
});
