import { sumGlyphWidths, type GlyphWidths } from '../text-width.js';
import type { GraphEdge, GraphNode, Source } from '../render.js';
import { project, unproject, type Box, type Pt } from './geometry.js';
import type { IsoGlyph } from './glyphs.js';
import { ISO_SHAPE_KINDS, SHAPE_SIZE, type IsoFlavor, type IsoShapeKind } from './shapes.js';

/** 단계 조건. true는 늘, 숫자 k는 k단계부터, [a, b]는 a단계부터 b단계까지 */
export type IsoWhen = boolean | number | readonly [number, number];

export type IsoTone = 1 | 2 | 3 | 4 | 5 | 6 | 'success' | 'warning' | 'danger' | 'info' | 'neutral';
export type IsoMark = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

/** 클래스 이름에 그대로 붙는 값들의 허용 목록. 손으로 쓴 데이터의 엉뚱한 값이 class 속성을 깨지 않게 렌더러가 이 목록 밖 값을 기본값으로 바꾼다 */
export const ISO_MARKS: readonly IsoMark[] = ['success', 'warning', 'danger', 'info', 'neutral'];
export const ISO_TONES: readonly (IsoTone | 'accent')[] = [
  1,
  2,
  3,
  4,
  5,
  6,
  ...ISO_MARKS,
  'accent',
];
export const ISO_FLAVORS: readonly IsoFlavor[] = ['dts', 'wks'];
export type IsoToken = 'envelope' | 'sealed' | 'key' | 'dot';

/** 화면 칸. col 하나는 가로 56px, row 하나는 세로 28px이고 반 칸도 받는다 */
export interface IsoCell {
  col: number;
  row: number;
}

export interface IsoTag {
  text: string;
  tone?: IsoMark;
  glyph?: IsoGlyph;
  when?: IsoWhen;
}

export interface IsoNodeState {
  /** 강조. 바닥판을 깔고 이름표를 띄운다 */
  on?: IsoWhen;
  warn?: IsoWhen;
  /** 뚫림. 면 색이 위험 색으로 바뀐다 */
  pwned?: IsoWhen;
  shield?: IsoWhen;
  lock?: IsoWhen;
}

/** 화면 낭독기가 노드 이름 뒤에 읽는 상태 낱말. 렌더러가 처음 이름을 만들고 런타임이 단계마다 같은 낱말로 다시 만든다 */
export const ISO_STATE_WORDS: Readonly<Record<keyof IsoNodeState, string>> = {
  on: '강조',
  warn: '경고',
  pwned: '뚫림',
  shield: '보호',
  lock: '잠김',
};

export interface IsoNode {
  id: string;
  shape?: IsoShapeKind;
  label?: string;
  /** 앞면에 붙는 짧은 글자 */
  face?: string;
  glyph?: IsoGlyph;
  tone?: IsoTone;
  at?: IsoCell;
  size?: { w?: number; d?: number; h?: number };
  state?: IsoNodeState;
  /** 이름표 아래 진행 막대. 0~1 */
  progress?: number;
  tags?: IsoTag[];
  when?: IsoWhen;
}

export interface IsoLink {
  from: string;
  to: string;
  label?: string;
  route?: 'straight' | 'elbow';
  dashed?: boolean;
  arrow?: 'end' | 'both' | 'none';
  /** 선을 따라 흐르는 토큰. 한 선에 최대 3개까지 그린다 */
  tokens?: IsoToken[];
  lock?: IsoWhen;
  tone?: IsoMark | 'accent';
  when?: IsoWhen;
}

export interface IsoMetric {
  label: string;
  value: string;
  /** 단계마다 바뀌는 값. 길이는 단계 수와 같다 */
  values?: string[];
  glyph?: IsoGlyph;
  tone?: IsoMark;
  /** 바뀐 칸 표시. 왼쪽 막대가 생긴다 */
  changed?: IsoWhen;
}

export interface IsoPanelLine {
  text: string;
  /** 이 줄을 강조하는 단계와 색 */
  mark?: { tone: 'success' | 'danger'; when?: IsoWhen };
}

export interface IsoPanel {
  title: string;
  lines: IsoPanelLine[];
  at: IsoCell;
  when?: IsoWhen;
}

export interface IsoLegendItem {
  label: string;
  token?: IsoToken;
  tone?: IsoTone | 'accent';
}

export interface IsoSceneData {
  flavor: IsoFlavor;
  title?: string;
  caption?: string;
  nodes: IsoNode[];
  links?: IsoLink[];
  metrics?: IsoMetric[];
  panel?: IsoPanel;
  legend?: IsoLegendItem[];
  steps?: string[];
  source?: Source;
}

export const COL_PX = 56;
export const ROW_PX = 28;

export const cellToFloor = (c: IsoCell): Pt => unproject(c.col * COL_PX, c.row * ROW_PX);

export interface PlacedNode {
  node: IsoNode;
  shape: IsoShapeKind;
  cx: number;
  cy: number;
  w: number;
  d: number;
  h: number;
}

export function sizeOf(n: IsoNode): { shape: IsoShapeKind; w: number; d: number; h: number } {
  const shape = n.shape && ISO_SHAPE_KINDS.includes(n.shape) ? n.shape : 'box';
  const base = SHAPE_SIZE[shape];
  return { shape, w: n.size?.w ?? base.w, d: n.size?.d ?? base.d, h: n.size?.h ?? base.h };
}

export const LAYER_COLS = 3;
export const LAYER_ROWS = 3.5;

/**
 * 좌표가 없는 노드는 연결을 따라 층을 나눠 놓는다. 들어오는 연결이 없는 노드가 맨 왼쪽 층이고
 * 층마다 LAYER_COLS칸씩 오른쪽으로, 층 안에서는 LAYER_ROWS줄씩 아래로 벌린다. 연결이 돌아도 노드 수만큼만 돌고 멈춘다.
 */
export function autoCells(
  nodes: readonly IsoNode[],
  links: readonly IsoLink[],
): Map<string, IsoCell> {
  const ids = nodes.map((n) => n.id);
  const known = new Set(ids);
  const rank = new Map(ids.map((id) => [id, 0]));
  const edges = links.filter((l) => known.has(l.from) && known.has(l.to) && l.from !== l.to);
  for (let pass = 0; pass < ids.length; pass++) {
    let moved = false;
    for (const e of edges) {
      const next = rank.get(e.from)! + 1;
      if (next > rank.get(e.to)! && next < ids.length) {
        rank.set(e.to, next);
        moved = true;
      }
    }
    if (!moved) break;
  }
  const layers = new Map<number, string[]>();
  for (const id of ids) {
    const r = rank.get(id)!;
    layers.set(r, [...(layers.get(r) ?? []), id]);
  }
  const out = new Map<string, IsoCell>();
  for (const [r, members] of layers)
    members.forEach((id, i) =>
      out.set(id, { col: r * LAYER_COLS, row: (i - (members.length - 1) / 2) * LAYER_ROWS }),
    );
  return out;
}

export function placeNodes(d: Pick<IsoSceneData, 'nodes' | 'links'>): PlacedNode[] {
  const auto = d.nodes.some((n) => !n.at)
    ? autoCells(d.nodes, d.links ?? [])
    : new Map<string, IsoCell>();
  return d.nodes.map((node) => {
    const cell = node.at ?? auto.get(node.id) ?? { col: 0, row: 0 };
    const [cx, cy] = cellToFloor(cell);
    return { node, ...sizeOf(node), cx, cy };
  });
}

/** 바닥에서 차지하는 사각형. 겹침 판정은 화면이 아니라 바닥에서 한다. 화면에서는 앞뒤 도형이 원래 겹쳐 보여서다 */
export const footprint = (p: PlacedNode): Box => ({
  x: p.cx - p.w / 2,
  y: p.cy - p.d / 2,
  w: p.w,
  h: p.d,
});

/** 단계 조건을 k단계에서 풀어 본다 */
export function activeAt(w: IsoWhen | undefined, k: number): boolean {
  if (w === undefined || w === true) return true;
  if (w === false) return false;
  if (typeof w === 'number') return k >= w;
  return k >= w[0] && k <= w[1];
}

/** 런타임이 읽는 꼴. `name@a-b`, b가 비면 끝까지 */
export function whenAttr(name: string, w: IsoWhen | undefined): string {
  if (w === undefined || w === true) return '';
  if (w === false) return `${name}@0-0`;
  // 손으로 쓴 JSON의 문자열이 data-iso 속성으로 새지 않게 숫자로 바꿔 적는다
  if (typeof w === 'number') return `${name}@${Number(w)}-`;
  return `${name}@${Number(w[0])}-${Number(w[1])}`;
}

const CJK = /[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/;
const GLYPHS: GlyphWidths = { isWide: (ch) => CJK.test(ch), wide: 1, narrow: 0.62 };

/** 캡션 글자(11.5px 고정폭) 기준 대략 너비. 이름표 크기와 겹침 판정에 쓴다 */
export function textWidth(s: string, px = 11.5): number {
  return sumGlyphWidths(s, GLYPHS) * px;
}

export const TAG_H = 20;

export function tagWidth(text: string, glyph?: boolean): number {
  return Math.ceil(textWidth(text) + 18 + (glyph ? 16 : 0));
}

/** 이름표 자리. 노드 앞 모서리 바로 아래 가운데다 */
export function labelBox(p: PlacedNode): Box {
  const front = project(p.cx + p.w / 2, p.cy - p.d / 2, 0);
  const mid = project(p.cx, p.cy, 0);
  const w = tagWidth(p.node.label ?? '', false);
  const h = TAG_H + (p.node.progress !== undefined ? 6 : 0);
  return { x: mid[0] - w / 2, y: front[1] + 8, w, h };
}

const TONES: readonly IsoTone[] = [1, 2, 3, 4, 5, 6];

/**
 * 기존 관계 그래프 데이터를 장면으로 옮긴다. 그룹은 계열 색, 사람 단계는 사람 도형, 정해지지 않은 연결은 점선,
 * 진행 중 연결은 흐르는 점, 강조 순서(focus)는 단계별 강조가 된다. 좌표는 평면 그림 비율을 그대로 화면 칸으로 옮긴다.
 */
export function isoFromNodeGraph(
  g: {
    nodes: GraphNode[];
    edges: GraphEdge[];
    groups: string[];
    steps?: string[];
    focus?: string[];
    source?: Source;
    title?: string;
  },
  flavor: IsoFlavor = 'dts',
): IsoSceneData {
  const xs = g.nodes.map((n) => n.x);
  const ys = g.nodes.map((n) => n.y);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  // 단계가 없으면 관계 그래프도 초점을 첫 노드 하나에만 둔다
  const staged = (g.steps?.length ?? 0) > 1;
  const nodes: IsoNode[] = g.nodes.map((n) => {
    const fi = g.focus?.indexOf(n.id) ?? -1;
    return {
      id: n.id,
      shape: n.human ? 'figure' : 'box',
      label: n.label,
      glyph: n.human ? undefined : 'gear',
      tone: TONES[n.group % TONES.length]!,
      at: {
        col: Math.round(((n.x - x0) / 48) * 2) / 2,
        row: Math.round(((n.y - y0) / 30) * 2) / 2,
      },
      ...(fi >= 0 && (staged || fi === 0)
        ? { state: { on: staged ? ([fi + 1, fi + 1] as const) : true } }
        : {}),
      ...(n.at ? { when: n.at } : {}),
    };
  });
  const links: IsoLink[] = g.edges.map((e) => ({
    from: e.from,
    to: e.to,
    ...(e.label ? { label: e.label } : {}),
    ...(e.pending ? { dashed: true } : {}),
    ...(e.active ? { tokens: ['dot'] as IsoToken[], tone: 'accent' as const } : {}),
    ...(e.at ? { when: e.at } : {}),
  }));
  return {
    flavor,
    ...(g.title ? { title: g.title } : {}),
    nodes,
    links,
    legend: g.groups.map((label, i) => ({ label, tone: TONES[i % TONES.length]! })),
    ...(g.steps ? { steps: g.steps } : {}),
    ...(g.source ? { source: g.source } : {}),
  };
}
