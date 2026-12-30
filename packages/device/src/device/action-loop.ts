import { setTimeout as sleep } from 'node:timers/promises';
import { errorMessage } from '#core/core/errors.js';
import type { Driver, SendResult } from './driver.js';
import { centerOf } from './tree.js';
import {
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
    for (let reads = 0; reads <= SAME_SCREEN_REREADS; reads++) {
      await sleep(settleMs);
      if (reads > 0 && signal?.aborted) break;
      result.screenAfter = await driver.readScreen(deviceId);
      if (!before || !sameScreen(before, result.screenAfter)) return result;
    }
    warnings.push(SAME_SCREEN_WARNING);
  } catch (e) {
    warnings.push(`조작한 뒤 화면을 다시 못 읽었어요 (${errorMessage(e)})`);
  }
  return result;
}

export const ABORTED: FailReason = { code: 'failed', message: '도중에 중단했어요' };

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
