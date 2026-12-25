import { round2 } from '../round.js';
/**
 * 아이소메트릭 투영과 다각형 계산. 바닥 좌표(x, y)는 칸 단위이고 높이 z는 화면 픽셀이다.
 * 투영은 2:1 픽셀아트식이라 바닥 한 칸이 화면에서 가로 28px, 세로 14px 마름모가 된다.
 * x가 커지면 화면 오른쪽 아래로, y가 커지면 오른쪽 위로 간다. 그래서 x - y가 클수록 보는 사람에게 가깝다.
 */

export type Pt = readonly [number, number];
export type Pt3 = readonly [number, number, number];

/** 바닥 한 칸이 화면에서 차지하는 가로 반폭과 세로 반높이 */
export const ISO_HALF_W = 14;
export const ISO_HALF_H = 7;

export const r2 = round2;

/** 바닥 좌표와 높이를 화면 좌표로 바꾼다 */
export function project(x: number, y: number, z = 0): Pt {
  return [ISO_HALF_W * (x + y), ISO_HALF_H * (x - y) - z];
}

/** 화면 좌표(높이 0 기준)를 바닥 좌표로 되돌린다. 사용자가 화면 칸으로 적은 자리를 바닥에 놓을 때 쓴다 */
export function unproject(sx: number, sy: number): Pt {
  const s = sx / ISO_HALF_W;
  const t = sy / ISO_HALF_H;
  return [(s + t) / 2, (s - t) / 2];
}

/** 화면에서 위아래로 얼마나 앞에 있는지. 칠하는 순서를 정할 때 쓴다 */
export const depthOf = (x: number, y: number): number => x - y;

/** 바닥 다각형의 부호 있는 넓이. 양수면 반시계 방향이다 */
export function signedArea(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function ccw(pts: readonly Pt[]): Pt[] {
  return signedArea(pts) < 0 ? [...pts].reverse() : [...pts];
}

/** 꼭짓점마다 반지름만큼 깎아 Q 곡선으로 잇는다. 변이 짧으면 변 길이의 절반까지만 깎는다 */
export function roundPolyPath(pts: readonly Pt[], radius: number): string {
  const n = pts.length;
  if (n < 3 || radius <= 0)
    return `${pts.map((p, i) => `${i ? 'L' : 'M'}${r2(p[0])},${r2(p[1])}`).join(' ')} Z`;
  const toward = (a: Pt, b: Pt, d: number): Pt => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const t = Math.min(d, len / 2) / len;
    return [a[0] + dx * t, a[1] + dy * t];
  };
  let d = '';
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n]!;
    const cur = pts[i]!;
    const next = pts[(i + 1) % n]!;
    const a = toward(cur, prev, radius);
    const b = toward(cur, next, radius);
    d += `${i ? 'L' : 'M'}${r2(a[0])},${r2(a[1])} Q${r2(cur[0])},${r2(cur[1])} ${r2(b[0])},${r2(b[1])} `;
  }
  return `${d}Z`;
}

export const polyPath = (pts: readonly Pt[]): string => roundPolyPath(pts, 0);

/** 화면 점들의 볼록 껍질. 곡면 도형의 외곽선을 그릴 때 쓴다 */
export function convexHull(points: readonly Pt[]): Pt[] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o: Pt, a: Pt, b: Pt) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0)
      lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0)
      upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function boundsOf(points: readonly Pt[]): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function unionBox(boxes: readonly Box[]): Box {
  return boundsOf(boxes.flatMap((b) => [[b.x, b.y] as Pt, [b.x + b.w, b.y + b.h] as Pt]));
}

/** 두 상자가 겹친 넓이. 맞닿기만 하면 0이다 */
export function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** 점에서 상자까지 거리. 상자 안이면 0이다 */
export function boxDistance(b: Box, [x, y]: Pt): number {
  return Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h));
}

/** 둥근 사각 바닥. 모서리마다 호를 seg개 점으로 나눈다. 쿠션 상자와 둥근 받침이 쓴다 */
export function roundedRectBase(
  cx: number,
  cy: number,
  w: number,
  d: number,
  r: number,
  seg = 5,
): Pt[] {
  const rr = Math.min(r, w / 2, d / 2);
  const corners: [number, number, number][] = [
    [cx + w / 2 - rr, cy + d / 2 - rr, 0],
    [cx - w / 2 + rr, cy + d / 2 - rr, Math.PI / 2],
    [cx - w / 2 + rr, cy - d / 2 + rr, Math.PI],
    [cx + w / 2 - rr, cy - d / 2 + rr, (3 * Math.PI) / 2],
  ];
  const out: Pt[] = [];
  for (const [ox, oy, a0] of corners)
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2);
      out.push([ox + rr * Math.cos(a), oy + rr * Math.sin(a)]);
    }
  return out;
}

export function circleBase(cx: number, cy: number, r: number, seg = 28): Pt[] {
  return Array.from({ length: seg }, (_, i) => {
    const a = (i / seg) * Math.PI * 2;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as Pt;
  });
}

export function regularBase(cx: number, cy: number, r: number, sides: number, turn = 0): Pt[] {
  return Array.from({ length: sides }, (_, i) => {
    const a = turn + (i / sides) * Math.PI * 2;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as Pt;
  });
}

/** 꺾은선의 전체 길이와 비율 위치의 점. 흐르는 토큰의 정지 자리를 미리 잡을 때 쓴다 */
export function polylineLength(pts: readonly Pt[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++)
    len += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  return len;
}

export function pointAlong(pts: readonly Pt[], frac: number): Pt {
  const total = polylineLength(pts);
  let left = Math.max(0, Math.min(1, frac)) * total;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (left <= seg || i === pts.length - 1) {
      const t = seg ? Math.min(1, left / seg) : 0;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    left -= seg;
  }
  return pts[0] ?? [0, 0];
}
