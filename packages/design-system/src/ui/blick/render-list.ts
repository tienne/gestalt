import type { StatusRole } from '../../theme/status.js';
import { uiAttrs } from '../contract.js';
import { esc, finite, shortId, stampLabel } from './html.js';
import {
  FILTERS,
  PHASES,
  type PhaseMark,
  type BlickList,
  type FilterKey,
  type BlickRow,
  type OrderLink,
} from './view.js';
import { ROLE_BY_STATE, STATE_LABEL, type BlickState } from './status.js';

export const LIST_COLUMNS = ['상태', '세션', '단계', '지금', '점수', '워크트리', '갱신'] as const;

/** 단계 표시를 steps 조각의 상태로 옮긴다. 판단 대기와 실패는 상태 셋으로 못 가르므로 data-tone을 같이 찍는다 */
export const STEP_ATTRS: Record<PhaseMark, string> = {
  done: uiAttrs('steps', 'item', { state: 'done' }),
  active: uiAttrs('steps', 'item', { state: 'current' }),
  gate: uiAttrs('steps', 'item', { state: 'current', tone: 'warning' }),
  fail: uiAttrs('steps', 'item', { state: 'done', tone: 'danger' }),
  '': uiAttrs('steps', 'item', { state: 'pending' }),
};

const PHASE_WORD: Record<PhaseMark, string> = {
  done: '끝남',
  active: '진행 중',
  gate: '사람 판단 대기',
  fail: '실패',
  '': '아직',
};

export interface StateIconOptions {
  /** 아이콘 span에 붙일 속성 문자열. uiAttrs 결과처럼 앞에 공백이 있어야 한다 */
  attrs?: string;
  /** 다섯 상태 글자 대신 실을 글자. 주문 상태처럼 모양은 같아도 뜻이 다른 값을 가를 때 쓴다 */
  label?: string;
}

/** 상태 아이콘. 색만으로 가르지 않게 모양을 다르게 두고 스크린 리더용 글자를 붙인다 */
export function stateIcon(
  state: BlickState,
  stale: boolean,
  { attrs = '', label }: StateIconOptions = {},
): string {
  label ??= stale ? '멈춤' : STATE_LABEL[state];
  const shape: Record<BlickState, string> = {
    running: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/></svg>',
    gate: '<span aria-hidden="true">!</span>',
    done: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 8.5l2.5 2.5L12 5.5"/></svg>',
    failed: '<span aria-hidden="true">×</span>',
    idle: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/></svg>',
  };
  return `<span class="blick-icon is-${esc(state)}"${attrs} title="${esc(label)}">${shape[state]}<span class="sr-only">${esc(label)}</span></span>`;
}

export function phaseStrip(phases: PhaseMark[]): string {
  const items = PHASES.map((p, i) => {
    const mark = phases[i] ?? '';
    const current = mark === 'active' || mark === 'gate' ? ' aria-current="step"' : '';
    const word = `${esc(p.name)} ${esc(PHASE_WORD[mark])}`;
    // title은 스크린 리더와 터치에서 안정적으로 안 읽혀서 상태는 sr-only 글자로 따로 싣는다
    return (
      `<li${STEP_ATTRS[mark]}${current} title="${word}">` +
      `<span aria-hidden="true">${esc(p.key)}</span><span class="sr-only">${word}</span></li>`
    );
  }).join('');
  return `<ol class="blick-ms"${uiAttrs('steps', 'root')} aria-label="단계">${items}</ol>`;
}

// 주소는 컨덕터 주문 상태에서 그대로 읽어 온 값이라 javascript: 같은 스킴이나 다른 호스트로 새지 않게 모양을 좁힌다.
// 단계 캔버스 JSON은 오르카 터미널이 열어서 해시나 경로만 있는 주소는 못 쓰고 이 서버의 절대 주소여야 한다.
// 브라우저는 주소 안의 공백과 제어 문자를 지우고 역슬래시를 슬래시로 읽어서 그런 글자가 있으면 아예 받지 않는다
const ORDER_HREF = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|#|$)/;
const ORDER_HREF_BAD = /[\s\\\p{Cc}]/u;

/** 127.0.0.1이나 localhost의 http 주소인지. 다른 서버 화면으로 가는 링크는 이 모양만 그린다 */
export function isLocalHref(href: string): boolean {
  return !ORDER_HREF_BAD.test(href) && ORDER_HREF.test(href);
}

const ORDER_HASH = /^#order\/[^\s"'<>\\]+$/;

/**
 * 컨덕터 주문으로 돌아가는 칸. 같은 페이지 주문 탭의 해시(`#order/<id>`)만 그린다.
 * id는 encodeURIComponent한 값으로 받는다. 주문 탭이 해시를 `/`로 나눈 뒤 칸마다 풀어서 `/`가 든 id도 한 칸으로 읽힌다.
 * 값이 없거나 모양이 어긋나면 칸 요소 자체를 그리지 않는다
 */
export function renderOrderLink(link: OrderLink | undefined): string {
  if (!link || !ORDER_HASH.test(link.href)) return '';
  return `<a class="blick-order-link" href="${esc(link.href)}">주문 보기</a>`;
}

function roleClass(role: StatusRole): string {
  return `blick-role-${role}`;
}

export function renderListRow(row: BlickRow): string {
  const role = ROLE_BY_STATE[row.state];
  const branch = row.origin.branch;
  const worktree = branch
    ? `<span class="blick-wt" title="${esc(row.origin.worktreePath ?? '')}">${esc(branch)}</span>`
    : '<span class="blick-wt is-empty" title="레포 정보 없음">—</span>';
  return (
    `<tr class="blick-row" data-id="${esc(row.id)}" data-state="${esc(row.state)}" data-role="${esc(role)}" data-kind="${esc(row.kind)}">` +
    `<td class="blick-c-icon">${stateIcon(row.state, row.stale)}</td>` +
    `<td class="blick-c-title"><a class="blick-link" href="#s/${encodeURIComponent(row.id)}">${esc(row.title || '(제목 없음)')}</a>` +
    `<small><em>${esc(row.entrySkill)}</em><span title="${esc(row.id)}">${esc(shortId(row.id))}</span></small>${renderOrderLink(row.orderLink)}</td>` +
    `<td class="blick-c-phase">${phaseStrip(row.phases)}</td>` +
    `<td class="blick-c-now"><span class="vs-badge vs-badge-${esc(row.nowRole)}">${esc(row.nowCode)}</span><span class="blick-now-detail">${esc(row.nowDetail)}</span></td>` +
    `<td class="blick-c-score ${esc(roleClass(row.scoreRole))}">${esc(row.score)}</td>` +
    `<td class="blick-c-wt">${worktree}</td>` +
    `<td class="blick-c-ago"><time${uiAttrs('ago', 'root')} datetime="${esc(row.updatedAt)}">${esc(stampLabel(row.updatedAt))}</time></td>` +
    '</tr>'
  );
}

/** 상태 필터 칩 줄. 누르면 BLICK_LIST_JS가 행의 data-state로 거르고 aria-pressed를 바꾼다 */
export function renderFilterChips(counts: Record<FilterKey, number>): string {
  const chips = FILTERS.map(
    (f) =>
      `<button type="button" class="blick-chip"${uiAttrs('button', 'root', { state: f.key === 'all' ? 'on' : 'off', variant: 'quiet' })} data-filter="${esc(f.key)}" aria-pressed="${f.key === 'all'}">${esc(f.label)}<b class="blick-chip-count">${finite(counts[f.key])}</b></button>`,
  ).join('');
  return `<div class="blick-filters" role="group" aria-label="상태로 거르기">${chips}</div>`;
}

export interface GroupedListGroup<R> {
  /** tbody의 data-group */
  key: string;
  label: string;
  rows: R[];
  /** 묶음 머리에 도는 표시를 단다. 계속 도는 애니메이션은 한 화면에 하나라 진행 중 묶음에만 켠다 */
  spinner?: boolean;
}

export interface GroupedListOptions<R> {
  /** 첫 열은 상태 아이콘 자리라 머리 글자를 sr-only로 숨긴다 */
  columns: readonly string[];
  renderRow: (row: R) => string;
  counts: Record<FilterKey, number>;
  /**
   * 표를 감싼 가로 스크롤 영역의 aria-label. 비우면 상자를 스크롤 영역으로 두지 않고 탭 키로 멈추는 자리도 만들지 않는다.
   * 열이 적어 가로로 넘칠 일이 없고 바깥 상자가 세로 스크롤을 맡아 묶음 머리를 고정하는 화면이 비운다
   */
  regionLabel?: string;
  /** 칩 아래 안내. 이스케이프를 마친 HTML이다 */
  notice?: string;
  /** 행이 하나도 없을 때 안내. 이스케이프를 마친 HTML이다 */
  empty: string;
  /** section에 더 붙일 속성. 이스케이프를 마친 HTML이고 앞에 공백을 둔다 */
  attrs?: string;
}

/**
 * 필터 칩과 묶음별 tbody로 된 목록 section. Blick 세션 목록과 컨덕터 browse 주문 목록이 같이 쓴다.
 * 실시간 갱신(BLICK_LIVE_JS)이 #blick-list를 통째로 갈아 끼우므로 바깥 화면 상태는 section 밖에 둔다
 */
export function renderGroupedList<R>(
  groups: GroupedListGroup<R>[],
  opts: GroupedListOptions<R>,
): string {
  const notice = opts.notice ?? '';
  const attrs = opts.attrs ?? '';
  if (groups.every((g) => g.rows.length === 0)) {
    return `<section id="blick-list" class="blick-list"${attrs} data-empty="true"><div${uiAttrs('empty', 'root')}>${opts.empty}</div>${notice}</section>`;
  }
  const head = opts.columns
    .map(
      (c, i) =>
        `<th scope="col"${i === 0 ? ' class="blick-c-icon"' : ''}>${i === 0 ? `<span class="sr-only">${esc(c)}</span>` : esc(c)}</th>`,
    )
    .join('');
  const wrap = opts.regionLabel
    ? `<div class="blick-table-wrap" tabindex="0" role="region" aria-label="${esc(opts.regionLabel)}">`
    : '<div class="blick-table-wrap is-static">';
  const bodies = groups
    .map((g) => {
      const spinner = g.spinner ? '<span class="vs-activity" aria-hidden="true"></span>' : '';
      return (
        `<tbody class="blick-group" data-group="${esc(g.key)}">` +
        `<tr class="blick-group-head"><th colspan="${opts.columns.length}" scope="rowgroup">${spinner}${esc(g.label)} <span class="blick-count">${g.rows.length}</span></th></tr>` +
        g.rows.map(opts.renderRow).join('') +
        '</tbody>'
      );
    })
    .join('');
  return (
    `<section id="blick-list" class="blick-list"${attrs}>${renderFilterChips(opts.counts)}${notice}` +
    // 좁은 폭에서 표만 가로로 밀리게 감싼다. 실시간 갱신이 section째 갈아 끼우므로 래퍼는 section 안에 둔다
    `${wrap}<table class="vs-table blick-table"><thead><tr>${head}</tr></thead>${bodies}</table></div></section>`
  );
}

export interface ListSectionOptions {
  /** db 파일이 없을 때 안내에 보일 경로 */
  missingDb?: string;
}

/** 목록 화면 본문. 필터 칩과 7열 표, 빈 목록 안내까지 */
export function renderListSection(list: BlickList, opts: ListSectionOptions = {}): string {
  const notice =
    list.hiddenCount > 0
      ? `<p class="blick-notice">다른 레포 세션 ${list.hiddenCount}개는 숨겼어요. <code>gestalt blick --all</code>로 전부 볼 수 있어요.</p>`
      : '';
  const empty = opts.missingDb
    ? `아직 기록된 세션이 없어요. <code>${esc(opts.missingDb)}</code> 파일이 없어요.`
    : '이 레포에서 기록된 세션이 없어요.';
  // 세션이 없으면 묶음이 비어 있어도 빈 목록 안내로 간다. 묶음은 rows를 나눈 것이라 rows가 비면 묶음도 다 빈다
  const groups = list.rows.length === 0 ? [] : list.groups;
  return renderGroupedList(groups, {
    columns: LIST_COLUMNS,
    renderRow: renderListRow,
    counts: list.counts,
    regionLabel: '세션 목록',
    notice,
    empty,
  });
}
