/**
 * 개발자 온보딩 투어 HTML. 파일 하나로 끝나고 외부 자원을 부르지 않는다.
 * 섹션은 TOUR_SECTIONS 순서(개요, 구조, 도구, hot spot, 파일)로 그리고 파일을 누르면 서랍에 코드와 하는 일,
 * 파급 링을 보인다. 시나리오 따라가기는 아키텍처 드릴다운 HTML을 iframe에 넣어 그 화면의 walk 모드로 돌린다.
 * 파일 섹션 맨 위에는 폴더와 파일을 줄 수 넓이로 놓은 트리맵이 있고 투어 파일 타일을 누르면 같은 서랍이 열린다.
 * 개발자 쪽과 기획자 쪽 순서를 같은 데이터에서 둘 다 그려 싣고 토글은 `<html data-tour-side>`만 바꿔 한쪽을 숨긴다.
 * 글자는 전부 이스케이프하고 색은 테마 토큰 변수만 쓴다. 비밀값은 부르는 쪽이 maskDeepSecrets로 먼저 가린다
 */
import type { Audience } from '#engine/explain/audience.js';
import { cspMeta } from './csp.js';
import { computeDrilldown } from './drilldown.js';
import { THEME_BOOT_SCRIPT } from './html-client.js';
import {
  escapeHtml,
  renderDrilldownHtml,
  renderTermChips,
  TERM_CHIP_CSS,
} from './html-renderer.js';
import { renderTokenCss } from './html-theme.js';
import { cardNames, nodeLabel, termChipsFromText } from './node-label.js';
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
  type TourHotSpotKind,
  type TourSectionId,
  type TourStop,
} from './tour.js';
import { TOUR_CLIENT_SCRIPT } from './tour-client.js';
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
      `코드 파일 ${num(scan.total)}개 중 ${num(scan.scanned)}개만 읽어 줄 수와 레이어를 셌다. 트리맵에 빠진 파일이 있다`,
    );
  }
  if (scan.repoFilesTruncated) notes.push('레포 파일이 많아 도구를 찾을 때 일부 파일만 봤다');
  return notes.map((n) => `<p class="scan-note muted">${esc(n)}</p>`).join('');
}

function sectionTitle(id: TourSectionId): string {
  return TOUR_SECTIONS.find((s) => s.id === id)!.title;
}

function renderOverview(data: TourData, changedCount: number): string {
  const commit =
    data.baseCommit !== undefined
      ? `<p class="base-commit">기준 커밋 <code>${esc(data.baseCommit.slice(0, SHORT_COMMIT))}</code></p>`
      : '<p class="base-commit">git 기록이 없어 기준 커밋을 적지 못했다</p>';
  const facts = [
    `코드 파일 ${num(data.counts.codeFiles)}개`,
    `테스트 파일 ${num(data.counts.testFiles)}개`,
    `진입점에서 닿는 파일 ${num(data.counts.reachable)}개`,
    `투어 파일 ${num(data.stops.length)}개`,
  ];
  const layerText =
    data.layers.layers.length > 0
      ? `코드가 보여 준 레이어: ${data.layers.layers.map((l) => TOUR_LAYER_NAMES[l]).join(', ')}`
      : '화면이나 서버 레이어를 보여 주는 증거가 없어 라이브러리로 그렸다';
  const changed =
    data.baseCommit !== undefined
      ? `<p class="changed-note">기준 커밋 뒤 바뀐 투어 파일 ${num(changedCount)}개에 <span class="badge changed">바뀜</span> 표시를 붙였다</p>`
      : '';
  const overview =
    data.overview !== undefined
      ? `<p class="overview-text">${esc(data.overview)}</p>`
      : '<p class="overview-text muted">세션 모델이 쓴 개요가 아직 없다. 아래 숫자와 그림은 코드에서 바로 셌다.</p>';
  return (
    `<header class="tour-head"><h1>${esc(data.repoName)} 둘러보기</h1>${commit}</header>` +
    overview +
    `<ul class="facts">${facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` +
    `<p class="muted">${esc(layerText)}</p>` +
    changed
  );
}

const BOX_W = 176;
const BOX_H = 64;
const GAP_X = 56;
const GAP_Y = 40;
const PAD = 16;
const NAME_UNITS = 22;

function clip(s: string, units = NAME_UNITS): string {
  let n = 0;
  let out = '';
  for (const ch of s) {
    n += /[ᄀ-ᇿ㄰-㆏가-힯一-鿿]/.test(ch) ? 2 : 1;
    if (n > units) return `${out}…`;
    out += ch;
  }
  return out;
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
      grid.set(n.id, { col: anchor.col + j, row: 1 });
    });
  } else {
    const parts = others.filter((n) => n.kind !== 'person');
    const rows = Math.max(parts.length, tools.length, 1);
    for (const p of others.filter((n) => n.kind === 'person'))
      grid.set(p.id, { col: 0, row: (rows - 1) / 2 });
    parts.forEach((n, i) => grid.set(n.id, { col: 1, row: i }));
    tools.forEach((n, j) => grid.set(n.id, { col: 2, row: j }));
  }
  return grid;
}

/** 쪽마다 따로 그리고 CSS가 지금 쪽이 아닌 것을 숨긴다 */
const sideOnly = (side: TourSide): string => ` data-side-only="${side}"`;

function renderSketchSvg(sketch: TourSketch): string {
  const grid = sketchGrid(sketch);
  const at = (id: string): { x: number; y: number } => {
    const c = grid.get(id) ?? { col: 0, row: 0 };
    return { x: PAD + c.col * (BOX_W + GAP_X), y: PAD + c.row * (BOX_H + GAP_Y) };
  };
  const cells = [...grid.values()];
  const width = PAD * 2 + (Math.max(0, ...cells.map((c) => c.col)) + 1) * (BOX_W + GAP_X) - GAP_X;
  const height = PAD * 2 + (Math.max(0, ...cells.map((c) => c.row)) + 1) * (BOX_H + GAP_Y) - GAP_Y;

  const edges = sketch.edges
    .map((e) => {
      const a = at(e.from);
      const b = at(e.to);
      const sameRow = Math.abs(a.y - b.y) < 1;
      const [x1, y1, x2, y2] =
        sameRow || b.x > a.x
          ? [a.x + BOX_W, a.y + BOX_H / 2, b.x, b.y + BOX_H / 2]
          : [a.x + BOX_W / 2, a.y + BOX_H, b.x + BOX_W / 2, b.y];
      return `<line class="sk-edge" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" marker-end="url(#sk-arrow)"/>`;
    })
    .join('');

  const box = (n: TourSketchNode): string => {
    const { x, y } = at(n.id);
    const tip = [n.displayName, n.label, n.description ?? n.does].join(' — ');
    const names = TOUR_SIDES.map((side) => {
      const c = cardNames(nodeLabel(n, TOUR_SIDE_AUDIENCE[side]));
      const second =
        c.secondary !== undefined
          ? `<text class="sk-sub" x="${x + 14}" y="${y + 46}">${esc(clip(c.secondary, 26))}</text>`
          : '';
      return (
        `<g class="sk-names"${sideOnly(side)}>` +
        `<text class="sk-name" x="${x + 14}" y="${y + 27}">${esc(clip(c.primary))}</text>${second}</g>`
      );
    }).join('');
    return (
      `<g class="sk-node k-${n.kind}" data-node="${esc(n.id)}"><title>${esc(tip)}</title>` +
      `<rect class="sk-box" x="${x}" y="${y}" width="${BOX_W}" height="${BOX_H}" rx="10"/>` +
      `${names}</g>`
    );
  };

  return (
    `<svg class="sketch" role="img" aria-labelledby="sketch-title" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">` +
    '<title id="sketch-title">구조 그림</title>' +
    '<defs><marker id="sk-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
    '<path class="sk-tip" d="M0 0L10 5L0 10z"/></marker></defs>' +
    edges +
    sketch.nodes.map(box).join('') +
    '</svg>'
  );
}

function renderSketchList(sketch: TourSketch): string {
  return (
    '<ul class="sketch-list">' +
    sketch.nodes
      .filter((n) => n.kind !== 'person')
      .map(
        (n) =>
          `<li data-node="${esc(n.id)}"><strong class="plain">${esc(n.displayName)}</strong> <span class="term">${esc(n.label)}</span>` +
          `<span class="does">${esc(n.description ?? n.does)}</span>` +
          (n.files.length > 0
            ? `<span class="files">${n.files.map((f) => `<code>${esc(f)}</code>`).join(' ')}</span>`
            : '') +
          '</li>',
      )
      .join('') +
    '</ul>'
  );
}

function renderStructure(data: TourData, opts: RenderTourHtmlOptions): string {
  const scenarios =
    opts.walkHtml !== undefined && data.scenarios.length > 0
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
        `<iframe id="walk-frame" class="walk-frame" title="시나리오 따라가기" data-srcdoc="${esc(opts.walkHtml)}"></iframe>` +
        '</div>'
      : '';
  const shapeNote: Record<TourSketch['shape'], string> = {
    app: '사용자에서 레이어를 거쳐 외부 도구까지 이어 그렸다',
    folders: '앱 레이어 증거가 없어 큰 폴더 위주로 그렸다',
    files: '폴더가 하나뿐이라 주요 파일 위주로 그렸다',
  };
  return (
    `<p class="muted">${esc(shapeNote[data.sketch.shape])}</p>` +
    `<div class="sketch-wrap">${renderSketchSvg(data.sketch)}</div>` +
    renderSketchList(data.sketch) +
    scenarios
  );
}

function renderTools(data: TourData): string {
  const cards = data.tools.flatMap((t) => {
    const entry = STACK_CATALOG_BY_ID.get(t.toolId);
    return entry !== undefined ? [renderToolCard(toolCardModel(entry, t.evidence))] : [];
  });
  if (cards.length === 0) return '<p class="muted">매니페스트에서 알아본 도구가 없다</p>';
  return `<div class="tool-grid">${cards.join('')}</div>`;
}

function stopButton(data: TourData, path: string): string {
  const i = data.stops.findIndex((s) => s.path === path);
  return i >= 0
    ? `<button type="button" class="file-link" data-stop="${i}" aria-expanded="false" aria-controls="tour-drawer">${esc(path)}</button>`
    : `<code>${esc(path)}</code>`;
}

function renderHotSpots(data: TourData): string {
  if (data.hotSpots.items.length === 0)
    return '<p class="muted">허브, 큰 파일, 서로 부르는 묶음, 테스트 없는 파일 중 걸린 게 없다</p>';
  const sentences =
    data.hotSpots.sentences.length > 0
      ? `<ul class="hs-sentences">${data.hotSpots.sentences.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`
      : '';
  const items = data.hotSpots.items
    .map(
      (h) =>
        `<li class="hs-item k-${h.kind}"><span class="chip">${esc(HOT_SPOT_NAMES[h.kind])}</span>` +
        `<span class="hs-files">${h.files.map((f) => stopButton(data, f)).join(' ')}</span>` +
        `<span class="muted">${esc(h.sentence)}</span></li>`,
    )
    .join('');
  return `${sentences}<ul class="hs-list">${items}</ul>`;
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
      : '<span class="p-does muted">하는 일 설명이 아직 없다</span>') +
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
  if (scenarios.length === 0) return '<p class="muted">따라갈 시나리오가 없다</p>';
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
      : '<p class="muted">화면 레이어를 보여 주는 증거가 없어 비워 두었다</p>';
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
      : '<p class="muted">화면 밖 투어 파일이 없다</p>';
  return (
    '<p class="muted">화면, 기능, 담당 폴더 순서로 둘러본다</p>' +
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
  if (data.stops.length === 0) return `${treemap}<p class="muted">고를 파일이 없다</p>`;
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
    `쓰는 파일 ${num(s.fanIn)}개`,
    `부르는 파일 ${num(s.fanOut)}개`,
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
      : '<p class="muted">세션 모델 설명이 아직 없다. 위 숫자와 아래 코드는 코드에서 바로 읽었다.</p>';
  const facts =
    s.facts.length > 0
      ? `<ul class="facts">${s.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`
      : '';
  const svg = safeSvg(s.ring?.svg);
  const ring =
    s.ring !== undefined
      ? `<div class="ring" data-direct="${s.ring.directCount}" data-two-hop="${s.ring.twoHopCount}" data-farther="${s.ring.fartherCount}" data-impacted="${s.ring.impactedCount}">${svg ?? ''}</div>`
      : '<p class="muted">파급 링을 세지 못했다</p>';
  return (
    `<article class="stop-detail" data-stop-detail="${i}" hidden>` +
    `<header><span class="chip">${esc(TOUR_ROLE_NAMES[s.role])}</span>${kinds.join('')}` +
    (s.changed === true ? '<span class="badge changed">바뀜</span>' : '') +
    `<h2 id="stop-title-${i}">${esc(s.path)}</h2><p class="muted">${esc(stopFacts(s))}</p></header>` +
    `<section><h3>하는 일</h3>${does}${facts}</section>` +
    `<section><h3>파급 링</h3>${ring}</section>` +
    `<section><h3>코드</h3><pre class="code" tabindex="0" aria-label="${esc(s.path)} 코드"><code>${esc(s.code)}</code></pre>` +
    (s.codeTruncated ? '<p class="muted">앞부분만 실었다</p>' : '') +
    '</section></article>'
  );
}

const TOUR_CSS = `body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.6 var(--font); -webkit-font-smoothing: antialiased; }
:root { --tour-nav-h: 48px; }
.tour-nav { position: sticky; top: 0; z-index: 2; display: flex; gap: 16px; padding: 10px 24px; background: var(--surface); border-bottom: 1px solid var(--border); }
.tour-nav a { color: var(--text-2); text-decoration: none; font-size: 13px; }
.tour-nav a:hover, .tour-nav a:focus-visible { color: var(--text); }
.side-toggle { display: flex; gap: 4px; margin-left: auto; }
.side-pick { padding: 0 10px; border: 1px solid var(--border-strong); border-radius: 8px; background: var(--surface); color: var(--text-2); font-size: 12px; line-height: 22px; cursor: pointer; }
.side-pick[aria-pressed="true"] { border-color: var(--focus); color: var(--text); }
html[data-tour-side="developer"] [data-side-only="planner"], html[data-tour-side="planner"] [data-side-only="developer"] { display: none; }
main { max-width: 1080px; margin: 0 auto; padding: 8px 24px 64px; }
.tour-section { padding: 24px 0; border-bottom: 1px solid var(--border); scroll-margin-top: var(--tour-nav-h); }
.tour-section > h2 { margin: 0 0 12px; font-size: 18px; }
.tour-head h1 { margin: 0; font-size: 24px; }
.base-commit { margin: 4px 0 0; color: var(--text-2); font-size: 13px; }
.base-commit code, .term, pre.code, .file-link, code { font-family: var(--mono); }
.muted { color: var(--text-3); font-size: 13px; }
.facts { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 8px 0; padding: 0; list-style: none; color: var(--text-2); }
.chip { display: inline-block; margin-right: 6px; padding: 0 8px; border: 1px solid var(--border-strong); border-radius: 999px; font-size: 11px; line-height: 20px; color: var(--text-2); }
.badge.changed { display: inline-block; margin: 0 6px; padding: 0 7px; border: 1px solid var(--gestalt-color-diff-changed-text); border-radius: 9px; font-size: 11px; line-height: 18px; color: var(--gestalt-color-diff-changed-text); }
.sketch-wrap { overflow-x: auto; padding: 8px 0; }
.sketch .sk-box { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1; }
.sketch .k-person .sk-box { fill: var(--surface-2); }
.sketch .k-tool .sk-box { stroke-dasharray: 4 3; }
.sketch .sk-name { fill: var(--text); font-size: 14px; font-weight: 590; }
.sketch .sk-sub { fill: var(--text-3); font: 11px var(--mono); }
.sketch .sk-edge { stroke: var(--edge-strong); stroke-width: 1.5; }
.sketch .sk-tip { fill: var(--edge-strong); }
.sketch-list { display: grid; gap: 6px; margin: 8px 0; padding: 0; list-style: none; }
.sketch-list li { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
.sketch-list .term { color: var(--text-3); font-size: 12px; }
html[data-tour-side="developer"] .sketch-list .term { order: -1; color: var(--text); font-size: 14px; font-weight: 590; }
html[data-tour-side="developer"] .sketch-list .plain { color: var(--text-2); font-size: 12px; font-weight: 400; }
.sketch-list .does { color: var(--text-2); }
.sketch-list .files code { font-size: 12px; color: var(--text-3); }
.scenarios ul { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.scenarios li { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
.scenarios h3 { margin: 16px 0 8px; font-size: 14px; }
button { font: inherit; color: inherit; }
.scenario, .walk-close, .drawer-close { padding: 4px 12px; border: 1px solid var(--border-strong); border-radius: 8px; background: var(--surface); cursor: pointer; }
.scenario[aria-pressed="true"] { border-color: var(--focus); }
.walk-wrap { display: grid; gap: 8px; margin-top: 12px; }
.walk-wrap[hidden] { display: none; }
.walk-wrap .walk-close { justify-self: end; }
.walk-frame { width: 100%; height: 640px; border: 1px solid var(--border); border-radius: var(--gestalt-radius-card); background: var(--surface); }
.tool-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
.hs-sentences, .hs-list, .stops { display: grid; gap: 8px; margin: 8px 0; padding: 0; list-style: none; }
.hs-item, .stop { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; }
.stops { counter-reset: stop; }
.file-link { padding: 0; border: 0; background: none; color: var(--text); font-size: 13px; text-decoration: underline; text-decoration-color: var(--border-strong); text-underline-offset: 3px; cursor: pointer; }
.file-link:hover, .file-link[aria-expanded="true"] { text-decoration-color: var(--text); }
.stop-desc { flex-basis: 100%; color: var(--text-2); }
.p-group h3 { margin: 16px 0 8px; font-size: 15px; }
.p-folder h4 { margin: 12px 0 4px; font: 600 13px var(--mono); color: var(--text-2); }
.p-stop .p-does { flex-basis: 100%; font-size: 15px; color: var(--text); }
.p-stop .p-does.muted { font-size: 13px; color: var(--text-3); }
.p-stop .file-link { font-size: 12px; color: var(--text-3); }
.p-scenarios { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.p-scenarios > li { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
.p-steps { flex-basis: 100%; margin: 4px 0 0; padding-left: 20px; color: var(--text-2); }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.drawer { position: fixed; top: 0; right: 0; bottom: 0; z-index: 3; width: min(600px, 100vw); overflow-y: auto; padding: 16px 20px 40px; box-sizing: border-box; background: var(--surface); border-left: 1px solid var(--border-strong); }
.drawer[hidden] { display: none; }
.drawer .drawer-close { position: sticky; top: 0; float: right; }
.stop-detail h2 { margin: 8px 0 0; font: 600 15px var(--mono); word-break: break-all; }
.stop-detail h3 { margin: 16px 0 6px; font-size: 13px; color: var(--text-2); }
.stop-detail .ring svg { max-width: 100%; height: auto; }
pre.code { margin: 0; padding: 12px; overflow-x: auto; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2); font-size: 12px; line-height: 1.5; }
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
      (id === 'overview' ? '' : `<h2>${esc(sectionTitle(id))}</h2>`) +
      bodies[id] +
      '</section>',
  ).join('\n');
  const side = tourSideOf(opts.reader);
  // 처음 쪽 단추에는 받은 reader를 그대로 싣는다. 토글로 돌아와도 같은 data-reader가 된다
  const readerOf = (s: TourSide): string =>
    s === side && opts.reader !== undefined ? opts.reader : TOUR_SIDE_AUDIENCE[s];
  const toggle =
    '<div class="side-toggle" role="group" aria-label="보는 사람">' +
    TOUR_SIDES.map(
      (s) =>
        `<button type="button" class="side-pick" data-side-pick="${s}" data-reader-value="${esc(readerOf(s))}" aria-pressed="${s === side}">${esc(TOUR_SIDE_NAMES[s])}</button>`,
    ).join('') +
    '</div>';
  const nav =
    '<nav class="tour-nav" aria-label="섹션">' +
    TOUR_SECTIONS.map((s) => `<a href="#${s.id}">${esc(s.title)}</a>`).join('') +
    toggle +
    '</nav>';
  const drawer =
    '<aside id="tour-drawer" class="drawer" role="dialog" aria-modal="true" aria-label="파일 서랍" hidden>' +
    '<button type="button" class="drawer-close" aria-label="파일 서랍 닫기">닫기</button>' +
    data.stops.map(renderStopDetail).join('') +
    '</aside>';

  const styleBody = `${renderTokenCss()}\n${TOOL_CARD_CSS}${TERM_CHIP_CSS}${TOUR_CSS}${TREEMAP_CSS}`;
  // srcdoc 문서는 바깥 문서의 CSP를 물려받는다. 안쪽 스크립트와 스타일 해시도 바깥 정책에 같이 적는다
  const inner =
    opts.walkHtml !== undefined ? inlineBodies(opts.walkHtml) : { scripts: [], styles: [] };
  return [
    '<!doctype html>',
    `<html lang="ko" data-reader="${esc(readerOf(side))}" data-tour-side="${side}">`,
    '<head>',
    '<meta charset="utf-8">',
    cspMeta('shared', {
      scripts: [THEME_BOOT_SCRIPT, TOUR_CLIENT_SCRIPT, ...inner.scripts],
      styles: [styleBody, ...inner.styles],
    }),
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(data.repoName)} 둘러보기</title>`,
    `<script>${THEME_BOOT_SCRIPT}</script>`,
    `<style>${styleBody}</style>`,
    '</head>',
    `<body data-generated-at="${esc(data.generatedAt)}">`,
    nav,
    `<main>${sections}</main>`,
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
