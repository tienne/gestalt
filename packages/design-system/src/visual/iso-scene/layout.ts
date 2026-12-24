import {
  boundsOf,
  boxDistance,
  overlapArea,
  pointAlong,
  polylineLength,
  project,
  type Box,
  type Pt,
} from './geometry.js';
import {
  activeAt,
  labelBox,
  placeNodes,
  TAG_H,
  tagWidth,
  type IsoLink,
  type IsoSceneData,
  type IsoWhen,
  type PlacedNode,
} from './scene.js';
import { drawShape, type ShapeOut } from './shapes.js';

/**
 * 장면 배치 계산. 렌더러와 lint가 같은 결과를 쓴다. 그래서 lint가 겹친다고 한 자리와 화면에서 겹쳐 보이는 자리가 같다.
 */

const RECT_GAP = 0.45;

/** 상태 배지와 자물쇠의 반지름 */
export const BADGE_R = 10;
/** 방패와 자물쇠가 함께 켜지면 자물쇠를 왼쪽으로 옮기는 거리 */
export const BADGE_PAIR_GAP = 22;
/** 글리프를 담은 패킷의 반지름 */
export const TOKEN_R = 9;
/** 점 패킷의 반지름 */
export const TOKEN_DOT_R = 4;
/** 패킷이 흐려지는 선 양 끝 구간의 비율 */
export const TOKEN_FADE = 0.12;
/** 한 선에 그리는 패킷 수 */
export const MAX_TOKENS = 3;
/** 연결 라벨과 배지, 패킷 사이에 두는 틈 */
const CLEARANCE = 2;
/** 패킷 경로를 살피는 간격(px) */
const TRACK_STEP = 4;

/** 노드 바닥 사각형 가장자리에서 선이 나가게 가운데→바깥 선분을 자른다 */
function exitPoint(p: PlacedNode, toward: Pt): Pt {
  const dx = toward[0] - p.cx;
  const dy = toward[1] - p.cy;
  const hw = p.w / 2 + RECT_GAP;
  const hd = p.d / 2 + RECT_GAP;
  const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hd / Math.abs(dy) : Infinity, 1);
  return [p.cx + dx * t, p.cy + dy * t];
}

function inside(p: PlacedNode, pt: Pt, gap = RECT_GAP): boolean {
  return Math.abs(pt[0] - p.cx) < p.w / 2 + gap && Math.abs(pt[1] - p.cy) < p.d / 2 + gap;
}

/** 꺾은선이 다른 노드 바닥을 몇 번 지나가는지. 선분마다 점을 찍어 본다 */
function crossings(path: readonly Pt[], others: readonly PlacedNode[]): number {
  let hits = 0;
  for (const o of others) {
    let hit = false;
    for (let i = 1; i < path.length && !hit; i++) {
      const a = path[i - 1]!;
      const b = path[i]!;
      for (let s = 0; s <= 16 && !hit; s++) {
        const t = s / 16;
        hit = inside(o, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], 0.1);
      }
    }
    if (hit) hits++;
  }
  return hits;
}

const dirKey = (from: Pt, to: Pt): string =>
  Math.abs(to[0] - from[0]) >= Math.abs(to[1] - from[1])
    ? `x${Math.sign(to[0] - from[0])}`
    : `y${Math.sign(to[1] - from[1])}`;

/**
 * 바닥 위 연결 경로. 꺾은선은 x축 먼저, y축 먼저 두 후보가 있고 다른 노드를 덜 지나가고
 * 같은 노드에서 이미 쓴 방향을 덜 겹치는 쪽을 고른다. 둘 다 막히면 곧은 선으로 간다.
 */
export function routeLink(
  a: PlacedNode,
  b: PlacedNode,
  route: 'straight' | 'elbow',
  others: readonly PlacedNode[] = [],
  used: Map<string, Set<string>> = new Map(),
): Pt[] {
  const straight: Pt[] = [exitPoint(a, [b.cx, b.cy]), exitPoint(b, [a.cx, a.cy])];
  const aligned = Math.abs(a.cx - b.cx) < 0.01 || Math.abs(a.cy - b.cy) < 0.01;
  if (route === 'straight' || aligned) return straight;
  const candidates: Pt[][] = [];
  for (const corner of [[b.cx, a.cy] as Pt, [a.cx, b.cy] as Pt])
    if (!inside(a, corner) && !inside(b, corner))
      candidates.push([exitPoint(a, corner), corner, exitPoint(b, corner)]);
  if (!candidates.length) return straight;
  const usedAt = (id: string) => used.get(id) ?? new Set<string>();
  const score = (path: Pt[]) =>
    crossings(path, others) * 10 +
    (usedAt(a.node.id).has(dirKey(path[0]!, path[1]!)) ? 3 : 0) +
    (usedAt(b.node.id).has(dirKey(path[path.length - 1]!, path[path.length - 2]!)) ? 3 : 0);
  return candidates.reduce((best, c) => (score(c) < score(best) ? c : best));
}

export interface LaidLink {
  link: IsoLink;
  index: number;
  floor: Pt[];
  /** 화면 좌표 꺾은선 */
  pts: Pt[];
  label?: Box;
  lockAt: Pt;
}

export interface LaidLabel {
  owner: string;
  kind: 'name' | 'tag' | 'link';
  /** 이름표와 태그는 nodes 안 순서, 연결 라벨은 links 안 순서. id가 겹쳐도 lint가 맞는 자리를 가리키게 따로 둔다 */
  index: number;
  box: Box;
  when: IsoWhen[];
}

export interface LaidBadge {
  owner: string;
  kind: 'state' | 'lock';
  at: Pt;
  when: IsoWhen[];
}

/** 패킷 하나가 지나가는 자리. 흐려지는 양 끝은 뺀다 */
export interface LaidTrack {
  /** links 안 순서 */
  index: number;
  r: number;
  points: Pt[];
  when: IsoWhen[];
}

export interface SceneLayout {
  placed: PlacedNode[];
  shapes: Map<string, ShapeOut>;
  links: LaidLink[];
  /** 노드 id별 추가 태그 자리. tags 순서와 같다 */
  tagBoxes: Map<string, Box[]>;
  labels: LaidLabel[];
  /** 노드 id별 상태 배지 가운데. 방패와 함께 켜진 자물쇠만 여기서 BADGE_PAIR_GAP만큼 왼쪽에 놓인다 */
  badgeAt: Map<string, Pt>;
  badges: LaidBadge[];
  tracks: LaidTrack[];
}

const defined = (ws: (IsoWhen | undefined)[]): IsoWhen[] =>
  ws.filter((w): w is IsoWhen => w !== undefined);

/** 두 조건 묶음이 같은 단계에 함께 켜지는 때가 있는지. lint도 같은 판정을 쓴다 */
export function together(a: readonly IsoWhen[], b: readonly IsoWhen[], steps: number): boolean {
  const ks = steps > 1 ? Array.from({ length: steps }, (_, i) => i + 1) : [Number.MAX_SAFE_INTEGER];
  return ks.some((k) => [...a, ...b].every((w) => activeAt(w, k)));
}

/** 라벨이 배지를 가리는지. 배지는 멈춰 있어서 조금만 덮어도 가린 것으로 본다 */
export const coversBadge = (box: Box, b: LaidBadge): boolean => boxDistance(box, b.at) < BADGE_R;

/**
 * 라벨이 지나가는 패킷을 가리는지. 패킷은 움직이므로 가장자리만 스치는 자리는 넘기고
 * 패킷 가운데가 라벨 밑으로 들어가 절반 넘게 가려지는 자리만 본다.
 */
export const coversTrack = (box: Box, t: LaidTrack): boolean =>
  t.points.some((p) => boxDistance(box, p) === 0);

function trackPoints(pts: readonly Pt[]): Pt[] {
  const n = Math.max(1, Math.ceil((polylineLength(pts) * (1 - TOKEN_FADE * 2)) / TRACK_STEP));
  return Array.from({ length: n + 1 }, (_, i) =>
    pointAlong(pts, TOKEN_FADE + (i / n) * (1 - TOKEN_FADE * 2)),
  );
}

/** 선의 f 지점 양옆에서 패킷이 지나갈 틈을 두고 비켜선 라벨 자리 둘. 위쪽을 먼저 준다 */
function besideLine(pts: readonly Pt[], f: number, w: number, r: number): Box[] {
  const m = pointAlong(pts, f);
  const a = pointAlong(pts, f - 0.02);
  const b = pointAlong(pts, f + 0.02);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const nx = (b[1] - a[1]) / len;
  const ny = -(b[0] - a[0]) / len;
  const off = (Math.abs(nx) * w) / 2 + (Math.abs(ny) * TAG_H) / 2 + r + CLEARANCE;
  const up = ny > 0 ? -1 : 1;
  return [up, -up].map((s) => ({
    x: m[0] + nx * off * s - w / 2,
    y: m[1] + ny * off * s - TAG_H / 2,
    w,
    h: TAG_H,
  }));
}

interface Piece {
  box: Box;
  when: IsoWhen[];
}

/**
 * 후보 자리 중 덜 가리는 곳을 고른다. 함께 보이는 다른 라벨이나 배지, 패킷 경로와 겹치면 크게, 도형을 덮으면 작게 친다.
 * 후보 하나는 조각 여러 개일 수 있다. 태그 묶음은 태그마다 보이는 단계가 달라서 조각별로 점수를 매겨 더한다.
 * 점수가 같으면 앞 후보를 쓰니 후보는 선호 순서대로 넘긴다. 고른 후보의 순서를 돌려준다.
 */
function pickBox(
  cands: readonly (readonly Piece[])[],
  { labels, badges, tracks }: Pick<SceneLayout, 'labels' | 'badges' | 'tracks'>,
  solids: readonly Box[],
  steps: number,
): number {
  const near = (box: Box, at: Pt, r: number) => Math.max(0, r - boxDistance(box, at));
  const score = (pieces: readonly Piece[]) =>
    pieces.reduce(
      (sum, { box, when }) =>
        sum +
        labels.reduce(
          (s, l) => s + (together(when, l.when, steps) ? overlapArea(box, l.box) * 10 : 0),
          0,
        ) +
        badges.reduce(
          (s, b) =>
            s + (together(when, b.when, steps) ? near(box, b.at, BADGE_R) * BADGE_R * 2 * 10 : 0),
          0,
        ) +
        tracks.reduce(
          (s, t) =>
            s +
            (together(when, t.when, steps)
              ? t.points.reduce((q, p) => q + near(box, p, t.r) * TRACK_STEP * 10, 0)
              : 0),
          0,
        ) +
        solids.reduce((s, o) => s + overlapArea(box, o), 0),
      0,
    );
  let best = 0;
  let bestScore = score(cands[0]!);
  cands.forEach((c, i) => {
    if (i === 0) return;
    const sc = score(c);
    if (sc < bestScore - 0.5) {
      best = i;
      bestScore = sc;
    }
  });
  return best;
}

export function layoutScene(d: IsoSceneData): SceneLayout {
  const placed = placeNodes(d);
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const shapes = new Map(placed.map((p) => [p.node.id, drawShape(p.shape, p, d.flavor)]));
  const steps = d.steps?.length ?? 0;
  const labels: LaidLabel[] = [];
  const used = new Map<string, Set<string>>();
  const mark = (id: string, key: string) => used.set(id, (used.get(id) ?? new Set()).add(key));
  const defaultRoute = d.flavor === 'dts' ? 'elbow' : 'straight';
  const solidById = new Map(
    placed
      .filter((p) => p.shape !== 'ghost')
      .map((p) => [p.node.id, boundsOf(shapes.get(p.node.id)!.outline)] as const),
  );
  const solids = [...solidById.values()];
  const badges: LaidBadge[] = [];
  const badgeAt = new Map<string, Pt>();
  const tracks: LaidTrack[] = [];
  const seen = { labels, badges, tracks };

  for (const { node: n } of placed) {
    const bb = boundsOf(shapes.get(n.id)!.outline);
    const at: Pt = [bb.x + bb.w - 2, bb.y + 4];
    badgeAt.set(n.id, at);
    const st = n.state ?? {};
    for (const w of [st.shield, st.lock, st.pwned, st.warn])
      if (w !== undefined)
        badges.push({ owner: n.id, kind: 'state', at, when: defined([n.when, w]) });
    if (st.shield !== undefined && st.lock !== undefined)
      badges.push({
        owner: n.id,
        kind: 'state',
        at: [at[0] - BADGE_PAIR_GAP, at[1]],
        when: defined([n.when, st.shield, st.lock]),
      });
  }

  // 이름표는 자리가 고정이라 먼저 놓고 링크 라벨과 태그가 그걸 피한다
  placed.forEach((p, index) => {
    if (p.node.label)
      labels.push({
        owner: p.node.id,
        kind: 'name',
        index,
        box: labelBox(p),
        when: defined([p.node.when]),
      });
  });

  const links: LaidLink[] = [];
  (d.links ?? []).forEach((link, index) => {
    const a = byId.get(link.from);
    const b = byId.get(link.to);
    if (!a || !b) return;
    const others = placed.filter((p) => p !== a && p !== b && p.shape !== 'ghost');
    const floor = routeLink(a, b, link.route ?? defaultRoute, others, used);
    mark(a.node.id, dirKey(floor[0]!, floor[1]!));
    mark(b.node.id, dirKey(floor[floor.length - 1]!, floor[floor.length - 2]!));
    const pts = floor.map(([x, y]) => project(x, y, 0));
    // 토큰과 라벨은 가운데 근처에 놓이니 자물쇠는 앞쪽 1/5 자리로 비킨다
    const lockAt = pointAlong(pts, link.label || link.tokens?.length ? 0.2 : 0.5);
    links.push({ link, index, floor, pts, lockAt });
    const when = defined([link.when]);
    if (link.lock !== undefined)
      badges.push({
        owner: `links[${index}]`,
        kind: 'lock',
        at: lockAt,
        when: defined([link.when, link.lock]),
      });
    const tokens = (link.tokens ?? []).slice(0, MAX_TOKENS);
    if (tokens.length)
      tracks.push({
        index,
        r: tokens.some((t) => t !== 'dot') ? TOKEN_R : TOKEN_DOT_R,
        points: trackPoints(pts),
        when,
      });
  });

  // 라벨은 나중에 적은 연결의 패킷도 피해야 해서 선을 모두 그은 뒤에 놓는다
  for (const laid of links) {
    const { link, index, pts } = laid;
    if (!link.label) continue;
    const w = tagWidth(link.label);
    const when = defined([link.when]);
    const spots = [0.5, 0.4, 0.6, 0.3, 0.7];
    const onLine = spots.flatMap((f) => {
      const m = pointAlong(pts, f);
      return [
        { x: m[0] - w / 2, y: m[1] - TAG_H - 6, w, h: TAG_H },
        { x: m[0] - w / 2, y: m[1] + 6, w, h: TAG_H },
      ];
    });
    const own = tracks.find((t) => t.index === index);
    const beside = spots.flatMap((f) => besideLine(pts, f, w, own?.r ?? 0));
    // 패킷이 없는 선은 라벨이 선에 붙어 있는 쪽이 어느 선의 이름인지 읽기 쉽다
    const cands = own ? [...beside, ...onLine] : [...onLine, ...beside];
    const best = pickBox(
      cands.map((box) => [{ box, when }]),
      seen,
      solids,
      steps,
    );
    laid.label = cands[best]!;
    labels.push({ owner: `links[${index}]`, kind: 'link', index, box: laid.label, when });
  }

  const tagBoxes = new Map<string, Box[]>();
  placed.forEach((p, index) => {
    const n = p.node;
    const bb = boundsOf(shapes.get(n.id)!.outline);
    const boxes: Box[] = [];
    const tags = n.tags ?? [];
    const widths = tags.map((t) => tagWidth(t.text, !!t.glyph));
    const stackH = tags.length * (TAG_H + 5) - 5;
    const maxW = Math.max(0, ...widths);
    // 배지는 도형 오른쪽 위로 삐져나와서 배지가 있는 노드는 오른쪽 태그를 그만큼 더 띄운다
    const hasBadge = badges.some((b) => b.kind === 'state' && b.owner === n.id);
    // 태그 묶음 전체를 오른쪽, 왼쪽, 위, 옆 가운데 높이 중 한 자리에 둔다. 묶음을 쪼개면 어느 노드 태그인지 헷갈린다
    const anchors: Pt[] = [
      [bb.x + bb.w + (hasBadge ? BADGE_R : 6), bb.y + 2],
      [bb.x - 6 - maxW, bb.y + 2],
      [bb.x + bb.w / 2 - maxW / 2, bb.y - 8 - stackH],
      [bb.x + bb.w + 6, bb.y + (bb.h - stackH) / 2],
      [bb.x - 6 - maxW, bb.y + (bb.h - stackH) / 2],
    ];
    const stack = ([x, y]: Pt) =>
      widths.map((w, j) => ({ x, y: y + j * (TAG_H + 5), w, h: TAG_H }));
    const own = solids.filter((s) => s !== solidById.get(n.id));
    // lint가 태그마다 [노드 when, 태그 when]으로 겹침을 보니 자리를 고를 때도 같은 묶음으로 본다
    const tagWhens = tags.map((t) => defined([n.when, t.when]));
    if (tags.length) {
      const stacks = anchors.map(stack);
      const chosen = pickBox(
        stacks.map((bs) => bs.map((box, j) => ({ box, when: tagWhens[j]! }))),
        seen,
        own,
        steps,
      );
      boxes.push(...stacks[chosen]!);
    }
    tags.forEach((_, j) =>
      labels.push({ owner: n.id, kind: 'tag', index, box: boxes[j]!, when: tagWhens[j]! }),
    );
    tagBoxes.set(n.id, boxes);
  });
  return { placed, shapes, links, tagBoxes, labels, badgeAt, badges, tracks };
}
