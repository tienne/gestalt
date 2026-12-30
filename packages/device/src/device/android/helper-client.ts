import { randomUUID } from 'node:crypto';
import { errorMessage } from '#core/core/errors.js';
import { isPlainObject } from '#core/core/json-file.js';
import { log } from '#core/core/log.js';
import type { RunningCommand } from '../command.js';
import { callLocal, LocalTransportError, type LocalEndpoint } from '../local-transport.js';
import { createSessionToken } from '../session-token.js';
import { DeviceError } from '../types.js';
import { readOutput, shellCommand, type AdbRunner } from './adb.js';
import type { AndroidHelper, AndroidHelperPort } from './android-driver.js';
import { builtHelperApk, HELPER_PACKAGE, readHelperState } from './helper-build.js';
import type { HelperNode, HelperTree } from './tree-normalize.js';

/** 보조 앱의 Protocol.java, HelperInstrumentation.java와 같은 값이다 */
export const HELPER_METHODS = {
  hello: 'hello',
  readTree: 'read_tree',
  inputText: 'input_text',
  close: 'close',
} as const;
export const HELPER_READY_KEY = 'gestalt_ready';

const START_TIMEOUT_MS = 15_000;
const HELLO_TIMEOUT_MS = 3_000;
const SETUP_HINT = 'device setup을 하면 쓸 수 있어요';

/** 기기의 보조 앱에 토큰을 실어 요청한다 */
export class HelperClient implements Pick<AndroidHelper, 'ping' | 'readTree' | 'inputText'> {
  constructor(
    private readonly endpoint: LocalEndpoint,
    private readonly token: string,
  ) {}

  async ping(): Promise<void> {
    await this.call(HELPER_METHODS.hello, {}, HELLO_TIMEOUT_MS);
  }

  async readTree(): Promise<HelperTree> {
    const tree = await this.call(HELPER_METHODS.readTree);
    if (!isHelperTree(tree)) {
      throw new LocalTransportError('bad_response', '보조 앱이 보낸 화면을 읽을 수 없어요', true);
    }
    return tree;
  }

  async inputText(text: string): Promise<void> {
    await this.call(HELPER_METHODS.inputText, { text });
  }

  async requestClose(): Promise<void> {
    await this.call(HELPER_METHODS.close, {}, HELLO_TIMEOUT_MS);
  }

  private call(method: string, params?: Record<string, unknown>, timeoutMs?: number) {
    return callLocal(this.endpoint, { token: this.token, method, params }, { timeoutMs });
  }
}

function isHelperNode(value: unknown): value is HelperNode {
  if (!isPlainObject(value)) return false;
  const { bounds, children } = value;
  return (
    typeof value['class'] === 'string' &&
    Array.isArray(bounds) &&
    bounds.length === 4 &&
    bounds.every((edge) => Number.isFinite(edge)) &&
    ['text', 'desc', 'hint'].every((key) => ['string', 'undefined'].includes(typeof value[key])) &&
    (children === undefined || (Array.isArray(children) && children.every(isHelperNode)))
  );
}

function isHelperTree(value: unknown): value is HelperTree {
  return (
    isPlainObject(value) &&
    (value['package'] === null || typeof value['package'] === 'string') &&
    Number(value['width']) > 0 &&
    Number(value['height']) > 0 &&
    isHelperNode(value['root'])
  );
}

export interface AndroidHelperPortOptions {
  adb: AdbRunner;
  /** 깔려 있어야 하는 보조 앱 파일. 안 주면 이 컴퓨터에서 빌드해 둔 것을 쓴다 */
  apk?: () => string;
}

/** 깔린 보조 앱을 띄우고 연결한다. 설치는 기기를 바꾸는 일이라 사용자가 부르는 setup에만 둔다 */
export function createAndroidHelperPort(options: AndroidHelperPortOptions): AndroidHelperPort {
  const { adb, apk = builtHelperApk } = options;
  return {
    async connect(deviceId) {
      const state = await readHelperState(adb, deviceId, apk());
      if (state === 'missing') {
        return { connected: false, reason: `보조 앱이 안 깔려 있어요. ${SETUP_HINT}` };
      }
      if (state === 'outdated') {
        return {
          connected: false,
          reason: `깔린 보조 앱이 이 컴퓨터에서 빌드한 것과 달라요. ${SETUP_HINT}`,
        };
      }
      return { connected: true, helper: await openSession(adb, deviceId) };
    },
  };
}

async function openSession(adb: AdbRunner, deviceId: string): Promise<AndroidHelper> {
  const token = createSessionToken();
  const socketName = `gestalt-${randomUUID()}`;
  const start = shellCommand([
    ...['am', 'instrument', '-w', '-r', '-e', 'token', token, '-e', 'socket', socketName],
    `${HELPER_PACKAGE}/.HelperInstrumentation`,
  ]);
  // 토큰이 이 컴퓨터의 프로세스 목록에 남지 않게 표준 입력으로 넘긴다
  const instrumentation = adb.start(['-s', deviceId, 'shell', 'sh'], {
    stdin: `exec ${start} </dev/null\n`,
  });

  let port: number | null = null;
  try {
    await instrumentation.waitForOutput(`${HELPER_READY_KEY}=${socketName}`, START_TIMEOUT_MS);
    const forwarded = await adb.run([
      ...['-s', deviceId, 'forward', 'tcp:0', `localabstract:${socketName}`],
    ]);
    port = Number(readOutput(forwarded, '보조 앱에 포트를 잇다가').trim());
    const client = new HelperClient({ host: '127.0.0.1', port }, token);
    await client.ping();
    const close = sessionCloser(adb, deviceId, { client, instrumentation, port });
    return {
      ping: () => client.ping(),
      readTree: () => client.readTree(),
      inputText: (text) => client.inputText(text),
      close,
    };
  } catch (e) {
    const close = sessionCloser(adb, deviceId, { client: null, instrumentation, port });
    await close().catch((failure: unknown) => {
      log(`연결하지 못한 보조 앱을 다 정리하지 못했어요 (${errorMessage(failure)})`);
    });
    throw e;
  }
}

interface OpenSession {
  client: HelperClient | null;
  instrumentation: RunningCommand;
  port: number | null;
}

/** 돌려준 함수를 다시 부르면 전에 실패한 것만 다시 정리한다 */
function sessionCloser(
  adb: AdbRunner,
  deviceId: string,
  { client, instrumentation, port }: OpenSession,
): () => Promise<void> {
  const stopHelper = async (): Promise<void> => {
    try {
      if (client) return await client.requestClose();
    } catch (e) {
      log(`보조 앱이 스스로 끝내지 못해 강제로 꺼요 (${errorMessage(e)})`);
    }
    const stop = await adb.run(['-s', deviceId, 'shell', `am force-stop ${HELPER_PACKAGE}`]);
    readOutput(stop, '보조 앱을 끄다가');
  };
  const removeForward = async (): Promise<void> => {
    if (port === null) return;
    const removed = await adb.run(['-s', deviceId, 'forward', '--remove', `tcp:${port}`]);
    readOutput(removed, '이어 둔 포트를 풀다가');
  };

  let remaining = [stopHelper, () => instrumentation.stop(), removeForward];
  return async () => {
    const failed: typeof remaining = [];
    const reasons: string[] = [];
    for (const step of remaining) {
      try {
        await step();
      } catch (e) {
        failed.push(step);
        reasons.push(errorMessage(e));
      }
    }
    remaining = failed;
    if (reasons.length > 0) throw new DeviceError('failed', reasons.join(', '));
  };
}
