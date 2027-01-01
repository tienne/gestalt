import { setTimeout as sleep } from 'node:timers/promises';
import { errorMessage } from '#core/core/errors.js';
import type { Driver, SendResult } from './driver.js';
import { LocalTransportError } from './local-transport.js';
import { centerOf } from './tree.js';
import {
  ABORTED,
  DeviceError,
  type Action,
  type ActionResult,
  type Element,
  type FailReason,
  type Frame,
  type PressedTarget,
  type ScreenTree,
} from './types.js';

/** 화면 전환이 시작되기 전에 읽으면 누르기 전 화면이 나온다 */
export const SETTLE_MS = 500;
/** 앱이 느리면 SETTLE_MS 뒤에도 누르기 전 화면이 나온다. 그대로면 이만큼 더 읽는다 */
const SAME_SCREEN_REREADS = 3;
const SAME_SCREEN_WARNING =
  '누른 뒤에도 화면이 그대로예요. 늦게 바뀔 수 있으니 또 누르지 말고 화면을 다시 읽어 주세요';
const BACK_CHECK_GUIDANCE = '화면을 다시 읽고 앱에 뒤로 가기나 닫기 버튼이 보이는지 확인해 주세요';
const BACK_SAME_SCREEN_WARNING = `뒤로 가기를 보낸 뒤에도 화면이 그대로예요. ${BACK_CHECK_GUIDANCE}`;
const INPUT_SCREEN_WARNING =
  '정해진 시간 안에 입력 뒤 화면이 안정됐는지 확인하지 못했어요. 화면을 다시 읽어 주세요';
const INPUT_SCREEN_POLL_MS = 150;
// 입력 뒤 키보드가 다시 뜨기까지 같은 중간 화면이 약 1.9초 이어질 수 있다.
const INPUT_SCREEN_QUIET_MS = 2_000;
const INPUT_SCREEN_LIMIT_MS = 5_000;
const BACK_SCREEN_LIMIT_MS = 5_000;
const SUGGESTION_LIMIT = 5;

export type SendAction = Extract<
  Action,
  { type: 'tap' | 'input_text' | 'swipe' | 'back' | 'launch_app' }
>;

/** 중단됐을 때 기기에 어디까지 보냈는지 알려고 남기는 기록 */
export interface SendProgress {
  sending?: boolean;
  sent?: SendResult;
  pressedTarget?: PressedTarget;
}

export interface ActionLoopOptions {
  signal?: AbortSignal;
  settleMs?: number;
  progress?: SendProgress;
}

interface FoundElement {
  element: Element;
  warnings: string[];
}

/**
 * 조작을 한 번 보내고 화면을 다시 읽어 싣는다.
 * 결과가 unknown이어도 다시 보내지 않는다. 화면을 못 읽어도 조작 결과는 바꾸지 않고 경고로 남긴다.
 */
export async function runSendAction(
  driver: Driver,
  deviceId: string,
  action: SendAction,
  { signal, settleMs = SETTLE_MS, progress = {} }: ActionLoopOptions = {},
): Promise<ActionResult> {
  const warnings: string[] = [];
  let pressedTarget: PressedTarget | undefined;
  let before: ScreenTree | undefined;
  const iosBack = driver.platform === 'ios' && action.type === 'back';
  if (action.type === 'tap') {
    if ('targetLabel' in action) {
      before = await driver.readScreen(deviceId);
      const found = findByLabel(before, action.targetLabel);
      if ('failReason' in found) {
        return { status: 'not_sent', warnings, failReason: found.failReason };
      }
      const { label, frame } = found.element;
      pressedTarget = { label, coordinates: centerOf(frame) };
      warnings.push(...found.warnings);
    } else {
      pressedTarget = { coordinates: action.coordinates };
    }
  }
  if (iosBack && !signal?.aborted) {
    const failReason = await driver.prepareForBack?.(deviceId);
    if (failReason) return { status: 'not_sent', warnings, failReason };
    if (signal?.aborted) return { status: 'not_sent', warnings, failReason: ABORTED };
    try {
      before = await driver.readScreen(deviceId);
    } catch (e) {
      warnings.push(`뒤로 가기 전 화면을 못 읽었어요 (${errorMessage(e)})`);
    }
  }
  // 화면을 읽는 사이에 중단했으면 아직 아무것도 안 눌렀으니 여기서 멈춘다
  if (signal?.aborted) {
    return { status: 'not_sent', warnings, failReason: ABORTED };
  }

  progress.sending = true;
  if (pressedTarget) progress.pressedTarget = pressedTarget;
  const sent = await send(driver, deviceId, action, pressedTarget);
  progress.sent = sent;
  warnings.push(...(sent.warnings ?? []));
  const result: ActionResult = {
    status: sent.status,
    warnings,
    ...(sent.failReason && { failReason: sent.failReason }),
  };
  if (sent.status === 'not_sent') return result;
  if (pressedTarget) result.pressedTarget = pressedTarget;
  if (signal?.aborted) return result;

  try {
    if (driver.platform === 'ios' && action.type === 'input_text') {
      await readSettledInput(driver, deviceId, result, signal);
      return result;
    }
    if (iosBack) {
      await readAfterBack(driver, deviceId, before, result, settleMs, signal);
      return result;
    }
    for (let reads = 0; reads <= SAME_SCREEN_REREADS; reads++) {
      await sleep(settleMs);
      if (reads > 0 && signal?.aborted) break;
      result.screenAfter = await driver.readScreen(deviceId);
      if (!before || !sameScreen(before, result.screenAfter)) return result;
    }
    warnings.push(SAME_SCREEN_WARNING);
  } catch (e) {
    warnings.push(`조작한 뒤 화면을 다시 못 읽었어요 (${errorMessage(e)})`);
    if (iosBack && before && result.screenAfter) {
      warnings.push(`마지막으로 읽은 화면이 뒤로 가기 전과 같아요. ${BACK_CHECK_GUIDANCE}`);
    }
  }
  return result;
}

function remainingMs(deadline: number): number {
  return Math.max(0, Math.floor(deadline - performance.now()));
}

async function readAfterBack(
  driver: Driver,
  deviceId: string,
  before: ScreenTree | undefined,
  result: ActionResult,
  settleMs: number,
  signal?: AbortSignal,
): Promise<void> {
  const deadline = performance.now() + BACK_SCREEN_LIMIT_MS;
  for (let reads = 0; reads <= SAME_SCREEN_REREADS; reads++) {
    await sleep(Math.min(settleMs, remainingMs(deadline)));
    if (signal?.aborted) return;
    const remaining = remainingMs(deadline);
    if (remaining === 0) {
      throw new DeviceError('timeout', '확인 시간이 지났어요. 화면을 다시 읽어 주세요');
    }
    result.screenAfter = await driver.readScreen(deviceId, remaining);
    if (!before || !sameIosScreen(before, result.screenAfter)) return;
  }
  result.warnings.push(BACK_SAME_SCREEN_WARNING);
}

async function readSettledInput(
  driver: Driver,
  deviceId: string,
  result: ActionResult,
  signal?: AbortSignal,
): Promise<void> {
  const deadline = performance.now() + INPUT_SCREEN_LIMIT_MS;
  let candidate: ScreenTree | undefined;
  let stableSince = 0;
  let lastReadError: string | undefined;
  while (!signal?.aborted) {
    const remaining = remainingMs(deadline);
    if (remaining < INPUT_SCREEN_POLL_MS) break;
    try {
      // 응답이 늦게 올 수 있으므로 확인 조회를 시작한 시각까지의 간격을 본다.
      const readStartedAt = performance.now();
      const screen = await driver.readScreen(deviceId, remaining);
      const now = performance.now();
      result.screenAfter = screen;
      lastReadError = undefined;
      if (now >= deadline) break;
      if (!candidate || !sameIosScreen(candidate, screen)) {
        candidate = screen;
        stableSince = now;
      } else if (readStartedAt - stableSince >= INPUT_SCREEN_QUIET_MS) {
        return;
      }
    } catch (e) {
      if (!(e instanceof DeviceError)) throw e;
      if (e.code === 'timeout') break;
      const disconnected =
        e.cause instanceof LocalTransportError && e.cause.code === 'connection_failed';
      if (e.code !== 'failed' && !disconnected) throw e;
      candidate = undefined;
      lastReadError = e.message;
    }
    await sleep(Math.min(INPUT_SCREEN_POLL_MS, remainingMs(deadline)));
  }
  if (!signal?.aborted) {
    result.warnings.push(
      lastReadError ? `${INPUT_SCREEN_WARNING} (${lastReadError})` : INPUT_SCREEN_WARNING,
    );
  }
}

function send(
  driver: Driver,
  deviceId: string,
  action: SendAction,
  pressedTarget: PressedTarget | undefined,
): Promise<SendResult> {
  switch (action.type) {
    case 'tap':
      return driver.tap(deviceId, pressedTarget!.coordinates);
    case 'input_text':
      return driver.inputText(deviceId, action.text);
    case 'swipe':
      return driver.swipe(deviceId, action.from, action.to, action.durationMs);
    case 'back':
      return driver.back(deviceId);
    case 'launch_app':
      return driver.launchApp(deviceId, action.appId);
  }
}

function sameScreen(before: ScreenTree, after: ScreenTree): boolean {
  return (
    before.foregroundApp === after.foregroundApp &&
    JSON.stringify(before.elements) === JSON.stringify(after.elements)
  );
}

function sameIosScreen(before: ScreenTree, after: ScreenTree): boolean {
  const { width, height } = before.screenSize;
  return (
    before.foregroundApp === after.foregroundApp &&
    width === after.screenSize.width &&
    height === after.screenSize.height &&
    before.elements.length === after.elements.length &&
    before.elements.every(({ frame, ...element }, index) => {
      const { frame: next, ...nextElement } = after.elements[index]!;
      // XCTest는 같은 자리도 소수점 좌표를 조금씩 다르게 돌려준다.
      return (
        JSON.stringify(element) === JSON.stringify(nextElement) &&
        Math.abs(frame.x - next.x) <= 1 &&
        Math.abs(frame.y - next.y) <= 1 &&
        Math.abs(frame.width - next.width) <= 1 &&
        Math.abs(frame.height - next.height) <= 1
      );
    })
  );
}

function normalized(label: string): string {
  return label.normalize('NFC').replace(/\s+/g, ' ').trim();
}

function findByLabel(
  screen: ScreenTree,
  targetLabel: string,
): FoundElement | { failReason: FailReason } {
  const wanted = normalized(targetLabel);
  if (wanted === '') return invalid('누를 요소의 라벨이 비어 있어요');

  const matching = screen.elements.filter((element) => normalized(element.label) === wanted);
  if (matching.length === 0) return invalid(notFoundMessage(screen, wanted));

  const enabled = matching.filter((element) => element.enabled);
  const candidates = enabled.length > 0 ? enabled : matching;
  const target = innermost(candidates);
  if (!target) {
    const places = candidates.map(({ frame }) => {
      const { x, y } = centerOf(frame);
      return `${x},${y}`;
    });
    return invalid(
      `'${targetLabel}' 라벨이 ${candidates.length}곳에 있어요. 좌표로 골라 주세요: ${places.join(' / ')}`,
    );
  }
  const warnings = target.enabled ? [] : ['꺼져 있는 요소라 눌러도 반응이 없을 수 있어요'];
  return { element: target, warnings };
}

function invalid(message: string): { failReason: FailReason } {
  return { failReason: new DeviceError('invalid_input', message).failReason };
}

function notFoundMessage(screen: ScreenTree, wanted: string): string {
  const similar = screen.elements
    .map((element) => normalized(element.label))
    .filter((label) => label !== '' && (label.includes(wanted) || wanted.includes(label)));
  const suggestions = [...new Set(similar)].slice(0, SUGGESTION_LIMIT);
  const hint = suggestions.length > 0 ? ` 비슷한 라벨: ${suggestions.join(', ')}` : '';
  return `지금 화면에 '${wanted}' 라벨이 없어요.${hint}`;
}

/** 버튼과 그 안의 글자가 같은 라벨로 나오면 같은 자리다. 서로 떨어져 있으면 고르지 않는다 */
function innermost(elements: readonly Element[]): Element | undefined {
  const areaOf = ({ frame }: Element): number => frame.width * frame.height;
  const smallest = [...elements].sort((a, b) => areaOf(a) - areaOf(b))[0];
  if (!smallest) return undefined;
  return elements.every(({ frame }) => contains(frame, smallest.frame)) ? smallest : undefined;
}

function contains(outer: Frame, inner: Frame): boolean {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height
  );
}
