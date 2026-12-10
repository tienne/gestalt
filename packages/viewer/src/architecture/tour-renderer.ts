/**
 * 개발자 온보딩 투어 HTML. 파일 하나로 끝나고 외부 자원을 부르지 않는다.
 * 섹션은 TOUR_SECTIONS 순서(개요, 구조, 도구, 조심할 곳, 파일)로 그리고 파일을 누르면 서랍에 코드와 하는 일,
 * 파급 링을 보인다. 시나리오 따라가기는 아키텍처 드릴다운 HTML을 iframe에 넣어 그 화면의 walk 모드로 돌린다.
 * 파일 섹션 맨 위에는 폴더와 파일을 줄 수 넓이로 놓은 트리맵이 있고 투어 파일 타일을 누르면 같은 서랍이 열린다.
 * 개발자 쪽과 기획자 쪽 순서를 같은 데이터에서 둘 다 그려 싣고 토글은 `<html data-tour-side>`만 바꿔 한쪽을 숨긴다.
 * 글자는 전부 이스케이프하고 색은 테마 토큰 변수만 쓴다. 비밀값은 부르는 쪽이 maskDeepSecrets로 먼저 가린다
 */
import { warmPaperThemeCss } from '#design-system/theme/warm-paper.js';
import type { Audience } from '#engine/explain/audience.js';
import { cspMeta } from './csp.js';
import { computeDrilldown } from './drilldown.js';
import {
  escapeHtml,
  renderDrilldownHtml,
  renderTermChips,
  TERM_CHIP_CSS,
} from './html-renderer.js';
import { renderTokenCss } from './html-theme.js';
import { cardNames, nodeLabel, TERM_CHIP_SOURCE, termChipsFromText } from './node-label.js';
import { STACK_CATALOG_BY_ID } from './stack-catalog.js';
import {
  projectTour,
  tourSideOf,
  TOUR_ROLE_NAMES,
  TOUR_SIDE_AUDIENCE,
  TOUR_SIDE_NAMES,
  TOUR_SIDES,
  type TourGroup,
  type TourSide,
} from './tour-audience.js';
import { renderToolCard, TOOL_CARD_CSS, toolCardModel } from './tool-card.js';
import {
  tourArchitectureIr,
  TOUR_LAYER_NAMES,
  TOUR_SECTIONS,
  type TourData,
  type TourHotSpotItem,
  type TourHotSpotKind,
  type TourSectionId,
  type TourStop,
} from './tour.js';
import { TOUR_CLIENT_SCRIPT } from './tour-client.js';
import {
  roleOfFile,
  roleOfSketchNode,
  TOUR_ROLE_LABELS,
  TOUR_ROLES,
  tourRoleVar,
  type TourRole,
} from './tour-role.js';
import { renderTourTreemap, TREEMAP_CSS } from './treemap-renderer.js';
import type { TourSketch, TourSketchNode } from './tour-sketch.js';
import { validateArchitectureIr } from './validator.js';

export interface RenderTourHtmlOptions {
  /**
   * 읽는 사람. 처음 보일 쪽(개발자, 기획자와 디자이너)과 크게 보일 이름을 정한다. 페이지의 토글로 바꿀 수 있다.
   * 없으면 개발자 쪽이다
   */
  reader?: Audience;
  /**
   * 시나리오 따라가기에 쓸 아키텍처 드릴다운 HTML(tourArchitectureIr로 그린 shared 공유본).
   * 없으면 시나리오 버튼을 그리지 않는다
   */
  walkHtml?: string;
  /** 코드 파일 스캔이 상한에 걸렸는지. 걸렸으면 개요와 파일 섹션에 일부만 셌다고 적는다 */
  scan?: { scanned: number; total: number; truncated: boolean; repoFilesTruncated: boolean };
}

const HOT_SPOT_NAMES: Record<TourHotSpotKind, string> = {
  hub: '많이 쓰이는 파일',
  large: '큰 파일',
  cycle: '서로 부르는 묶음',
  untested: '테스트 없는 파일',
};
const SHORT_COMMIT = 7;

const esc = escapeHtml;
const num = (n: number): string => n.toLocaleString('en-US');
const r2 = (n: number): string => String(Math.round(n * 100) / 100);

/** 렌더 결과에서 실행되는 인라인 스크립트와 스타일 본문. CSP 해시를 만들 때 쓴다 */
function inlineBodies(html: string): { scripts: string[]; styles: string[] } {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]!);
  return { scripts, styles };
}

// code-graph가 그린 링 SVG만 받는다. 스크립트나 이벤트 속성이 섞인 값이면 그리지 않는다
function safeSvg(svg: string | undefined): string | undefined {
  if (svg === undefined) return undefined;
  if (!/^<svg[\s>]/.test(svg) || /<script|<foreignObject|\son[a-z]+\s*=/i.test(svg))
    return undefined;
  return svg;
}

function scanNote(scan: RenderTourHtmlOptions['scan']): string {
  if (scan === undefined) return '';
  const notes: string[] = [];
  if (scan.truncated) {
    notes.push(
      `코드 파일 ${num(scan.total)}개 중 ${num(scan.scanned)}개만 읽어서 줄 수와 레이어를 셌어요. 파일 지도에는 읽은 파일만 나와요`,
    );
  }
  if (scan.repoFilesTruncated) notes.push('레포 파일이 많아서 도구는 일부 파일에서만 찾았어요');
  return notes.map((n) => `<p class="scan-note muted">${esc(n)}</p>`).join('');
}

function sectionTitle(id: TourSectionId): string {
  return TOUR_SECTIONS.find((s) => s.id === id)!.title;
}

function appKind(data: TourData): string {
  const has = (l: 'ui' | 'server'): boolean => data.layers.layers.includes(l);
  if (has('ui') && has('server')) return '화면과 서버가 있는 앱';
  if (has('ui')) return '화면이 있는 앱';
  if (has('server')) return '서버';
  return '라이브러리';
}

function linesByRole(data: TourData): Map<TourRole, number> {
  const out = new Map<TourRole, number>();
  for (const f of data.treemap) {
    const r = roleOfFile(f);
    out.set(r, (out.get(r) ?? 0) + f.lines);
  }
  return out;
}

const DONUT_R = 15.915;

function renderDonut(data: TourData): string {
  const byRole = linesByRole(data);
  const total = [...byRole.values()].reduce((a, b) => a + b, 0);
  if (total === 0) return '';
  let acc = 0;
  const segs: string[] = [];
  const legend: string[] = [];
  for (const role of TOUR_ROLES) {
    const n = byRole.get(role) ?? 0;
    if (n === 0) continue;
    const pct = (n / total) * 100;
    segs.push(
      `<circle class="dn-seg tr-${role}" cx="21" cy="21" r="${DONUT_R}" stroke-dasharray="${r2(pct)} ${r2(100 - pct)}" stroke-dashoffset="${r2(25 - acc)}"/>`,
    );
    acc += pct;
    legend.push(
      `<li><span class="dot tr-${role}" aria-hidden="true"></span>${esc(TOUR_ROLE_LABELS[role])}<span class="dn-pct">${Math.round(pct)}%</span></li>`,
    );
  }
  return (
    '<figure class="stat-card donut-card">' +
    '<figcaption class="eyebrow">역할별 코드 줄 수</figcaption>' +
    '<div class="donut-body">' +
    `<svg class="donut" viewBox="0 0 42 42" role="img" aria-label="역할별 코드 줄 수 비율"><circle class="dn-track" cx="21" cy="21" r="${DONUT_R}"/>${segs.join('')}</svg>` +
    `<ul class="donut-legend">${legend.join('')}</ul></div></figure>`
  );
}

function statCard(label: string, value: string, sub: string): string {
  return (
    `<div class="stat-card"><p class="eyebrow">${esc(label)}</p>` +
    `<p class="stat-value">${esc(value)}</p><p class="stat-sub">${esc(sub)}</p></div>`
  );
}

function renderOverview(data: TourData, changedCount: number): string {
  const commit =
    data.baseCommit !== undefined
      ? `<p class="base-commit">기준 커밋 <code>${esc(data.baseCommit.slice(0, SHORT_COMMIT))}</code></p>`
      : '<p class="base-commit">git 기록이 없어서 기준 커밋을 적지 못했어요</p>';
  const layerText =
    data.layers.layers.length > 0
      ? `코드에서 찾은 레이어: ${data.layers.layers.map((l) => TOUR_LAYER_NAMES[l]).join(', ')}`
      : '코드에서 화면이나 서버 레이어를 찾지 못해서 라이브러리로 그렸어요';
  const changed =
    data.baseCommit !== undefined
      ? `<p class="changed-note">기준 커밋 뒤 바뀐 투어 파일 ${num(changedCount)}개에 <span class="badge changed">바뀜</span> 표시를 달았어요</p>`
      : '';
  const overview =
    data.overview !== undefined
      ? `<p class="lede">${esc(data.overview)}</p>`
      : '<p class="lede muted">AI가 쓴 개요는 아직 없어요. 아래 숫자와 그림은 코드에서 바로 셌어요.</p>';
  const totalLines = data.treemap.reduce((a, f) => a + f.lines, 0);
  const stats =
    '<div class="stat-row">' +
    statCard(
      '코드 파일',
      num(data.counts.codeFiles),
      `테스트 파일 ${num(data.counts.testFiles)}개`,
    ) +
    statCard('코드 줄', num(totalLines), '파일 지도에 있는 파일 기준') +
    statCard('바깥 도구', num(data.tools.length), '매니페스트에서 찾은 도구') +
    statCard(
      '투어 파일',
      num(data.stops.length),
      `진입점에서 닿는 파일 ${num(data.counts.reachable)}개`,
    ) +
    '</div>';
  return (
    '<header class="hero">' +
    `<p class="eyebrow">${esc(appKind(data))} 온보딩 투어</p>` +
    `<h1 class="display"><em>${esc(data.repoName)}</em> 둘러보기</h1>` +
    overview +
    `<div class="hero-meta">${commit}<p class="muted">${esc(layerText)}</p></div>` +
    changed +
    '</header>' +
    `<div class="stat-grid">${stats}${renderDonut(data)}</div>`
  );
}

interface Cell {
  col: number;
  row: number;
}

function sketchGrid(sketch: TourSketch): Map<string, Cell> {
  const grid = new Map<string, Cell>();
  const tools = sketch.nodes.filter((n) => n.kind === 'tool');
  const others = sketch.nodes.filter((n) => n.kind !== 'tool');
  const anchorOf = (id: string): string | undefined => sketch.edges.find((e) => e.to === id)?.from;
  if (sketch.shape === 'app') {
    others.forEach((n, i) => grid.set(n.id, { col: i, row: 0 }));
    tools.forEach((n, j) => {
      const anchor = grid.get(anchorOf(n.id) ?? '') ?? { col: 0, row: 0 };
      grid.set(n.id, { col: anchor.col, row: j + 1 });
    });
  } else {
    const parts = others.filter((n) => n.kind !== 'person');
    for (const p of others.filter((n) => n.kind === 'person')) grid.set(p.id, { col: 0, row: 0 });
    parts.forEach((n, i) => grid.set(n.id, { col: 1, row: i }));
    tools.forEach((n, j) => grid.set(n.id, { col: 2, row: j }));
  }
  return grid;
}

/** 쪽마다 따로 그리고 CSS가 지금 쪽이 아닌 것을 숨긴다 */
const sideOnly = (side: TourSide): string => ` data-side-only="${side}"`;

const ICON_PATHS: Record<TourRole | 'person', string> = {
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  door: '<path d="M14 4h5v16h-5M10 8l4 4-4 4M14 12H3"/>',
  brain:
    '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  memory:
    '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>',
  backstage:
    '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
};

const icon = (key: TourRole | 'person'): string =>
  `<svg class="sk-icon" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[key]}</svg>`;

const ARROW =
  '<svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6"/></svg>';

const SKETCH_FILE_CHIPS = 3;

function sketchCard(n: TourSketchNode): string {
  const role = roleOfSketchNode(n);
  const names = TOUR_SIDES.map((side) => {
    const c = cardNames(nodeLabel(n, TOUR_SIDE_AUDIENCE[side]));
    return (
      `<div class="sk-names"${sideOnly(side)}><h3 class="sk-name">${esc(c.primary)}</h3>` +
      (c.secondary !== undefined ? `<p class="sk-sub">${esc(c.secondary)}</p>` : '') +
      '</div>'
    );
  }).join('');
  const files =
    n.files.length > 0
      ? `<ul class="file-chips">${n.files
          .slice(0, SKETCH_FILE_CHIPS)
          .map((f) => `<li><code>${esc(f)}</code></li>`)
          .join('')}</ul>`
      : '';
  const tag = n.kind === 'tool' ? '바깥 도구' : role !== undefined ? TOUR_ROLE_LABELS[role] : '';
  return (
    `<article class="sk-card k-${n.kind}${role !== undefined ? ` tr-${role}` : ''}" data-node="${esc(n.id)}">` +
    `<div class="sk-top">${icon(role ?? 'person')}` +
    (tag !== '' ? `<span class="sk-role">${esc(tag)}</span>` : '') +
    '</div>' +
    names +
    `<p class="sk-does">${esc(n.description ?? n.does)}</p>` +
    `<span class="tech-chip">${esc(n.label)}</span>` +
    files +
    '</article>'
  );
}

/** 구조 그림. 열마다 카드를 쌓고 열 사이에 화살표를 둔다. 열 순서가 sketch 간선 방향과 같다 */
function renderSketchCards(sketch: TourSketch): string {
  const grid = sketchGrid(sketch);
  const cols = new Map<number, TourSketchNode[]>();
  for (const n of sketch.nodes) {
    const c = grid.get(n.id) ?? { col: 0, row: 0 };
    cols.set(c.col, [...(cols.get(c.col) ?? []), n]);
  }
  const order = [...cols.keys()].sort((a, b) => a - b);
  const rowOf = (n: TourSketchNode): number => grid.get(n.id)?.row ?? 0;
  return (
    '<div class="sketch" role="list" aria-label="구조 그림">' +
    order
      .map(
        (c, i) =>
          (i > 0 ? `<span class="sk-join" aria-hidden="true">${ARROW}</span>` : '') +
          '<div class="sk-col" role="listitem">' +
          [...cols.get(c)!]
            .sort((a, b) => rowOf(a) - rowOf(b))
            .map(sketchCard)
            .join('') +
          '</div>',
      )
      .join('') +
    '</div>'
  );
}

const TERM_LIMIT = 10;

/** 개요와 카드 설명에서 뽑은 용어. 뜻풀이 문장이 없으면 카드의 기술 이름과 하는 일로 채운다 */
function renderTerms(data: TourData): string {
  const text = [data.overview, ...data.sketch.nodes.map((n) => n.description)]
    .filter((t): t is string => t !== undefined)
    .join('\n');
  let chips = termChipsFromText(text, TERM_LIMIT);
  if (chips.length === 0)
    chips = data.sketch.nodes
      .filter((n) => n.kind !== 'person' && n.label !== n.displayName)
      .slice(0, TERM_LIMIT)
      .map((n) => ({ term: n.label, gloss: n.does, sourceModule: TERM_CHIP_SOURCE }));
  if (chips.length === 0) return '';
  return `<div class="terms"><p class="eyebrow">자주 나오는 용어</p>${renderTermChips(chips)}</div>`;
}

function renderStructure(data: TourData, opts: RenderTourHtmlOptions): string {
  const walkHtml = opts.walkHtml;
  const walkable = walkHtml !== undefined && data.scenarios.length > 0;
  const scenarios = walkable
    ? '<div class="scenarios"><h3>시나리오 따라가기</h3><ul>' +
      data.scenarios
        .map(
          (s) =>
            `<li><button type="button" class="scenario" data-scenario="${esc(s.id)}" aria-pressed="false">${esc(s.title)}</button>` +
            (s.question !== undefined ? `<span class="muted">${esc(s.question)}</span>` : '') +
            '</li>',
        )
        .join('') +
      '</ul></div>' +
      '<div id="walk-wrap" class="walk-wrap" hidden>' +
      '<button type="button" class="walk-close">따라가기 닫기</button>' +
      `<iframe id="walk-frame" class="walk-frame" title="시나리오 따라가기" data-srcdoc="${esc(walkHtml)}"></iframe>` +
      '</div>'
    : '';
  const first = data.scenarios[0];
  const cta =
    walkable && first !== undefined
      ? `<button type="button" class="walk-cta" data-scenario="${esc(first.id)}" aria-pressed="false">따라가 보기${ARROW}</button>`
      : '';
  const shapeNote: Record<TourSketch['shape'], string> = {
    app: '사용자에서 출발해 레이어를 거쳐 바깥 도구까지 이어 그렸어요',
    folders: '앱 레이어를 찾지 못해서 큰 폴더 위주로 그렸어요',
    files: '폴더가 하나뿐이라서 주요 파일 위주로 그렸어요',
  };
  return (
    `<div class="sketch-head"><p class="muted">${esc(shapeNote[data.sketch.shape])}</p>${cta}</div>` +
    `<div class="sketch-wrap">${renderSketchCards(data.sketch)}</div>` +
    renderTerms(data) +
    scenarios
  );
}

function renderTools(data: TourData): string {
  const cards = data.tools.flatMap((t) => {
    const entry = STACK_CATALOG_BY_ID.get(t.toolId);
    return entry !== undefined ? [renderToolCard(toolCardModel(entry, t.evidence))] : [];
  });
  if (cards.length === 0) return '<p class="muted">매니페스트에서 찾은 도구가 없어요</p>';
  return `<div class="tool-grid">${cards.join('')}</div>`;
}

function stopButton(data: TourData, path: string): string {
  const i = data.stops.findIndex((s) => s.path === path);
  return i >= 0
    ? `<button type="button" class="file-link file-chip" data-stop="${i}" aria-expanded="false" aria-controls="tour-drawer">${esc(path)}</button>`
    : `<code class="file-chip">${esc(path)}</code>`;
}

/** hot spot 행 문장. 코드 그래프의 판정 문장은 다-체라 화면에는 kind와 value로 해요체 문장을 따로 쓴다 */
function hotSpotLine(h: TourHotSpotItem): string {
  const n = num(h.value);
  switch (h.kind) {
    case 'hub':
      return `테스트를 빼고도 파일 ${n}개가 이 파일을 가져다 써요`;
    case 'large':
      return `한 파일이 ${n}줄이에요`;
    case 'cycle':
      return h.value <= 1
        ? '이 파일이 자기 자신을 가져다 써요'
        : `파일 ${n}개가 서로를 가져다 써요`;
    case 'untested':
      return `파일 ${n}개가 가져다 쓰는데 이 파일만 확인하는 테스트는 아직 없어요`;
  }
}

function renderHotSpots(data: TourData): string {
  if (data.hotSpots.items.length === 0)
    return '<p class="muted">많이 쓰이거나 크거나 서로 부르거나 테스트가 없는 파일을 찾지 못했어요</p>';
  const sentences =
    data.hotSpots.sentences.length > 0
      ? '<details class="hs-raw"><summary>코드 그래프가 남긴 판정 원문 보기</summary>' +
        `<ul class="hs-sentences">${data.hotSpots.sentences.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></details>`
      : '';
  const linesOf = new Map<string, number>(data.treemap.map((f) => [f.path, f.lines]));
  for (const s of data.stops)
    if (s.lines !== undefined && !linesOf.has(s.path)) linesOf.set(s.path, s.lines);
  const itemLines = data.hotSpots.items.map((h) =>
    h.files.reduce((a, f) => a + (linesOf.get(f) ?? 0), 0),
  );
  const max = Math.max(1, ...itemLines);
  const counts = (Object.keys(HOT_SPOT_NAMES) as TourHotSpotKind[])
    .map((k) => [k, data.hotSpots.items.filter((h) => h.kind === k).length] as const)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `<li class="hs-tag k-${k}">${esc(HOT_SPOT_NAMES[k])} ${num(n)}</li>`)
    .join('');
  const rows = data.hotSpots.items
    .map((h, i) => {
      const lines = itemLines[i]!;
      const meter =
        lines > 0
          ? `<span class="hs-meter"><svg class="hs-bar" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">` +
            `<rect class="hs-track" width="100" height="6" rx="3"/><rect class="hs-fill" width="${r2(Math.max(2, (lines / max) * 100))}" height="6" rx="3"/></svg>` +
            `<span class="hs-lines">${num(lines)}줄</span></span>`
          : '<span class="hs-meter"></span>';
      return (
        `<li class="hs-item k-${h.kind}">${meter}` +
        `<div class="hs-body"><p class="hs-sentence">${esc(hotSpotLine(h))}</p>` +
        `<span class="hs-files">${h.files.map((f) => stopButton(data, f)).join('')}</span></div>` +
        `<span class="hs-tag k-${h.kind}">${esc(HOT_SPOT_NAMES[h.kind])}</span></li>`
      );
    })
    .join('');
  return `<ul class="hs-counts">${counts}</ul>${sentences}<ul class="hs-list">${rows}</ul>`;
}

function firstLine(s: string): string {
  return s.split('\n')[0]!.trim();
}

function changedBadge(s: TourStop): string {
  return s.changed === true ? '<span class="badge changed">바뀜</span>' : '';
}

function fileButton(s: TourStop, i: number): string {
  return `<button type="button" class="file-link" data-stop="${i}" aria-expanded="false" aria-controls="tour-drawer">${esc(s.path)}</button>`;
}

function developerItem(s: TourStop, i: number): string {
  return (
    `<li class="stop r-${s.role}${s.changed === true ? ' is-changed' : ''}">` +
    `<span class="chip">${esc(TOUR_ROLE_NAMES[s.role])}</span>` +
    fileButton(s, i) +
    changedBadge(s) +
    `<span class="muted">${esc(stopFacts(s))}</span>` +
    (s.description !== undefined
      ? `<span class="stop-desc">${esc(firstLine(s.description))}</span>`
      : '') +
    '</li>'
  );
}

// 기획자 쪽은 하는 일을 앞에 크게 두고 경로는 뒤에 작게 둔다. 역할 칩과 숫자는 개발자 쪽에만 있다
function plannerItem(s: TourStop, i: number): string {
  return (
    `<li class="stop p-stop${s.changed === true ? ' is-changed' : ''}">` +
    (s.description !== undefined
      ? `<span class="p-does">${esc(firstLine(s.description))}</span>`
      : '<span class="p-does muted">하는 일 설명은 아직 없어요</span>') +
    fileButton(s, i) +
    changedBadge(s) +
    '</li>'
  );
}

function stopList(data: TourData, stops: readonly number[], item: typeof developerItem): string {
  return `<ol class="stops">${stops.map((i) => item(data.stops[i]!, i)).join('')}</ol>`;
}

function groupNodes(data: TourData, ids: readonly string[]): string {
  const nodes = ids.flatMap((id) => data.sketch.nodes.filter((n) => n.id === id));
  if (nodes.length === 0) return '';
  return (
    '<ul class="sketch-list">' +
    nodes
      .map(
        (n) =>
          `<li data-node="${esc(n.id)}"><strong class="plain">${esc(n.displayName)}</strong> <span class="term">${esc(n.label)}</span>` +
          `<span class="does">${esc(n.description ?? n.does)}</span></li>`,
      )
      .join('') +
    '</ul>'
  );
}

function groupScenarios(data: TourData, g: TourGroup, opts: RenderTourHtmlOptions): string {
  const scenarios = g.scenarios.flatMap((id) => data.scenarios.filter((s) => s.id === id));
  if (scenarios.length === 0) return '<p class="muted">따라갈 시나리오가 없어요</p>';
  return (
    '<ul class="p-scenarios">' +
    scenarios
      .map((s) => {
        const title =
          opts.walkHtml !== undefined
            ? `<button type="button" class="scenario" data-scenario="${esc(s.id)}" aria-pressed="false">${esc(s.title)}</button>`
            : `<strong>${esc(s.title)}</strong>`;
        return (
          `<li>${title}` +
          (s.question !== undefined ? `<span class="muted">${esc(s.question)}</span>` : '') +
          `<ol class="p-steps">${s.steps.map((st) => `<li>${esc(st.label)}</li>`).join('')}</ol></li>`
        );
      })
      .join('') +
    '</ul>'
  );
}

function plannerView(
  data: TourData,
  groups: readonly TourGroup[],
  opts: RenderTourHtmlOptions,
): string {
  const screens = groups.find((g) => g.kind === 'screens');
  const features = groups.find((g) => g.kind === 'features');
  const folders = groups.filter((g) => g.kind === 'folder');
  const screenBody =
    screens !== undefined && (screens.stops.length > 0 || screens.nodes.length > 0)
      ? groupNodes(data, screens.nodes) +
        (screens.stops.length > 0 ? stopList(data, screens.stops, plannerItem) : '')
      : '<p class="muted">화면 레이어를 찾지 못해서 비워 뒀어요</p>';
  const featureBody =
    features !== undefined
      ? groupScenarios(data, features, opts) + groupNodes(data, features.nodes)
      : '';
  const folderBody =
    folders.length > 0
      ? folders
          .map(
            (g) =>
              `<div class="p-folder" data-group="${esc(g.id)}"><h4>${esc(g.title)}</h4>${stopList(data, g.stops, plannerItem)}</div>`,
          )
          .join('')
      : '<p class="muted">화면 밖 투어 파일이 없어요</p>';
  return (
    '<p class="muted">화면, 기능, 담당 폴더 순서로 둘러봐요</p>' +
    `<div class="p-group" data-group="screens"><h3>화면</h3>${screenBody}</div>` +
    `<div class="p-group" data-group="features"><h3>기능</h3>${featureBody}</div>` +
    `<div class="p-group" data-group="folders"><h3>담당 폴더</h3>${folderBody}</div>`
  );
}

/**
 * 트리맵을 먼저 그리고 그 아래 두 쪽 순서를 같은 데이터에서 둘 다 그린다. 개발자 쪽은 투어 데이터 순서 그대로다.
 * 트리맵은 쪽과 상관없이 하나다
 */
function renderFiles(data: TourData, opts: RenderTourHtmlOptions): string {
  const treemap = scanNote(opts.scan) + renderTourTreemap(data.treemap, data.stops);
  if (data.stops.length === 0) return `${treemap}<p class="muted">투어로 고른 파일이 없어요</p>`;
  const dev = projectTour(data, 'developer');
  const planner = projectTour(data, 'planner');
  return (
    treemap +
    `<div class="tour-order"${sideOnly('developer')}>${stopList(data, dev.order, developerItem)}</div>` +
    `<div class="tour-order"${sideOnly('planner')}>${plannerView(data, planner.groups, opts)}</div>`
  );
}

function stopFacts(s: TourStop): string {
  return [
    s.lines !== undefined ? `${num(s.lines)}줄` : undefined,
    `이 파일을 쓰는 파일 ${num(s.fanIn)}개`,
    `이 파일이 부르는 파일 ${num(s.fanOut)}개`,
    s.hops !== undefined ? `진입점에서 ${s.hops}단계` : '진입점에서 닿지 않음',
  ]
    .filter((x) => x !== undefined)
    .join(', ');
}

function renderStopDetail(s: TourStop, i: number): string {
  const kinds = s.hotSpotKinds.map((k) => `<span class="chip">${esc(HOT_SPOT_NAMES[k])}</span>`);
  const does =
    s.description !== undefined
      ? `<p>${esc(s.description)}</p>${renderTermChips(termChipsFromText(s.description))}`
      : '<p class="muted">AI가 쓴 설명은 아직 없어요. 위 숫자와 아래 코드는 코드에서 바로 읽었어요.</p>';
  const facts =
    s.facts.length > 0
      ? `<ul class="facts">${s.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`
      : '';
  const svg = safeSvg(s.ring?.svg);
  const ring =
    s.ring !== undefined
      ? `<div class="ring" data-direct="${s.ring.directCount}" data-two-hop="${s.ring.twoHopCount}" data-farther="${s.ring.fartherCount}" data-impacted="${s.ring.impactedCount}">${svg ?? ''}</div>`
      : '<p class="muted">고치면 닿는 곳을 세지 못했어요</p>';
  return (
    `<article class="stop-detail" data-stop-detail="${i}" hidden>` +
    `<header><span class="chip">${esc(TOUR_ROLE_NAMES[s.role])}</span>${kinds.join('')}` +
    (s.changed === true ? '<span class="badge changed">바뀜</span>' : '') +
    `<h2 id="stop-title-${i}">${esc(s.path)}</h2><p class="muted">${esc(stopFacts(s))}</p></header>` +
    `<section><h3>하는 일</h3>${does}${facts}</section>` +
    `<section><h3>고치면 닿는 곳</h3>${ring}</section>` +
    `<section><h3>코드</h3><pre class="code" tabindex="0" aria-label="${esc(s.path)} 코드"><code>${esc(s.code)}</code></pre>` +
    (s.codeTruncated ? '<p class="muted">앞부분만 실었어요</p>' : '') +
    '</section></article>'
  );
}

/** 섹션 머리. 머리표는 TOUR_SECTIONS 제목이고 제목 안 em 한 단어가 강조색 기울임이 된다 */
const SECTION_HEADS: Record<Exclude<TourSectionId, 'overview'>, { head: string; lede: string }> = {
  structure: {
    head: '한눈에 보는 <em>큰 그림</em>',
    lede: '사용자가 누르는 곳부터 바깥 도구까지 무엇이 무엇을 부르는지 카드로 그렸어요',
  },
  tools: {
    head: '이 레포가 기대는 <em>도구</em>',
    lede: '매니페스트와 import에서 찾은 도구예요. 카드마다 찾은 근거를 같이 적었어요',
  },
  hotspots: {
    head: '고치기 전에 볼 <em>자리</em>',
    lede: '많이 쓰이거나 크거나 서로 부르거나 테스트가 없는 파일이에요. 막대 길이는 줄 수예요',
  },
  files: {
    head: '<em>파일</em> 지도와 둘러볼 순서',
    lede: '넓이는 줄 수, 색은 역할이에요. 투어 파일을 누르면 서랍에 코드와 하는 일이 열려요',
  },
};

function sectionHead(id: Exclude<TourSectionId, 'overview'>): string {
  const h = SECTION_HEADS[id];
  return (
    '<header class="sec-head">' +
    `<p class="eyebrow">${esc(sectionTitle(id))}</p>` +
    `<h2 class="headline">${h.head}</h2>` +
    `<p class="sec-lede">${esc(h.lede)}</p></header>`
  );
}

const roleRules = TOUR_ROLES.map((r) => `.tr-${r} { --role: ${tourRoleVar(r)}; }`).join('\n');

const TOUR_CSS = `:root { --tour-tabs-h: 60px; --sheet: var(--gestalt-color-sheet); --mark: var(--gestalt-color-mark); --mark-soft: var(--gestalt-color-mark-subtle); --serif: var(--gestalt-font-serif); }
body { margin: 0; background: var(--gestalt-color-surface-0); color: var(--text); font: var(--gestalt-type-body-size)/1.6 var(--font); -webkit-font-smoothing: antialiased; }
${roleRules}
html[data-tour-side="developer"] [data-side-only="planner"], html[data-tour-side="planner"] [data-side-only="developer"] { display: none; }
.tour-shell { display: grid; grid-template-columns: 248px minmax(0, 1fr); min-height: 100vh; }
.tour-side { position: sticky; top: 0; align-self: start; display: grid; align-content: start; gap: 20px; height: 100vh; box-sizing: border-box; overflow-y: auto; padding: 24px 20px; border-right: 1px solid var(--border); background: var(--sheet); }
.side-brand { display: flex; align-items: center; gap: 8px; margin: 0; font-weight: var(--gestalt-weight-semibold); color: var(--text); }
.brand-mark { display: inline-grid; place-items: center; width: 26px; height: 26px; border-radius: var(--gestalt-radius-input); background: var(--mark-soft); color: var(--mark); font: italic var(--gestalt-weight-semibold) var(--gestalt-type-body-size)/1 var(--serif); }
.side-repo { margin: 2px 0 0; color: var(--text-3); font: var(--gestalt-type-caption-size) var(--mono); word-break: break-all; }
.side-label { margin: 0 0 6px; }
.side-toggle { display: flex; gap: 2px; padding: 3px; border: 1px solid var(--border); border-radius: var(--gestalt-radius-pill); background: var(--gestalt-color-surface-0); }
.side-pick { flex: 1; padding: 0 6px; white-space: nowrap; border: 0; border-radius: var(--gestalt-radius-pill); background: none; color: var(--text-2); font-size: var(--gestalt-type-caption-size); line-height: 26px; cursor: pointer; }
.side-pick[aria-pressed="true"] { background: var(--text); color: var(--gestalt-color-surface-0); font-weight: var(--gestalt-weight-semibold); }
.side-nav { display: grid; gap: 2px; }
.side-nav a { display: flex; justify-content: space-between; padding: 5px 10px; border-radius: var(--gestalt-radius-input); color: var(--text-2); text-decoration: none; font-size: var(--gestalt-type-body-size); }
.side-nav a:hover, .side-nav a[aria-current="true"] { background: var(--gestalt-color-surface-0); color: var(--text); }
.side-nav a[aria-current="true"] { font-weight: var(--gestalt-weight-semibold); }
.side-facts { display: grid; gap: 8px; margin: 0; }
.side-facts div { display: flex; justify-content: space-between; gap: 8px; font-size: var(--gestalt-type-caption-size); }
.side-facts dt { color: var(--text-3); }
.side-facts dd { margin: 0; color: var(--text); font-variant-numeric: tabular-nums; }
.tour-main { min-width: 0; }
.tour-tabs { position: sticky; top: 0; z-index: 2; display: flex; justify-content: center; padding: 12px 24px; background: color-mix(in srgb, var(--gestalt-color-surface-0) 88%, transparent); backdrop-filter: blur(8px); }
.tour-tabs ul { display: flex; gap: 2px; margin: 0; padding: 4px; list-style: none; border: 1px solid var(--border); border-radius: var(--gestalt-radius-pill); background: var(--sheet); }
.tour-tabs a { display: block; padding: 4px 16px; border-radius: var(--gestalt-radius-pill); color: var(--text-2); text-decoration: none; font-size: var(--gestalt-type-body-size); }
.tour-tabs a:hover { color: var(--text); }
.tour-tabs a[aria-current="true"] { background: var(--text); color: var(--gestalt-color-surface-0); font-weight: var(--gestalt-weight-semibold); }
main { max-width: 1040px; margin: 0 auto; padding: 8px 40px 96px; }
.tour-section { padding: 40px 0; scroll-margin-top: var(--tour-tabs-h); }
.tour-section + .tour-section { border-top: 1px solid var(--border); }
.eyebrow { margin: 0; color: var(--mark); font-size: var(--gestalt-type-eyebrow-size); font-weight: var(--gestalt-weight-semibold); letter-spacing: 0.08em; text-transform: uppercase; }
.display { margin: 10px 0 0; font: var(--gestalt-weight-regular) var(--gestalt-type-display-size)/1.1 var(--gestalt-font-heading); letter-spacing: -0.012em; color: var(--text); }
.headline { margin: 6px 0 0; font: var(--gestalt-weight-regular) var(--gestalt-type-headline-size)/1.2 var(--gestalt-font-heading); letter-spacing: -0.012em; color: var(--text); }
.display em, .headline em { font-style: italic; color: var(--mark); }
.lede { max-width: 680px; margin: 14px 0 0; font: var(--gestalt-type-title-size)/1.6 var(--serif); color: var(--text-2); }
.lede.muted { font-size: var(--gestalt-type-body-size); color: var(--text-3); }
.sec-head { margin-bottom: 20px; }
.sec-lede { max-width: 640px; margin: 6px 0 0; color: var(--text-2); }
.hero-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; margin-top: 16px; }
.base-commit { margin: 0; color: var(--text-2); font-size: var(--gestalt-type-body-size); }
.base-commit code, .term, pre.code, .file-link, code { font-family: var(--mono); }
.muted { color: var(--text-3); font-size: var(--gestalt-type-body-size); }
.changed-note { margin: 6px 0 0; color: var(--text-2); font-size: var(--gestalt-type-body-size); }
.stat-grid { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 12px; margin-top: 28px; }
.stat-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.stat-card { margin: 0; padding: 16px 18px; border: 1px solid var(--border); border-radius: var(--gestalt-radius-panel); background: var(--sheet); }
.stat-value { margin: 6px 0 0; font: var(--gestalt-weight-regular) var(--gestalt-type-headline-size)/1.1 var(--gestalt-font-heading); letter-spacing: -0.012em; color: var(--text); font-variant-numeric: tabular-nums; }
.stat-sub { margin: 4px 0 0; color: var(--text-3); font-size: var(--gestalt-type-caption-size); }
.donut-body { display: flex; align-items: center; gap: 18px; margin-top: 10px; }
.donut { flex: none; width: 128px; height: 128px; transform: rotate(-90deg); }
.donut circle { fill: none; stroke-width: 6; }
.dn-track { stroke: var(--gestalt-color-surface-0); }
.dn-seg { stroke: var(--role); }
.donut-legend { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; font-size: var(--gestalt-type-caption-size); color: var(--text-2); }
.donut-legend li { display: flex; align-items: center; gap: 6px; }
.dn-pct { margin-left: auto; padding-left: 8px; color: var(--text); font-variant-numeric: tabular-nums; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: var(--gestalt-radius-pill); background: var(--role); }
.chip { display: inline-block; margin-right: 6px; padding: 0 8px; border: 1px solid var(--border-strong); border-radius: var(--gestalt-radius-pill); font-size: var(--gestalt-type-caption-size); line-height: 20px; color: var(--text-2); }
.badge.changed { display: inline-block; margin: 0 6px; padding: 0 7px; border: 1px solid var(--gestalt-color-diff-changed-text); border-radius: var(--gestalt-radius-pill); font-size: var(--gestalt-type-caption-size); line-height: 18px; color: var(--gestalt-color-diff-changed-text); }
.sketch-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; }
.sketch-head .muted { margin: 0; }
.walk-cta, button.walk-cta { display: inline-flex; align-items: center; gap: 8px; padding: 8px 16px; border: 0; border-radius: var(--gestalt-radius-pill); background: var(--text); color: var(--gestalt-color-surface-0); font-size: var(--gestalt-type-body-size); font-weight: var(--gestalt-weight-semibold); cursor: pointer; }
.walk-cta[aria-pressed="true"] { box-shadow: var(--gestalt-shadow-tab-active); }
.arrow { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.sketch-wrap { overflow-x: auto; padding: 16px 0 8px; }
.sketch { display: flex; align-items: center; gap: 8px; min-width: min-content; }
.sk-col { display: grid; gap: 12px; flex: 1 1 0; min-width: 200px; max-width: 280px; }
.sk-join { flex: none; color: var(--text-3); }
.sk-card { position: relative; display: grid; gap: 8px; padding: 18px 16px 14px; overflow: hidden; border: 1px solid var(--border); border-radius: var(--gestalt-radius-panel); background: var(--sheet); }
.sk-card::before { content: ""; position: absolute; inset: 0 0 auto; height: 4px; background: var(--role, var(--border-strong)); }
.sk-card.k-tool { border-style: dashed; }
.sk-top { display: flex; align-items: center; gap: 8px; }
.sk-icon { width: 30px; height: 30px; padding: 6px; box-sizing: border-box; border-radius: var(--gestalt-radius-input); background: color-mix(in srgb, var(--role, var(--text-3)) 14%, var(--sheet)); fill: none; stroke: var(--role, var(--text-2)); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.sk-role { color: var(--text-3); font-size: var(--gestalt-type-caption-size); font-weight: var(--gestalt-weight-semibold); }
.sk-names { display: grid; gap: 2px; }
.sk-name { margin: 0; font-size: var(--gestalt-type-body-size); font-weight: var(--gestalt-weight-semibold); line-height: 1.35; color: var(--text); }
.sk-sub { margin: 0; color: var(--text-3); font: var(--gestalt-type-caption-size) var(--mono); }
.sk-does { margin: 0; color: var(--text-2); font-size: var(--gestalt-type-body-size); line-height: 1.5; }
.tech-chip { justify-self: start; padding: 1px 8px; border-radius: var(--gestalt-radius-pill); background: color-mix(in srgb, var(--role, var(--text-3)) 12%, var(--sheet)); color: var(--text); font: var(--gestalt-type-caption-size)/1.6 var(--mono); }
.file-chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 0; padding: 0; list-style: none; }
.file-chips code, .file-chip { padding: 1px 6px; border: 1px solid var(--border); border-radius: var(--gestalt-radius-pill); background: var(--gestalt-color-surface-0); color: var(--text-2); font: var(--gestalt-type-caption-size)/1.6 var(--mono); max-width: 100%; box-sizing: border-box; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.terms { margin-top: 24px; display: grid; gap: 10px; }
.terms .term-chip { background: var(--sheet); }
.sketch-list { display: grid; gap: 6px; margin: 8px 0; padding: 0; list-style: none; }
.sketch-list li { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
.sketch-list .term { color: var(--text-3); font-size: var(--gestalt-type-caption-size); }
.sketch-list .does { color: var(--text-2); }
.scenarios ul { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.scenarios li { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
.scenarios h3 { margin: 24px 0 8px; font-size: var(--gestalt-type-body-size); }
button { font: inherit; color: inherit; }
.scenario, .walk-close, .drawer-close { padding: 4px 12px; border: 1px solid var(--border-strong); border-radius: var(--gestalt-radius-pill); background: var(--sheet); cursor: pointer; }
.scenario[aria-pressed="true"] { border-color: var(--focus); }
.walk-wrap { display: grid; gap: 8px; margin-top: 12px; }
.walk-wrap[hidden] { display: none; }
.walk-wrap .walk-close { justify-self: end; }
.walk-frame { width: 100%; height: 640px; border: 1px solid var(--border); border-radius: var(--gestalt-radius-panel); background: var(--sheet); }
.tool-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
.tool-grid > * { background: var(--sheet); }
.hs-counts { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 12px; padding: 0; list-style: none; }
.hs-tag { display: inline-block; padding: 0 10px; border-radius: var(--gestalt-radius-pill); font-size: var(--gestalt-type-caption-size); font-weight: var(--gestalt-weight-semibold); line-height: 22px; white-space: nowrap; color: var(--hs-ink); background: color-mix(in srgb, var(--hs-ink) 12%, var(--sheet)); }
.k-hub { --hs-ink: var(--gestalt-color-info-text); }
.k-large { --hs-ink: var(--gestalt-color-warning-text); }
.k-cycle { --hs-ink: var(--gestalt-color-danger-text); }
.k-untested { --hs-ink: var(--text-2); }
.hs-raw { margin: 0 0 12px; font-size: var(--gestalt-type-caption-size); color: var(--text-3); }
.hs-raw summary { cursor: pointer; }
.hs-sentences { display: grid; gap: 4px; margin: 8px 0 0; padding-left: 18px; color: var(--text-2); }
.hs-list { display: grid; margin: 0; padding: 0; list-style: none; border: 1px solid var(--border); border-radius: var(--gestalt-radius-panel); background: var(--sheet); overflow: hidden; }
.hs-item { display: grid; grid-template-columns: 120px minmax(0, 1fr) auto; align-items: center; gap: 16px; padding: 12px 16px; }
.hs-item + .hs-item { border-top: 1px solid var(--border); }
.hs-meter { display: grid; gap: 4px; }
.hs-bar { display: block; width: 100%; height: 6px; }
.hs-track { fill: var(--gestalt-color-surface-0); }
.hs-fill { fill: var(--hs-ink); }
.hs-lines { color: var(--text-3); font: var(--gestalt-type-caption-size) var(--mono); }
.hs-body { display: grid; gap: 6px; min-width: 0; }
.hs-sentence { margin: 0; color: var(--text); }
.hs-files { display: flex; flex-wrap: wrap; gap: 4px; }
.stops { display: grid; margin: 12px 0; padding: 0; list-style: none; border: 1px solid var(--border); border-radius: var(--gestalt-radius-panel); background: var(--sheet); overflow: hidden; }
.stop { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; padding: 10px 16px; }
.stop + .stop { border-top: 1px solid var(--border); }
.file-link { padding: 0; border: 0; background: none; color: var(--text); font-size: var(--gestalt-type-body-size); text-decoration: underline; text-decoration-color: var(--border-strong); text-underline-offset: 3px; cursor: pointer; }
.file-link.file-chip { padding: 1px 6px; border: 1px solid var(--border); font-size: var(--gestalt-type-caption-size); text-decoration: none; }
.file-link:hover, .file-link[aria-expanded="true"] { text-decoration-color: var(--text); border-color: var(--text-3); }
.stop-desc { flex-basis: 100%; color: var(--text-2); }
.p-group h3 { margin: 20px 0 8px; font-size: var(--gestalt-type-body-size); }
.p-folder h4 { margin: 12px 0 4px; font: var(--gestalt-weight-semibold) var(--gestalt-type-body-size) var(--mono); color: var(--text-2); }
.p-stop .p-does { flex-basis: 100%; font-size: var(--gestalt-type-body-size); color: var(--text); }
.p-stop .p-does.muted { font-size: var(--gestalt-type-body-size); color: var(--text-3); }
.p-stop .file-link { font-size: var(--gestalt-type-caption-size); color: var(--text-3); }
.p-scenarios { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.p-scenarios > li { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
.p-steps { flex-basis: 100%; margin: 4px 0 0; padding-left: 20px; color: var(--text-2); }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.drawer { position: fixed; top: 0; right: 0; bottom: 0; z-index: 3; width: min(600px, 100vw); overflow-y: auto; padding: 16px 20px 40px; box-sizing: border-box; background: var(--sheet); border-left: 1px solid var(--border-strong); }
.drawer[hidden] { display: none; }
.drawer .drawer-close { position: sticky; top: 0; float: right; }
.stop-detail h2 { margin: 8px 0 0; font: var(--gestalt-weight-semibold) var(--gestalt-type-body-size) var(--mono); word-break: break-all; }
.stop-detail h3 { margin: 20px 0 6px; color: var(--mark); font-size: var(--gestalt-type-caption-size); font-weight: var(--gestalt-weight-semibold); letter-spacing: 0.08em; }
.stop-detail .ring svg { max-width: 100%; height: auto; }
.stop-detail .facts { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 8px 0; padding: 0; list-style: none; color: var(--text-2); }
pre.code { margin: 0; padding: 12px; overflow-x: auto; border: 1px solid var(--border); border-radius: var(--gestalt-radius-input); background: var(--gestalt-color-surface-0); font-size: var(--gestalt-type-caption-size); line-height: 1.5; }
@media (max-width: 900px) {
  .tour-shell { grid-template-columns: minmax(0, 1fr); }
  .tour-side { position: static; height: auto; border-right: 0; border-bottom: 1px solid var(--border); }
  .side-nav { display: none; }
  .tour-tabs { overflow-x: auto; justify-content: flex-start; }
  main { padding: 8px 20px 64px; }
  .stat-grid { grid-template-columns: minmax(0, 1fr); }
  .hs-item { grid-template-columns: minmax(0, 1fr); gap: 8px; }
}
`;

/**
 * 투어 데이터로 HTML 파일 하나를 만든다. 같은 입력이면 같은 바이트다.
 * 넘기기 전에 maskDeepSecrets로 비밀값을 가린 데이터를 넣는다
 */
export function renderTourHtml(data: TourData, opts: RenderTourHtmlOptions = {}): string {
  const changedCount = data.stops.filter((s) => s.changed === true).length;
  const bodies: Record<TourSectionId, string> = {
    overview: renderOverview(data, changedCount) + scanNote(opts.scan),
    structure: renderStructure(data, opts),
    tools: renderTools(data),
    hotspots: renderHotSpots(data),
    files: renderFiles(data, opts),
  };
  // 개요는 h1이 제목을 대신한다
  const sections = TOUR_SECTIONS.map(
    ({ id }) =>
      `<section id="${id}" class="tour-section" data-section="${id}">` +
      (id === 'overview' ? '' : sectionHead(id)) +
      bodies[id] +
      '</section>',
  ).join('\n');
  const side = tourSideOf(opts.reader);
  // 처음 쪽 단추에는 받은 reader를 그대로 싣는다. 토글로 돌아와도 같은 data-reader가 된다
  const readerOf = (s: TourSide): string =>
    s === side && opts.reader !== undefined ? opts.reader : TOUR_SIDE_AUDIENCE[s];
  const toggle =
    '<div><p class="eyebrow side-label">보는 사람</p>' +
    '<div class="side-toggle" role="group" aria-label="보는 사람">' +
    TOUR_SIDES.map(
      (s) =>
        `<button type="button" class="side-pick" data-side-pick="${s}" data-reader-value="${esc(readerOf(s))}" aria-pressed="${s === side}">${esc(TOUR_SIDE_NAMES[s])}</button>`,
    ).join('') +
    '</div></div>';
  // 스크립트가 돌기 전에는 첫 섹션 탭이 켜져 있다
  const current = (id: TourSectionId): string =>
    id === TOUR_SECTIONS[0]!.id ? ' aria-current="true"' : '';
  const sideFacts: [string, number][] = [
    ['코드 파일', data.counts.codeFiles],
    ['테스트 파일', data.counts.testFiles],
    ['진입점에서 닿는 파일', data.counts.reachable],
    ['투어 파일', data.stops.length],
  ];
  const sidebar =
    '<aside class="tour-side" aria-label="투어 정보">' +
    `<div><p class="side-brand"><span class="brand-mark" aria-hidden="true">g</span>온보딩 투어</p>` +
    `<p class="side-repo">${esc(data.repoName)}</p></div>` +
    toggle +
    '<nav class="side-nav" aria-label="섹션 목록">' +
    TOUR_SECTIONS.map(
      (s) => `<a href="#${s.id}" data-tab="${s.id}"${current(s.id)}>${esc(s.title)}</a>`,
    ).join('') +
    '</nav>' +
    `<dl class="side-facts">${sideFacts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${num(v)}</dd></div>`).join('')}</dl>` +
    '</aside>';
  const tabs =
    '<nav class="tour-tabs" aria-label="섹션"><ul>' +
    TOUR_SECTIONS.map(
      (s) => `<li><a href="#${s.id}" data-tab="${s.id}"${current(s.id)}>${esc(s.title)}</a></li>`,
    ).join('') +
    '</ul></nav>';
  const drawer =
    '<aside id="tour-drawer" class="drawer" role="dialog" aria-modal="true" aria-label="파일 서랍" hidden>' +
    '<button type="button" class="drawer-close" aria-label="파일 서랍 닫기">닫기</button>' +
    data.stops.map(renderStopDetail).join('') +
    '</aside>';

  // 종이 톤은 기본 테마 변수를 덮으므로 토큰 CSS 바로 뒤에 싣는다
  const styleBody = `${renderTokenCss()}\n${warmPaperThemeCss()}\n${TOOL_CARD_CSS}${TERM_CHIP_CSS}${TOUR_CSS}${TREEMAP_CSS}`;
  // srcdoc 문서는 바깥 문서의 CSP를 물려받는다. 안쪽 스크립트와 스타일 해시도 바깥 정책에 같이 적는다
  const inner =
    opts.walkHtml !== undefined ? inlineBodies(opts.walkHtml) : { scripts: [], styles: [] };
  return [
    '<!doctype html>',
    `<html lang="ko" data-reader="${esc(readerOf(side))}" data-tour-side="${side}">`,
    '<head>',
    '<meta charset="utf-8">',
    cspMeta('shared', {
      scripts: [TOUR_CLIENT_SCRIPT, ...inner.scripts],
      styles: [styleBody, ...inner.styles],
    }),
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(data.repoName)} 둘러보기</title>`,
    `<style>${styleBody}</style>`,
    '</head>',
    `<body data-generated-at="${esc(data.generatedAt)}">`,
    '<div class="tour-shell">',
    sidebar,
    `<div class="tour-main">${tabs}<main>${sections}</main></div>`,
    '</div>',
    drawer,
    `<script>${TOUR_CLIENT_SCRIPT}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

export type TourWalkResult = { ok: true; html: string } | { ok: false; errors: string[] };

/**
 * 시나리오 따라가기에 쓸 아키텍처 드릴다운 HTML(공유본). 투어 데이터를 IR로 옮겨 render 액션과 같은 길로 그린다.
 * 시나리오가 없으면 그릴 게 없어 errors로 돌려준다
 */
export async function renderTourWalkHtml(
  data: TourData,
  opts: { reader?: Audience } = {},
): Promise<TourWalkResult> {
  if (data.scenarios.length === 0) return { ok: false, errors: ['시나리오가 없다'] };
  const r = validateArchitectureIr(tourArchitectureIr(data), { checkFiles: false });
  if (!r.ok) return { ok: false, errors: r.errors.map((e) => e.message) };
  const drilldown = await computeDrilldown(r.value);
  return {
    ok: true,
    html: renderDrilldownHtml(r.value, drilldown, {
      audience: 'shared',
      ...(opts.reader !== undefined ? { reader: opts.reader } : {}),
    }),
  };
}
