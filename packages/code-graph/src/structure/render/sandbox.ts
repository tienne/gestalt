import type { QuickJSWASMModule } from 'quickjs-emscripten';
import { parseScene, type Scene } from './scene.js';
import { errorMessage } from '#core/core/errors.js';

/**
 * 렌더러 JS를 도는 샌드박스. QuickJS를 WebAssembly로 띄워 Node와 힙을 나누지 않는다.
 * 호스트 함수를 하나도 넘기지 않아서 렌더러 안에는 require, process, fetch, 타이머, 모듈 로더가 없다.
 * 파일과 네트워크에 닿을 길이 없고 입력은 JSON 글자로만 들어가고 출력도 JSON 글자로만 나온다.
 * Node의 vm은 같은 프로세스 객체에 닿을 길이 있어 샌드박스로 쓰지 않는다
 */

export interface SandboxLimits {
  /** 렌더러 한 번이 돌 수 있는 시간 */
  timeoutMs: number;
  /** QuickJS 힙 상한 */
  memoryBytes: number;
  /** 스택 상한. 끝없는 재귀를 끊는다 */
  stackBytes: number;
  /** 렌더러가 돌려주는 JSON 글자 수 상한 */
  maxOutputChars: number;
}

const MIB = 1024 * 1024;

export const DEFAULT_SANDBOX_LIMITS: SandboxLimits = {
  timeoutMs: 5_000,
  memoryBytes: 64 * MIB,
  stackBytes: MIB,
  maxOutputChars: 8 * MIB,
};

export class RendererError extends Error {
  constructor(
    readonly renderer: string,
    message: string,
  ) {
    super(`렌더러 ${renderer}: ${message}`);
    this.name = 'RendererError';
  }
}

let modulePromise: Promise<QuickJSWASMModule> | undefined;

/** WebAssembly 모듈은 한 번만 읽는다. 렌더러마다 런타임은 새로 만들어 힙을 나누지 않는다 */
function quickjs(): Promise<QuickJSWASMModule> {
  modulePromise ??= import('quickjs-emscripten').then((m) => m.getQuickJS());
  return modulePromise;
}

function errorText(dumped: unknown): string {
  if (dumped && typeof dumped === 'object' && 'message' in dumped) {
    return String((dumped as { message: unknown }).message);
  }
  return String(dumped);
}

/**
 * 렌더러 코드를 돌려 `render(input)`이 돌려준 값을 받는다. 코드는 전역 함수 `render`를 정의해야 한다.
 * 시간이나 메모리 상한을 넘기거나 던지면 RendererError로 던진다
 */
export async function runInSandbox(
  rendererId: string,
  code: string,
  input: unknown,
  limits: SandboxLimits = DEFAULT_SANDBOX_LIMITS,
): Promise<unknown> {
  const QuickJS = await quickjs();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(limits.memoryBytes);
  runtime.setMaxStackSize(limits.stackBytes);
  const deadline = Date.now() + limits.timeoutMs;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  const context = runtime.newContext();
  try {
    const loaded = context.evalCode(code, `${rendererId}.js`);
    if (loaded.error) {
      const message = errorText(context.dump(loaded.error));
      loaded.error.dispose();
      throw new RendererError(rendererId, `코드를 읽다 실패했습니다: ${message}`);
    }
    loaded.value.dispose();

    const inputHandle = context.newString(JSON.stringify(input));
    context.setProp(context.global, '__gestaltInput', inputHandle);
    inputHandle.dispose();
    const called = context.evalCode(
      `typeof render !== 'function' ? undefined : JSON.stringify(render(JSON.parse(__gestaltInput)))`,
      'call.js',
    );
    if (called.error) {
      const message = errorText(context.dump(called.error));
      called.error.dispose();
      throw new RendererError(rendererId, message);
    }
    const out: unknown = context.dump(called.value);
    called.value.dispose();
    if (out === undefined) throw new RendererError(rendererId, '전역 함수 render가 없습니다');
    if (typeof out !== 'string')
      throw new RendererError(rendererId, 'render가 값을 안 돌려줬습니다');
    if (out.length > limits.maxOutputChars) {
      throw new RendererError(rendererId, `출력이 ${limits.maxOutputChars}자를 넘습니다`);
    }
    return JSON.parse(out) as unknown;
  } finally {
    context.dispose();
    runtime.dispose();
  }
}

/** 렌더러를 돌려 검사한 그림을 받는다 */
export async function renderScene(
  rendererId: string,
  code: string,
  input: unknown,
  limits?: SandboxLimits,
): Promise<Scene> {
  const value = await runInSandbox(rendererId, code, input, limits);
  try {
    return parseScene(value);
  } catch (e) {
    throw new RendererError(rendererId, errorMessage(e));
  }
}
