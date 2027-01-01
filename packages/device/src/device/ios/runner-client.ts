import { isPlainObject } from '#core/core/json-file.js';
import {
  callLocal,
  LocalTransportError,
  type LocalEndpoint,
  type UsbEndpoint,
} from '../local-transport.js';
import type { Point } from '../types.js';
import { RUNNER_METHODS } from './runner-protocol.js';
import { isRunnerTree, type RunnerTree } from './runner-tree.js';

export const RUNNER_HELLO_TIMEOUT_MS = 3_000;
/** XCUITest는 화면이 멈추기를 기다렸다가 읽고 누른다. 컴퓨터가 바쁘면 읽기 한 번에 10초를 넘기도 한다 */
const REQUEST_TIMEOUT_MS = 30_000;
/** 러너가 앱이 앞으로 나오기를 10초씩 두 번 기다린다 */
const LAUNCH_TIMEOUT_MS = 45_000;
/** 글자를 하나씩 눌러서 긴 글은 그만큼 오래 걸린다 */
const TYPE_TIMEOUT_PER_CHARACTER_MS = 300;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** 떠 있는 러너에 토큰을 실어 요청한다. 실패는 LocalTransportError로 던지고 다시 보내지 않는다 */
export class RunnerClient {
  constructor(
    private readonly endpoint: LocalEndpoint | UsbEndpoint,
    private readonly token: string,
  ) {}

  async hello(): Promise<void> {
    await this.call(RUNNER_METHODS.hello, {}, RUNNER_HELLO_TIMEOUT_MS);
  }

  async readTree(timeoutMs?: number): Promise<RunnerTree> {
    const tree = await this.call(RUNNER_METHODS.readTree, {}, timeoutMs);
    if (isRunnerTree(tree)) return tree;
    throw new LocalTransportError('bad_response', '러너가 보낸 화면을 읽을 수 없어요', true);
  }

  async tap({ x, y }: Point): Promise<void> {
    await this.call(RUNNER_METHODS.tap, { x, y });
  }

  async inputText(text: string): Promise<void> {
    const timeoutMs = REQUEST_TIMEOUT_MS + [...text].length * TYPE_TIMEOUT_PER_CHARACTER_MS;
    await this.call(RUNNER_METHODS.inputText, { text }, timeoutMs);
  }

  async swipe(from: Point, to: Point, durationMs?: number): Promise<void> {
    const params = { fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, durationMs };
    await this.call(RUNNER_METHODS.swipe, params, REQUEST_TIMEOUT_MS + (durationMs ?? 0));
  }

  async back(): Promise<void> {
    await this.call(RUNNER_METHODS.back);
  }

  async launchApp(bundleId: string): Promise<void> {
    await this.call(RUNNER_METHODS.launchApp, { bundleId }, LAUNCH_TIMEOUT_MS);
  }

  async capture(): Promise<Buffer> {
    const result = await this.call(RUNNER_METHODS.capture);
    const encoded = isPlainObject(result) ? result['png'] : undefined;
    const png = Buffer.from(typeof encoded === 'string' ? encoded : '', 'base64');
    if (png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return png;
    throw new LocalTransportError('bad_response', '러너가 캡처 이미지를 안 돌려줬어요', true);
  }

  async requestClose(): Promise<void> {
    await this.call(RUNNER_METHODS.close, {}, RUNNER_HELLO_TIMEOUT_MS);
  }

  private call(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs: number = REQUEST_TIMEOUT_MS,
  ): Promise<unknown> {
    return callLocal(this.endpoint, { token: this.token, method, params }, { timeoutMs });
  }
}
