import { ORDER_STATUS_ROLE, statusRole } from '#design-system/theme/status.js';
import { esc } from '#design-system/ui/blick/html.js';
import { renderGroupedList, stateIcon } from '#design-system/ui/blick/render-list.js';
import type { BlickState } from '#design-system/ui/blick/status.js';
import type { FilterKey } from '#design-system/ui/blick/view.js';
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

/** 열린 사람 확인이 있으면 상태와 상관없이 사람 판단 대기다. 상태 값보다 게이트가 더 늦게 바뀐 사실이다 */
export function placeOrder(status: string, hasOpenGate: boolean): OrderPlacement {
  if (hasOpenGate) return OPEN_GATE;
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

interface OrderRow {
  summary: OrderSummary;
  place: OrderPlacement;
}

/**
 * 주문 행. 묶는 방식과 select 필터는 브라우저가 행의 data-* 값으로 다시 가른다.
 * 메타 칸마다 data-meta를 달아 묶는 기준과 같은 값은 화면이 CSS로 숨긴다
 */
export function renderOrderRow({ summary: o, place: p }: OrderRow): string {
  const role = statusRole(ORDER_STATUS_ROLE, o.status);
  const issue = o.issueKey ? ` <span data-meta="ticket">${esc(o.issueKey)}</span>` : '';
  const after = o.waitingForOrders?.length
    ? ` <span data-meta="after">${esc(o.waitingForOrders.map((id) => `${id} 머지 대기`).join(', '))}</span>`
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
    `${issue}${after} <span>보고 ${o.reportCount}</span></span></td></tr>`
  );
}

const COLUMNS = ['상태', '주문'] as const;

/** 상태 세 묶음으로 나눈 목록. 갱신순이라 묶음 안에서도 최근 주문이 위에 온다 */
export function groupOrders(results: LoadedResults): Record<OrderBucket, OrderRow[]> {
  const gated = openGateOrders(results);
  const groups: Record<OrderBucket, OrderRow[]> = { running: [], gate: [], recent: [] };
  const orders = Object.values(results.snapshot.orders).sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
  );
  for (const o of orders) {
    const p = placeOrder(o.status, gated.has(o.id));
    groups[p.bucket].push({ summary: summarize(results, o), place: p });
  }
  return groups;
}

/**
 * browse 목록 조각. 서버는 늘 상태 세 묶음으로 그리고 다른 묶는 방식은 브라우저가 행을 옮겨 다시 묶는다.
 * 고른 묶는 방식은 브라우저에만 있어서 서버가 알 수 없기 때문이다
 */
export function renderOrderList(results: LoadedResults): string {
  const groups = groupOrders(results);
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
      empty: '아직 주문이 없어요.',
      attrs: ` data-mode="state" data-unlinked="${unlinked}"`,
    },
  );
}
