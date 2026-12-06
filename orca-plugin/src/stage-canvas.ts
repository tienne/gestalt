// packages/design-system/src/ui/blick/stage-canvas.ts와 그 의존 조각을 옮겨 둔 복사본.
// 오르카 플러그인은 레포 코드를 import하지 못해서 터미널 상세 캔버스를 그리려면 렌더 코드를 플러그인 안에 둬야 한다.
// 원본을 고치면 여기도 같이 고친다. tests/unit/conductor/orca-plugin-stage.test.ts가 같은 모델을 양쪽에 넣어 마크업과 상수를 맞춰 본다.
// 원본 글자를 그대로 붙여 넣을 수 있게 다른 플러그인 파일과 달리 원본 서식(세미콜론)을 따른다.
// 이 파일은 import를 두지 않는다. 대조 테스트가 레포 쪽에서 바로 불러 쓴다

// ---- theme/status.ts ----
export type StatusRole = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

// ---- ui/blick/html.ts ----
/** 글자와 속성 값 양쪽에 넣어도 되게 바꾼다 */
export function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 세션 ID 앞 여덟 글자. 목록에서 줄을 덜 차지하게 줄이고 전체는 title로 남긴다 */
export function shortId(id: string): string {
  return id.length > 8 ? id.slice(0, 8) : id;
}

/** style과 좌표 속성에 넣을 숫자. NaN이나 Infinity가 마크업에 그대로 새지 않게 0으로 둔다 */
export function finite(n: number): number {
  return Number.isFinite(n) ? n : 0;
}

// ---- ui/blick/status.ts ----
/** 목록 아이콘과 묶음이 쓰는 다섯 상태. 상태 색 역할 하나에 하나씩 대응한다 */
export type BlickState = 'running' | 'gate' | 'done' | 'failed' | 'idle';

export const ROLE_BY_STATE: Record<BlickState, StatusRole> = {
  running: 'info',
  gate: 'warning',
  done: 'success',
  failed: 'danger',
  idle: 'neutral',
};

export const STATE_LABEL: Record<BlickState, string> = {
  running: '진행 중',
  gate: '사람 판단 대기',
  done: '성공',
  failed: '실패',
  idle: '시작 전',
};

// ---- ui/blick/view.ts ----
export const CARD_W = 264;
export const CARD_H = 124;
export const CANVAS_PAD = 16;
export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 1.5;

export interface StageQa {
  question: string;
  /** 답을 안 받았거나 답이 공백뿐이면 비어 있다 */
  answer?: string;
}

export type StageKey = 'interview' | 'spec';

/** interview나 spec 단계 카드를 펼치면 보이는 질문 답변 */
export interface StageDetail {
  key: StageKey;
  /** null은 단계는 지났는데 로컬에서 기록을 못 찾은 경우다. 빈 배열과 달리 '모름'으로 그린다 */
  items: StageQa[] | null;
}

// ---- ui/blick/render-detail.ts ----
export const SPINNER = '<span class="vs-activity" aria-hidden="true"></span>';

// uiAttrs('button', 'root')가 찍는 속성을 글자로 옮겼다
export const CAMERA_BAR =
  '<div class="blick-cam" role="toolbar" aria-label="캔버스 보기">' +
  '<button type="button" data-scope="button" data-part="root" data-cam="out" aria-label="축소">−</button>' +
  '<output class="blick-cam-zoom" data-cam-zoom aria-live="off">100%</output>' +
  '<button type="button" data-scope="button" data-part="root" data-cam="in" aria-label="확대">+</button>' +
  '<button type="button" data-scope="button" data-part="root" data-state="on" data-cam="fit" aria-pressed="true">화면 맞춤</button>' +
  '</div>';

/** 로컬에 없는 값. 추정하거나 기본값으로 채우지 않고 이 글자로 그린다 */
export const UNKNOWN = '<span data-unknown>모름</span>';

// ---- ui/blick/render-list.ts ----
// 주소는 컨덕터 주문 상태에서 그대로 읽어 온 값이라 javascript: 같은 스킴이나 다른 호스트로 새지 않게 모양을 좁힌다.
// 브라우저는 주소 안의 공백과 제어 문자를 지우고 역슬래시를 슬래시로 읽어서 그런 글자가 있으면 아예 받지 않는다
const ORDER_HREF = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|#|$)/;
const ORDER_HREF_BAD = /[\s\\\p{Cc}]/u;

/** 127.0.0.1이나 localhost의 http 주소인지. 다른 서버 화면으로 가는 링크는 이 모양만 그린다 */
export function isLocalHref(href: string): boolean {
  return !ORDER_HREF_BAD.test(href) && ORDER_HREF.test(href);
}

// ---- ui/blick/stage.ts ----
/** items가 null이면 '모름', 빈 배열이면 기록이 없다는 문구, 그 밖이면 질문과 답 목록을 그린다 */
export function renderStageQa(stage: StageDetail): string {
  if (stage.items === null) return '<p class="blick-qa-none" data-unknown>모름</p>';
  if (stage.items.length === 0) return '<p class="blick-qa-none">기록된 질문이 없어요.</p>';
  const items = stage.items
    .map(
      (item) =>
        `<div><dt class="blick-qa-q">${esc(item.question)}</dt>` +
        (item.answer === undefined
          ? '<dd class="blick-qa-a is-empty">답 없음</dd>'
          : `<dd class="blick-qa-a">${esc(item.answer)}</dd>`) +
        '</div>',
    )
    .join('');
  return `<dl class="blick-qa">${items}</dl>`;
}

// ---- ui/blick/stage-canvas.ts ----
/**
 * 주문 하나의 스킬 체인을 단계 카드로 늘어놓는 캔버스. 컨덕터 browse 상세가 쓴다.
 * 카드 모양과 카메라는 Blick 실행 캔버스를 따르고 카드를 펼치면 단계별 세부가 아래로 열린다.
 *
 * 값은 전부 화면용 모델로 받는다. 로컬에서 못 찾은 값은 null로 와서 '모름'으로 그린다
 */

export type StageKind = 'interview' | 'spec' | 'execute' | 'ship' | 'skill' | 'order';
export type CiState = 'passed' | 'failed' | 'pending' | 'none';
export type ShipVerdict = 'approve' | 'request_changes' | 'comment';

export interface ShipRound {
  round: number;
  /** 라운드에 판정이 아직 없으면 null이다 */
  verdict: ShipVerdict | null;
  comments: number;
}

export interface ExecuteSummary {
  /** 주문과 이어진 실행 세션을 못 찾았으면 null이다 */
  sessionId: string | null;
  done: number | null;
  total: number | null;
  score?: string;
  /** 세션 화면 주소. 로컬 주소일 때만 링크로 그린다 */
  href?: string;
}

export interface ShipSummary {
  /** 리뷰 라운드 기록을 못 찾았으면 null이다 */
  rounds: ShipRound[] | null;
  /** 워커 체크포인트에 CI 값이 없으면 null이다 */
  ci: CiState | null;
  ciAt?: string;
  prRef?: string;
}

export interface ChildOrderSummary {
  id: string;
  status: string;
  /** 자식 주문 상세 주소. '#'으로 시작하는 화면 안 주소나 로컬 주소만 받는다 */
  href: string;
  steps: { name: string; state: BlickState }[];
  prRef?: string;
}

export interface StageCard {
  id: string;
  kind: StageKind;
  name: string;
  state: BlickState;
  active: boolean;
  x: number;
  y: number;
  qa?: StageDetail;
  execute?: ExecuteSummary;
  ship?: ShipSummary;
  order?: ChildOrderSummary;
}

export type StageCardInput = Omit<StageCard, 'x' | 'y'>;

export interface StageEdge {
  from: string;
  to: string;
}

export interface StageCanvas {
  cards: StageCard[];
  edges: StageEdge[];
  width: number;
  height: number;
}

export const STAGE_GAP_X = 48;
export const STAGE_GAP_Y = 32;
/** 펼친 세부가 캔버스 아래로 잘리지 않게 맨 아래 줄 밑에 비워 두는 높이 */
export const STAGE_BODY_PX = 240;

function size(cards: StageCard[]): { width: number; height: number } {
  if (cards.length === 0) return { width: 0, height: 0 };
  return {
    width: Math.max(...cards.map((c) => c.x + CARD_W)),
    height: Math.max(...cards.map((c) => c.y + CARD_H)) + STAGE_BODY_PX,
  };
}

/** 단일 주문의 스킬 체인. 가로 한 줄로 놓고 이웃 카드끼리 잇는다 */
export function layoutChain(inputs: StageCardInput[]): StageCanvas {
  const cards = inputs.map((c, i) => ({ ...c, x: i * (CARD_W + STAGE_GAP_X), y: 0 }));
  const edges = cards.slice(1).map((c, i) => ({ from: cards[i]!.id, to: c.id }));
  return { cards, edges, ...size(cards) };
}

/**
 * 분할 부모의 캔버스. 자식 주문은 dependsOn 깊이를 열로 삼아 놓고 같은 열은 받은 순서대로 쌓는다.
 * 부모의 ship 카드는 맨 오른쪽 열 가운데에 하나만 두고 다른 자식이 기다리지 않는 자식에서 잇는다.
 * 순환이나 목록에 없는 id에 기댄 자식은 깊이를 정할 수 없으니 첫 열에 둔다
 */
export function layoutSplit(
  children: { card: StageCardInput; dependsOn: readonly string[] }[],
  ship: StageCardInput,
): StageCanvas {
  const byId = new Map(children.map((c) => [c.card.id, c]));
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return -1;
    visiting.add(id);
    const deps = (byId.get(id)?.dependsOn ?? []).filter((d) => byId.has(d));
    let d = 0;
    for (const dep of deps) {
      const parent = depthOf(dep);
      if (parent < 0) {
        d = -1;
        break;
      }
      d = Math.max(d, parent + 1);
    }
    visiting.delete(id);
    depth.set(id, d);
    return d;
  };
  for (const c of children) depthOf(c.card.id);
  const columns: StageCardInput[][] = [];
  for (const c of children) {
    const col = Math.max(0, depth.get(c.card.id) ?? 0);
    (columns[col] ??= []).push(c.card);
  }
  const cards: StageCard[] = [];
  columns.forEach((col, i) =>
    col.forEach((card, row) =>
      cards.push({ ...card, x: i * (CARD_W + STAGE_GAP_X), y: row * (CARD_H + STAGE_GAP_Y) }),
    ),
  );
  const rows = Math.max(1, ...columns.map((c) => c.length));
  const shipY = ((rows - 1) * (CARD_H + STAGE_GAP_Y)) / 2;
  cards.push({ ...ship, x: columns.length * (CARD_W + STAGE_GAP_X), y: shipY });
  const edges: StageEdge[] = [];
  const awaited = new Set<string>();
  // 순환에 걸린 자식은 첫 열에 모여 있어서 그 사이 간선을 그리면 거꾸로 가는 선이 생긴다. ship으로만 잇는다
  const placed = (id: string): boolean => (depth.get(id) ?? 0) >= 0;
  for (const c of children)
    for (const dep of c.dependsOn)
      if (byId.has(dep) && dep !== c.card.id && placed(dep) && placed(c.card.id)) {
        edges.push({ from: dep, to: c.card.id });
        awaited.add(dep);
      }
  for (const c of children)
    if (!awaited.has(c.card.id)) edges.push({ from: c.card.id, to: ship.id });
  return { cards, edges, ...size(cards) };
}

const KIND_LABEL: Record<StageKind, string> = {
  interview: 'Interview',
  spec: 'Spec',
  execute: 'Execute',
  ship: 'Ship',
  skill: '스킬',
  order: '자식 주문',
};

const VERDICT: Record<ShipVerdict, { label: string; role: StatusRole }> = {
  approve: { label: '승인', role: 'success' },
  request_changes: { label: '변경 요청', role: 'warning' },
  comment: { label: '코멘트', role: 'neutral' },
};

const CI: Record<CiState, { label: string; role: StatusRole }> = {
  passed: { label: 'CI 통과', role: 'success' },
  failed: { label: 'CI 실패', role: 'danger' },
  pending: { label: 'CI 진행 중', role: 'info' },
  none: { label: 'CI 없음', role: 'neutral' },
};

function badge(role: StatusRole, text: string, extra = ''): string {
  return `<span class="vs-badge vs-badge-${esc(role)}">${extra}${esc(text)}</span>`;
}

function safeHref(href: string | undefined): string | null {
  if (!href) return null;
  if (/^#[^\s"'<>]*$/.test(href)) return href;
  return isLocalHref(href) ? href : null;
}

function meta(card: StageCard): string {
  const span = (s: string) => `<span>${s}</span>`;
  switch (card.kind) {
    case 'interview':
    case 'spec': {
      const word = card.kind === 'interview' ? '질문' : '항목';
      const items = card.qa?.items;
      return span(items ? `${word} ${finite(items.length)}` : `${word} 모름`);
    }
    case 'execute': {
      const e = card.execute;
      if (!e || e.sessionId === null) return span('세션 모름');
      const progress =
        e.done !== null && e.total !== null ? `${finite(e.done)}/${finite(e.total)}` : '진행 모름';
      return (
        `<span class="blick-card-progress">${progress}</span>` +
        (e.score ? span(`점수 ${esc(e.score)}`) : '')
      );
    }
    case 'ship': {
      const s = card.ship;
      const rounds = s?.rounds ? `리뷰 ${finite(s.rounds.length)}라운드` : '리뷰 모름';
      const ci = s?.ci ? CI[s.ci].label : 'CI 모름';
      return span(rounds) + span(esc(ci));
    }
    case 'order': {
      const o = card.order;
      return o ? span(esc(o.status)) + (o.prRef ? span(esc(o.prRef)) : '') : '';
    }
    default:
      return '';
  }
}

function executeBody(e: ExecuteSummary | undefined): string {
  const href = safeHref(e?.href);
  const session =
    !e || e.sessionId === null
      ? UNKNOWN
      : href
        ? `<a class="blick-order-link" href="${esc(href)}">${esc(shortId(e.sessionId))}</a>`
        : `<code>${esc(e.sessionId)}</code>`;
  const progress =
    e && e.done !== null && e.total !== null ? `${finite(e.done)}/${finite(e.total)}` : UNKNOWN;
  const score = e?.score ? esc(e.score) : e && e.sessionId !== null ? '평가 전' : UNKNOWN;
  return (
    '<dl class="blick-stage-facts">' +
    `<dt>실행 세션</dt><dd data-session-link>${session}</dd>` +
    `<dt>진행</dt><dd>${progress}</dd>` +
    `<dt>평가 점수</dt><dd>${score}</dd>` +
    '</dl>'
  );
}

function shipBody(s: ShipSummary | undefined): string {
  let rounds: string;
  if (!s || s.rounds === null) rounds = `<p class="blick-muted" data-unknown>리뷰 라운드 모름</p>`;
  else if (s.rounds.length === 0) rounds = '<p class="blick-muted">리뷰 기록이 없어요.</p>';
  else
    rounds =
      '<ol class="blick-rounds">' +
      s.rounds
        .map((r) => {
          const v = r.verdict ? VERDICT[r.verdict] : { label: '판정 전', role: 'neutral' as const };
          return `<li><b>${finite(r.round)}라운드</b>${badge(v.role, v.label)}<span>코멘트 ${finite(r.comments)}</span></li>`;
        })
        .join('') +
      '</ol>';
  const ci = s?.ci ? badge(CI[s.ci].role, CI[s.ci].label) : UNKNOWN;
  const at =
    s?.ci && s.ciAt
      ? ` <time data-stamp="full" datetime="${esc(s.ciAt)}">${esc(s.ciAt)}</time>`
      : '';
  const pr = s?.prRef ? `<code>${esc(s.prRef)}</code>` : UNKNOWN;
  return (
    rounds +
    '<dl class="blick-stage-facts">' +
    `<dt>CI</dt><dd data-ci>${ci}${at}</dd>` +
    `<dt>PR</dt><dd>${pr}</dd>` +
    '</dl>'
  );
}

function orderBody(o: ChildOrderSummary | undefined): string {
  if (!o) return `<p class="blick-muted" data-unknown>모름</p>`;
  const steps =
    o.steps.length === 0
      ? '<p class="blick-muted">아직 시작한 단계가 없어요.</p>'
      : '<ol class="blick-stage-steps">' +
        o.steps
          .map(
            (s) =>
              `<li><span>${esc(s.name)}</span>${badge(ROLE_BY_STATE[s.state], STATE_LABEL[s.state])}</li>`,
          )
          .join('') +
        '</ol>';
  const href = safeHref(o.href);
  const open = href
    ? `<a class="blick-order-link" href="${esc(href)}" data-child-order="${esc(o.id)}">주문 열기</a>`
    : '';
  return steps + open;
}

function body(card: StageCard): string {
  switch (card.kind) {
    case 'interview':
    case 'spec':
      return card.qa ? renderStageQa(card.qa) : `<p class="blick-qa-none" data-unknown>모름</p>`;
    case 'execute':
      return executeBody(card.execute);
    case 'ship':
      return shipBody(card.ship);
    case 'order':
      return orderBody(card.order);
    default:
      return '<p class="blick-muted">따로 남긴 기록이 없는 단계예요.</p>';
  }
}

function renderStageCard(card: StageCard, spinner: boolean): string {
  const role = ROLE_BY_STATE[card.state];
  const ring = spinner && card.active ? SPINNER : '';
  const progress =
    card.kind === 'execute' && card.execute?.done != null && card.execute.total
      ? Math.round((card.execute.done / card.execute.total) * 100)
      : null;
  const bar =
    progress === null
      ? ''
      : `<span class="blick-bar" aria-hidden="true"><i style="width:${finite(progress)}%"></i></span>`;
  return (
    `<div class="blick-card blick-stage-card is-${esc(card.state)}${card.active ? ' is-active' : ''} is-${esc(card.kind)}" data-stage-card="${esc(card.id)}" data-kind="${esc(card.kind)}" data-state="${esc(card.state)}" data-role="${esc(role)}" style="left:${finite(card.x)}px;top:${finite(card.y)}px">` +
    `<button type="button" class="blick-card-head" id="stage-head-${esc(card.id)}" data-toggle aria-expanded="false" aria-controls="stage-body-${esc(card.id)}">` +
    `<span class="blick-card-tech"><span>${esc(KIND_LABEL[card.kind])}</span></span>` +
    `<span class="blick-card-title"><b title="${esc(card.name)}">${esc(card.name)}</b>${badge(role, STATE_LABEL[card.state], ring)}</span>` +
    `<span class="blick-card-meta">${meta(card)}</span>` +
    bar +
    `</button>` +
    `<div class="blick-tasks blick-stage-body" id="stage-body-${esc(card.id)}" role="region" aria-labelledby="stage-head-${esc(card.id)}" hidden>${body(card)}</div>` +
    `</div>`
  );
}

function renderStageEdges(canvas: StageCanvas): string {
  const byId = new Map(canvas.cards.map((c) => [c.id, c]));
  const lines = canvas.edges
    .map((e) => {
      const from = byId.get(e.from);
      const to = byId.get(e.to);
      if (!from || !to) return '';
      const cls = to.active ? ' is-active' : to.state === 'idle' ? ' is-pending' : '';
      return (
        `<g class="vs-edge${cls}" data-from="${esc(e.from)}" data-to="${esc(e.to)}">` +
        `<line x1="${finite(from.x + CARD_W)}" y1="${finite(from.y + CARD_H / 2)}" x2="${finite(to.x)}" y2="${finite(to.y + CARD_H / 2)}"/></g>`
      );
    })
    .join('');
  return `<svg class="blick-edges" width="${finite(canvas.width)}" height="${finite(canvas.height)}" aria-hidden="true">${lines}</svg>`;
}

/**
 * spinner는 이 캔버스가 한 화면의 유일한 계속 도는 표시일 때만 켠다.
 * 컨덕터 browse는 목록의 진행 중 묶음이 이미 돌고 있어서 끈다
 */
export function renderStageCanvas(canvas: StageCanvas, opts: { spinner: boolean }): string {
  if (canvas.cards.length === 0) {
    return `<div class="blick-canvas blick-stage-canvas is-empty"><p class="blick-muted">아직 시작한 단계가 없어요.</p></div>`;
  }
  const w = finite(canvas.width);
  const h = finite(canvas.height);
  return (
    `<div class="blick-canvas blick-stage-canvas" tabindex="0" role="group" aria-label="단계 캔버스. 방향키로 옮기고 +와 -로 확대, 축소해요" data-w="${w}" data-h="${h}" data-follow="true" style="height:${h + CANVAS_PAD * 2}px">` +
    `<div class="blick-world" style="width:${w}px;height:${h}px;transform:translate(${CANVAS_PAD}px,${CANVAS_PAD}px)">` +
    renderStageEdges(canvas) +
    canvas.cards.map((c) => renderStageCard(c, opts.spinner)).join('') +
    '</div>' +
    CAMERA_BAR +
    '</div>'
  );
}
