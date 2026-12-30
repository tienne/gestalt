import { ORDER_STATUS_ROLE, statusRole } from '#design-system/theme/status.js';
import { esc } from '#design-system/ui/blick/html.js';
import { renderGroupedList, stateIcon } from '#design-system/ui/blick/render-list.js';
import type { BlickState } from '#design-system/ui/blick/status.js';
import type { FilterKey } from '#design-system/ui/blick/view.js';
import type { DecisionKind } from '#core/core/decision.js';
import {
  DECISION_KIND_LABEL,
  type OpenDecision,
  type OpenDecisions,
} from '../conductor/decisions.js';
import { modelText } from '../conductor/model-request.js';
import { summarize, type LoadedResults, type OrderSummary } from '../conductor/results.js';
import type { OrderStatus } from '../conductor/types.js';

/** browse 목록의 기본 묶음. 키는 Blick 묶음 키와 같다 */
export type OrderBucket = 'running' | 'gate' | 'recent';

export const BUCKET_ORDER: readonly OrderBucket[] = ['running', 'gate', 'recent'];

/** 머리에 도는 표시를 다는 묶음. 서버가 그릴 때와 화면이 다시 묶을 때 둘 다 이 값을 본다 */
export const SPINNER_BUCKET: OrderBucket = 'running';

export const BUCKET_LABEL: Record<OrderBucket, string> = {
  running: '진행 중',
  gate: '사람 판단 대기',
  recent: '최근',
};

export interface OrderPlacement {
  bucket: OrderBucket;
  /** 행의 data-state. Blick 필터 칩(진행 중, 사람 대기, 완료)이 이 값으로 거른다 */
  state: BlickState;
  /** 아이콘 모양. 대기열과 거둔 주문은 칩은 같아도 모양을 다르게 둔다 */
  icon: BlickState;
  /** 아이콘의 스크린 리더 글자 */
  label: string;
}

const place = (
  bucket: OrderBucket,
  state: BlickState,
  icon: BlickState,
  label: string,
): OrderPlacement => ({
  bucket,
  state,
  icon,
  label,
});

/**
 * 주문 상태별 자리. 칩과 묶음이 어긋나지 않게 묶음마다 data-state를 하나로 맞춘다.
 * 대기열(queued)은 사람이 손댈 일 없이 컨덕터가 집어 갈 일이라 진행 중에 둔다.
 * 머지(merged)는 코드 쪽 일이 끝났고 배포와 지라 처리만 남아서 최근에 둔다
 */
export const STATUS_PLACEMENT: Record<OrderStatus, OrderPlacement> = {
  running: place('running', 'running', 'running', '진행 중'),
  queued: place('running', 'running', 'idle', '대기열'),
  'human-owned': place('running', 'running', 'running', '사람이 맡음'),
  'waiting-gate': place('gate', 'gate', 'gate', '사람 판단 대기'),
  escalated: place('gate', 'gate', 'gate', '사람 판단 대기'),
  merged: place('recent', 'done', 'done', '머지됨'),
  done: place('recent', 'done', 'done', '완료'),
  failed: place('recent', 'failed', 'failed', '실패'),
  cancelled: place('recent', 'idle', 'idle', '취소'),
  parked: place('recent', 'idle', 'idle', '보류'),
};

const OPEN_GATE = STATUS_PLACEMENT['waiting-gate'];
// 저장소에 표에 없는 상태가 실려 있으면 도는지 멈췄는지 추정하지 않고 최근에 '모름'으로 둔다
const UNKNOWN = place('recent', 'idle', 'idle', '모름');

/**
 * 열린 게이트나 답을 기다리는 결정이 있으면 상태와 상관없이 사람 판단 대기다. 상태 값보다 이쪽이 더 늦게 바뀐 사실이다
 */
export function placeOrder(status: string, waitsForPerson: boolean): OrderPlacement {
  if (waitsForPerson) return OPEN_GATE;
  return Object.hasOwn(STATUS_PLACEMENT, status)
    ? STATUS_PLACEMENT[status as OrderStatus]
    : UNKNOWN;
}

export function openGateOrders(results: LoadedResults): Set<string> {
  const ids = new Set<string>();
  for (const g of Object.values(results.snapshot.gates)) {
    if (g.status === 'open' && g.orderId) ids.add(g.orderId);
  }
  return ids;
}

/** 주문마다 걸린 결정의 종류. 같은 종류가 여럿이면 하나로 모은다 */
function decisionKindsByOrder(decisions: readonly OpenDecision[]): Map<string, Set<DecisionKind>> {
  const kinds = new Map<string, Set<DecisionKind>>();
  for (const { decision } of decisions) {
    if (decision.owner === null) continue;
    kinds.set(decision.owner, (kinds.get(decision.owner) ?? new Set()).add(decision.kind));
  }
  return kinds;
}

interface OrderRow {
  summary: OrderSummary;
  place: OrderPlacement;
  /** 이 주문에 걸린, 답을 기다리는 결정의 종류 */
  waitingKinds?: ReadonlySet<DecisionKind>;
}

/**
 * 주문 행. 묶는 방식과 select 필터는 브라우저가 행의 data-* 값으로 다시 가른다.
 * 메타 칸마다 data-meta를 달아 묶는 기준과 같은 값은 화면이 CSS로 숨긴다
 */
export function renderOrderRow({ summary: o, place: p, waitingKinds }: OrderRow): string {
  const role = statusRole(ORDER_STATUS_ROLE, o.status);
  const issue = o.issueKey ? ` <span data-meta="ticket">${esc(o.issueKey)}</span>` : '';
  const after = o.waitingForOrders?.length
    ? ` <span data-meta="after">${esc(o.waitingForOrders.map((id) => `${id} 머지 대기`).join(', '))}</span>`
    : '';
  const model = o.modelRequest
    ? ` <span data-meta="model">요청한 모델 ${esc(modelText(o.modelRequest))}</span>`
    : '';
  const waiting = waitingKinds?.size
    ? ` <span data-meta="decision">${[...waitingKinds].map((k) => `${esc(DECISION_KIND_LABEL[k])} 대기`).join(', ')}</span>`
    : '';
  return (
    `<tr class="blick-row" data-id="${esc(o.id)}" data-state="${p.state}" data-bucket="${p.bucket}"` +
    ` data-status="${esc(o.status)}" data-repo="${esc(o.repo)}" data-issue="${esc(o.issueKey ?? '')}"` +
    ` data-pr="${esc(o.prRef ?? '')}" data-updated="${esc(o.updatedAt)}">` +
    `<td class="blick-c-icon">${stateIcon(p.icon, false, { label: p.label })}</td>` +
    `<td class="blick-c-title"><a class="blick-link" href="#order/${encodeURIComponent(o.id)}">${esc(o.title || '(제목 없음)')}</a>` +
    `<span class="order-meta"><span class="vs-badge vs-badge-${role}" data-meta="status">${esc(o.status)}</span>` +
    ` <span data-meta="repo">${esc(o.repo)}</span>` +
    ` <time data-meta="date" data-stamp="date" datetime="${esc(o.updatedAt)}">${esc(o.updatedAt.slice(0, 10))}</time>` +
    `${issue}${model}${after}${waiting} <span>보고 ${o.reportCount}</span></span></td></tr>`
  );
}

const COLUMNS = ['상태', '주문'] as const;

/** 상태 세 묶음으로 나눈 목록. 갱신순이라 묶음 안에서도 최근 주문이 위에 온다 */
export function groupOrders(
  results: LoadedResults,
  decisions: readonly OpenDecision[] = [],
): Record<OrderBucket, OrderRow[]> {
  const gated = openGateOrders(results);
  const kinds = decisionKindsByOrder(decisions);
  const groups: Record<OrderBucket, OrderRow[]> = { running: [], gate: [], recent: [] };
  const orders = Object.values(results.snapshot.orders).sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
  );
  for (const o of orders) {
    const waitingKinds = kinds.get(o.id);
    const p = placeOrder(o.status, gated.has(o.id) || waitingKinds !== undefined);
    groups[p.bucket].push({
      summary: summarize(results, o),
      place: p,
      ...(waitingKinds ? { waitingKinds } : {}),
    });
  }
  return groups;
}

function renderDecisionItem(results: LoadedResults, { decision, createdAt }: OpenDecision): string {
  const order = decision.owner === null ? undefined : results.snapshot.orders[decision.owner];
  const target = order
    ? `<a href="#order/${encodeURIComponent(order.id)}" data-keep="decision:${esc(decision.id)}">${esc(order.title || '(제목 없음)')}</a>`
    : '<span>이어진 주문 없음</span>';
  return (
    `<li data-decision="${esc(decision.id)}"><span class="vs-badge vs-badge-warning">${esc(DECISION_KIND_LABEL[decision.kind])}</span> ` +
    `${target} <code>${esc(decision.id)}</code> ` +
    `<time data-stamp="full" datetime="${esc(createdAt)}">${esc(createdAt)}</time></li>`
  );
}

/**
 * 답을 기다리는 결정 안내. 묶는 방식을 바꾸면 화면이 표의 tbody를 다시 만들고 표의 행 수가 곧 주문 수라서 표 밖에 그린다.
 * 질문에는 명령과 작업 폴더 경로가 들어 있고 이 목록은 남에게 넘기는 파일(--out)에도 실려서 질문과 못 읽은 이유는
 * 싣지 않고 볼 수 있는 명령을 적는다
 */
export function renderDecisionNotice(
  results: LoadedResults,
  { decisions, warning }: OpenDecisions,
): string {
  const unread = warning
    ? '<p class="blick-notice" role="status">기다리는 결정 목록을 다 읽지 못해서 빠진 결정이 있을 수 있어요. 이유는 <code>gestalt conductor status</code>에 나와요.</p>'
    : '';
  if (decisions.length === 0) return unread;
  return (
    `${unread}<details class="order-decisions" data-keep="decisions-fold"><summary data-keep="decisions-toggle"><strong>답을 기다리는 결정 ${decisions.length}</strong></summary>` +
    `<ul tabindex="0" data-keep="decisions" aria-label="답을 기다리는 결정">${decisions.map((d) => renderDecisionItem(results, d)).join('')}</ul>` +
    '<p class="blick-notice">질문은 <code>gestalt conductor status</code>로 보고 <code>gestalt conductor decision resolve &lt;id&gt;</code>로 답해요.</p></details>'
  );
}

/**
 * browse 목록 조각. 서버는 늘 상태 세 묶음으로 그리고 다른 묶는 방식은 브라우저가 행을 옮겨 다시 묶는다.
 * 고른 묶는 방식은 브라우저에만 있어서 서버가 알 수 없기 때문이다
 */
export function renderOrderList(
  results: LoadedResults,
  open: OpenDecisions = { decisions: [] },
): string {
  const groups = groupOrders(results, open.decisions);
  const rows = BUCKET_ORDER.flatMap((k) => groups[k]);
  const counts: Record<FilterKey, number> = {
    all: rows.length,
    running: groups.running.length,
    gate: groups.gate.length,
    done: groups.recent.length,
  };
  const unlinked = results.files.filter((f) => !f.orderId).length;
  return renderGroupedList(
    BUCKET_ORDER.filter((k) => groups[k].length > 0).map((k) => ({
      key: k,
      label: BUCKET_LABEL[k],
      rows: groups[k],
      ...(k === SPINNER_BUCKET ? { spinner: true } : {}),
    })),
    {
      columns: COLUMNS,
      renderRow: renderOrderRow,
      counts,
      notice: renderDecisionNotice(results, open),
      empty: '아직 주문이 없어요.',
      attrs: ` data-mode="state" data-unlinked="${unlinked}"`,
    },
  );
}
