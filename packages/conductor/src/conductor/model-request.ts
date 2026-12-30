import { HANDOFF_MODEL_RE } from '#core/core/constants.js';
import { oneOf } from './command-options.js';
import { oneLine } from './intake.js';
import {
  MODEL_REQUEST_SOURCES,
  ORDER_EFFORTS,
  type ModelRequest,
  type ModelRequestSource,
  type Order,
  type OrderEffort,
} from './types.js';
import { terminalText } from './terminal-text.js';

/** 모델과 effort를 넘길 수 있다고 확인한 유일한 에이전트. 다른 에이전트는 모델 이름과 effort 체계가 다르다 */
const MODEL_AGENT = 'claude';

const REASON_MAX = 200;

export interface ModelRequestInput {
  model?: string | undefined;
  effort?: string | undefined;
  source?: string | undefined;
  reason?: string | undefined;
}

/**
 * 주문에 저장할 모델 요청을 만든다. 값은 오르카 CLI 인자로 그대로 넘어가므로 옵션으로 읽히는 꼴을 막는다.
 * 오르카가 거절하는 것으로 확인한 haiku와 effort 조합은 여기서 미리 거절한다.
 * 그 밖의 조합은 오르카 워커로 띄울 때만 launcher의 modelRejection이 처리한다. 호스트 세션이 띄우는 워커는 이 처리를 거치지 않는다
 */
export function toModelRequest(input: ModelRequestInput): ModelRequest | undefined {
  const { model, effort, source, reason } = input;
  if (model === undefined) {
    if (effort !== undefined || source !== undefined || reason !== undefined)
      throw new Error('--effort, --model-source, --model-reason은 --model과 함께 주세요');
    return undefined;
  }
  if (!HANDOFF_MODEL_RE.test(model))
    throw new Error(
      '--model은 영문자나 숫자로 시작하고 영문자, 숫자, `.`, `_`, `:`, `-`만 쓴 100자 이하 이름으로 적어 주세요(끝에 `[1m]`은 붙일 수 있어요)',
    );
  const level =
    effort === undefined ? undefined : oneOf<OrderEffort>(effort, ORDER_EFFORTS, '--effort');
  if (level && /haiku/i.test(model))
    throw new Error('haiku는 effort를 못 받아요. --effort를 빼거나 다른 모델을 골라 주세요');
  const by = oneOf<ModelRequestSource>(source ?? 'user', MODEL_REQUEST_SOURCES, '--model-source');
  const why = reason === undefined ? '' : oneLine(reason, REASON_MAX);
  if (by === 'recommended' && !why)
    throw new Error('추천으로 고른 모델은 --model-reason에 고른 이유를 한 줄로 적어 주세요');
  return {
    model,
    ...(level ? { effort: level } : {}),
    source: by,
    ...(why ? { reason: why } : {}),
  };
}

export function assertModelAgent(agent: string): void {
  if (agent !== MODEL_AGENT)
    throw new Error(
      `모델과 effort는 ${MODEL_AGENT} 워커에만 정할 수 있어요. 이 주문의 에이전트는 ${agent}예요. --model과 --effort를 빼거나 --agent ${MODEL_AGENT}를 주세요`,
    );
}

/** worker-start에 붙일 인자. 접수 뒤에 설정이 바뀌어 다른 에이전트로 뜨면 값을 싣지 않고 알린다 */
export function modelFlags(
  order: Pick<Order, 'id' | 'modelRequest'>,
  agent: string,
  warnings: string[],
): string[] {
  const req = order.modelRequest;
  if (!req) return [];
  if (agent !== MODEL_AGENT) {
    warnings.push(
      `${order.id}: 워커 에이전트가 ${agent}라 요청한 모델 ${modelText(req)}를 싣지 않고 띄웠어요`,
    );
    return [];
  }
  return ['--model', req.model, ...(req.effort ? ['--effort', req.effort] : [])];
}

/** 호스트 세션이 워커를 띄울 때 넘길 값. 요청이 없으면 키를 아예 안 만든다 */
export function hostModel(order: Pick<Order, 'modelRequest'>): {
  model?: string;
  effort?: OrderEffort;
} {
  const req = order.modelRequest;
  return req ? { model: req.model, ...(req.effort ? { effort: req.effort } : {}) } : {};
}

export function modelText(req: ModelRequest): string {
  return req.effort ? `${req.model}(effort ${req.effort})` : req.model;
}

export const MODEL_SOURCE_LABEL: Record<ModelRequestSource, string> = {
  user: '사용자 지정',
  recommended: '컨덕터 추천',
};

/** 터미널 출력 한 줄. 도는 모델이 아니라 요청한 모델이라고 적는다 */
export function modelRequestLine(req: ModelRequest): string {
  const reason = req.reason ? `. ${terminalText(req.reason)}` : '';
  return `요청한 모델: ${modelText(req)}, ${MODEL_SOURCE_LABEL[req.source]}${reason}`;
}
