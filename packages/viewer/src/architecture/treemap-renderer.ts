/**
 * 투어 파일 섹션의 트리맵 SVG. 폴더 블록 안에 파일 타일을 놓고 타일 색은 레이어 판정(layer-evidence)으로 정한다.
 * 같은 레이어 타일은 같은 클래스(`l-<레이어>`)를 받아 같은 토큰 색이 된다. 색은 design-system 범주색 토큰만 쓴다.
 * 투어 파일 타일에는 목록 단추와 같은 `data-stop`을 붙여 투어 클라이언트의 서랍 열기를 그대로 탄다.
 * 투어 파일이 아닌 타일은 서랍이 없어 누를 수 없게 그리고 title에 그렇다고 적는다
 */
import { CATEGORY, categoryVar, type CategoryId } from '#design-system/theme/category.js';
import { escapeHtml } from './html-renderer.js';
import { EVIDENCED_LAYERS, type EvidencedLayer } from './stack-catalog.js';
import { TOUR_LAYER_NAMES, type TourTreemapFile } from './tour.js';
import { layoutTreemap, type TreemapBlock } from './treemap-layout.js';

/** SVG 좌표계. 화면 폭에 맞춰 늘고 준다 */
export const TREEMAP_VIEW = { w: 1000, h: 440 } as const;
/** 그리는 타일 상한. 넘으면 투어 파일은 다 남기고 나머지는 줄 수가 많은 순서로 고른다 */
export const TREEMAP_TILE_LIMIT = 400;

/**
 * 레이어별 범주색. ui는 구조도 client 범주와 같은 색이다. server 범주는 다크 화면에서 client와 색상이 가까워
 * 초록 계열인 api 범주를 쓴다
 */
export const TREEMAP_LAYER_CATEGORY: Record<EvidencedLayer, CategoryId> = {
  ui: CATEGORY.client,
  server: CATEGORY.api,
};
const NO_LAYER_NAME = '레이어 없음';
const ROOT_FOLDER_NAME = '맨 위 폴더';

const TILE_LABEL_MIN_W = 56;
const TILE_LABEL_MIN_H = 40;
const TILE_CHAR_W = 6.6;
const FOLDER_LABEL_MIN_H = 22;
const FOLDER_CHAR_W = 7.4;
/** 투어 파일 테두리를 타일 안쪽으로 들인 거리. 이웃 타일과 블록 테두리 선에 덮이지 않게 한다 */
const STOP_RING_INSET = 3;

const esc = escapeHtml;
const r1 = (n: number): string => String(Math.round(n * 10) / 10);
const num = (n: number): string => n.toLocaleString('en-US');

const layerClass = (layer: EvidencedLayer | undefined): string => `l-${layer ?? 'none'}`;
const layerName = (layer: EvidencedLayer | undefined): string =>
  layer !== undefined ? `${TOUR_LAYER_NAMES[layer]} 레이어` : NO_LAYER_NAME;

function fitText(s: string, width: number, charW: number): string | undefined {
  const room = Math.floor(width / charW);
  if (s.length <= room) return s;
  return room >= 4 ? `${s.slice(0, room - 1)}…` : undefined;
}

/** 상한을 넘으면 투어 파일을 먼저 남기고 나머지는 줄 수가 많은 순서로 채운다 */
function pickFiles(
  files: readonly TourTreemapFile[],
  stopIndex: ReadonlyMap<string, number>,
): { shown: TourTreemapFile[]; cut: number } {
  if (files.length <= TREEMAP_TILE_LIMIT) return { shown: [...files], cut: 0 };
  const stops = files.filter((f) => stopIndex.has(f.path));
  const rest = files
    .filter((f) => !stopIndex.has(f.path))
    .sort((a, b) => b.lines - a.lines || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .slice(0, Math.max(0, TREEMAP_TILE_LIMIT - stops.length));
  const keep = new Set([...stops, ...rest].map((f) => f.path));
  return { shown: files.filter((f) => keep.has(f.path)), cut: files.length - keep.size };
}

function renderBlock(
  block: TreemapBlock<TourTreemapFile>,
  stopIndex: ReadonlyMap<string, number>,
): string {
  const tiles = block.tiles.map(({ file, box }) => {
    const i = stopIndex.get(file.path);
    const name = file.path.split('/').pop() ?? file.path;
    const tip = `${file.path}, ${num(file.lines)}줄, ${layerName(file.layer)}`;
    const label =
      box.w >= TILE_LABEL_MIN_W && box.h >= TILE_LABEL_MIN_H
        ? fitText(name, box.w - 10, TILE_CHAR_W)
        : undefined;
    const text =
      label !== undefined
        ? `<text class="tm-name" x="${r1(box.x + 5)}" y="${r1(box.y + box.h - 7)}">${esc(label)}</text>`
        : '';
    const rect = `<rect x="${r1(box.x)}" y="${r1(box.y)}" width="${r1(box.w)}" height="${r1(box.h)}"/>`;
    const ring = `<rect class="tm-ring" x="${r1(box.x + STOP_RING_INSET)}" y="${r1(box.y + STOP_RING_INSET)}" width="${r1(Math.max(0, box.w - STOP_RING_INSET * 2))}" height="${r1(Math.max(0, box.h - STOP_RING_INSET * 2))}"/>`;
    const cls = `tm-tile ${layerClass(file.layer)}`;
    if (i === undefined)
      return (
        `<g class="${cls}" data-path="${esc(file.path)}">` +
        `<title>${esc(`${tip}. 투어 파일이 아니라 서랍이 없다`)}</title>${rect}${text}</g>`
      );
    return (
      `<g class="${cls} is-stop" data-path="${esc(file.path)}" data-stop="${i}" role="button" tabindex="0" ` +
      `aria-expanded="false" aria-controls="tour-drawer" aria-label="${esc(tip)}">` +
      `<title>${esc(`${tip}. 누르면 서랍이 열린다`)}</title>${rect}${ring}${text}</g>`
    );
  });
  const b = block.box;
  const folderText = block.folder === '.' ? ROOT_FOLDER_NAME : `${block.folder}/`;
  const folderLabel =
    b.h >= FOLDER_LABEL_MIN_H ? fitText(folderText, b.w - 10, FOLDER_CHAR_W) : undefined;
  return (
    `<g class="tm-block" data-folder="${esc(block.folder)}">` +
    tiles.join('') +
    `<rect class="tm-frame" x="${r1(b.x)}" y="${r1(b.y)}" width="${r1(b.w)}" height="${r1(b.h)}"/>` +
    (folderLabel !== undefined
      ? `<text class="tm-folder" x="${r1(b.x + 5)}" y="${r1(b.y + 15)}">${esc(folderLabel)}</text>`
      : '') +
    '</g>'
  );
}

/**
 * 파일 섹션에 넣을 트리맵. 쪽(개발자, 기획자)과 상관없이 하나만 그린다.
 * stops는 투어 파일 목록이고 그 순번이 `data-stop` 값이 된다
 */
export function renderTourTreemap(
  files: readonly TourTreemapFile[],
  stops: ReadonlyArray<{ path: string }>,
): string {
  if (files.length === 0) return '';
  const stopIndex = new Map(stops.map((s, i) => [s.path, i]));
  const { shown, cut } = pickFiles(files, stopIndex);
  const layout = layoutTreemap(shown, { x: 0, y: 0, w: TREEMAP_VIEW.w, h: TREEMAP_VIEW.h });
  if (layout.blocks.length === 0) return '';

  const present = new Set(layout.blocks.flatMap((bl) => bl.tiles.map((t) => t.file.layer)));
  const legend = [
    ...EVIDENCED_LAYERS.filter((l) => present.has(l)),
    ...(present.has(undefined) ? [undefined] : []),
  ]
    .map(
      (l) =>
        `<li><span class="tm-swatch ${layerClass(l)}" aria-hidden="true"></span>${esc(l !== undefined ? TOUR_LAYER_NAMES[l] : NO_LAYER_NAME)}</li>`,
    )
    .join('');
  const notes = [
    layout.skipped.length > 0
      ? `줄 수가 0인 파일 ${num(layout.skipped.length)}개는 넓이가 없어 뺐다`
      : undefined,
    cut > 0
      ? `파일이 많아 줄 수가 적은 파일 ${num(cut)}개를 뺐다. 투어 파일은 다 남겼다`
      : undefined,
  ].filter((x) => x !== undefined);

  return (
    '<div class="treemap-wrap">' +
    '<h3>파일 지도</h3>' +
    '<p class="muted">폴더가 블록, 파일이 타일이다. 넓이는 줄 수, 색은 레이어다. 테두리가 굵은 타일은 투어 파일이라 누르면 서랍이 열린다</p>' +
    `<svg class="treemap" role="group" aria-label="파일 지도" viewBox="0 0 ${TREEMAP_VIEW.w} ${TREEMAP_VIEW.h}">` +
    layout.blocks.map((bl) => renderBlock(bl, stopIndex)).join('') +
    '</svg>' +
    `<ul class="tm-legend">${legend}<li><span class="tm-swatch tm-swatch-stop" aria-hidden="true"></span>투어 파일</li></ul>` +
    notes.map((n) => `<p class="muted">${esc(n)}</p>`).join('') +
    '</div>'
  );
}

const layerRule = (layer: EvidencedLayer): string => {
  const c = TREEMAP_LAYER_CATEGORY[layer];
  return `.${layerClass(layer)} { --tm-fill: color-mix(in srgb, var(${categoryVar(c, 'text')}) 38%, var(--surface)); --tm-line: var(${categoryVar(c, 'text')}); }`;
};

/** 투어 CSS에 붙이는 트리맵 규칙. 색은 범주색 토큰과 투어 테마 변수만 쓴다 */
export const TREEMAP_CSS = `.treemap-wrap { margin: 0 0 16px; }
.treemap-wrap h3 { margin: 0 0 4px; font-size: 14px; }
.treemap { display: block; width: 100%; height: auto; margin: 8px 0; }
${EVIDENCED_LAYERS.map(layerRule).join('\n')}
.l-none { --tm-fill: var(--surface-2); --tm-line: var(--border-strong); }
.tm-tile rect { fill: var(--tm-fill); stroke: var(--bg); stroke-width: 1.5; }
.tm-tile.is-stop { cursor: pointer; }
.tm-tile .tm-ring { fill: none; stroke: var(--text); stroke-width: 2; }
.tm-tile.is-stop:hover .tm-ring { stroke-width: 3; }
.tm-tile.is-stop[aria-expanded="true"] .tm-ring { stroke: var(--focus); }
.tm-tile.is-stop:focus-visible .tm-ring, .tm-tile.is-stop:focus-visible > rect:not(.tm-ring) { stroke: var(--focus); stroke-width: 3; }
.tm-tile:focus { outline: none; }
.tm-name { fill: var(--text); font: 11px var(--mono); pointer-events: none; }
.tm-frame { fill: none; stroke: var(--bg); stroke-width: 3; pointer-events: none; }
.tm-folder { fill: var(--text); font: 600 12px var(--mono); paint-order: stroke; stroke: var(--surface); stroke-width: 3px; stroke-linejoin: round; pointer-events: none; }
.tm-legend { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 0; padding: 0; list-style: none; color: var(--text-2); font-size: 12px; }
.tm-legend li { display: flex; align-items: center; gap: 6px; }
.tm-swatch { display: inline-block; width: 12px; height: 12px; border-radius: 3px; background: var(--tm-fill); border: 1px solid var(--tm-line); }
.tm-swatch-stop { background: var(--surface); border: 2px solid var(--text); }
`;
