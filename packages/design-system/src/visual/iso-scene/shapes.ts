import {
  ccw,
  circleBase,
  convexHull,
  polyPath,
  project,
  r2,
  regularBase,
  roundPolyPath,
  roundedRectBase,
  type Pt,
} from './geometry.js';

/**
 * 도형은 전부 extrude 하나로 그린다. 바닥 다각형을 높이만큼 세우고 보이는 옆면과 윗면만 칠한다.
 * 프리셋(상자, 원기둥, 사람, 기지국 …)은 extrude를 몇 번 부르고 장식 선을 얹을 뿐이다.
 * 색은 클래스로만 정한다. `iso-top`은 윗면, `iso-side`는 밝은 옆면, `iso-shade`는 그 위에 겹치는 어두운 옆면이고
 * 면 방향에 따라 `iso-shade`의 불투명도만 바뀐다. 그래서 어떤 테마에서도 왼쪽 앞면이 밝고 오른쪽 앞면이 어둡다.
 */

export type IsoFlavor = 'dts' | 'wks';

export type IsoShapeKind =
  | 'box'
  | 'slab'
  | 'cylinder'
  | 'hex'
  | 'figure'
  | 'tower'
  | 'rack'
  | 'building'
  | 'ghost';

export const ISO_SHAPE_KINDS: readonly IsoShapeKind[] = [
  'box',
  'slab',
  'cylinder',
  'hex',
  'figure',
  'tower',
  'rack',
  'building',
  'ghost',
];

/** 바닥 가로(w), 세로(d)는 칸, 높이(h)는 화면 픽셀 */
export const SHAPE_SIZE: Record<IsoShapeKind, { w: number; d: number; h: number }> = {
  box: { w: 3, d: 3, h: 30 },
  slab: { w: 3.2, d: 2.6, h: 8 },
  cylinder: { w: 2.8, d: 2.8, h: 34 },
  hex: { w: 3, d: 3, h: 22 },
  figure: { w: 2.6, d: 2.6, h: 52 },
  tower: { w: 2.4, d: 2.4, h: 74 },
  rack: { w: 2.2, d: 2.2, h: 58 },
  building: { w: 3.4, d: 3, h: 48 },
  ghost: { w: 3, d: 3, h: 0 },
};

export interface ShapeGeo {
  cx: number;
  cy: number;
  w: number;
  d: number;
  h: number;
}

/** 면에 글자나 무늬를 붙이는 기준. origin은 면 왼쪽 위 모서리의 화면 좌표, width는 화면 가로 길이 */
export interface FaceFrame {
  origin: Pt;
  width: number;
  height: number;
  /** SVG transform. 이 안에서 (u, v)는 면을 따라 u, 아래로 v다 */
  matrix: string;
}

export interface ShapeOut {
  svg: string;
  /** 화면 외곽 점. 장면 크기와 겹침 판정에 쓴다 */
  outline: Pt[];
  /** 윗면 가운데 화면 좌표. 아이콘과 이름표를 여기 기준으로 놓는다 */
  top: Pt;
  topZ: number;
  left: FaceFrame;
  right: FaceFrame;
}

interface ExtrudeOpts {
  z0?: number;
  h: number;
  /** 곡면이면 면마다 선을 긋지 않고 외곽선만 긋는다 */
  smooth?: boolean;
  flavor: IsoFlavor;
  /** 면 모서리를 둥글리는 화면 반지름. 각진 도형의 wks 선에만 쓴다 */
  radius?: number;
  cls?: string;
}

interface Extruded {
  svg: string;
  outline: Pt[];
  topPts: Pt[];
}

/** 바깥 법선 방향으로 정한 그늘 세기. 왼쪽 앞(-y)은 0, 오른쪽 앞(+x)은 1 */
function shadeOf(nx: number, ny: number): number {
  const len = Math.hypot(nx, ny) || 1;
  return Math.max(0, Math.min(1, (nx / len + ny / len + 1) / 2));
}

export function extrude(base: readonly Pt[], o: ExtrudeOpts): Extruded {
  const z0 = o.z0 ?? 0;
  const b = ccw(base);
  const bottom = b.map(([x, y]) => project(x, y, z0));
  const topPts = b.map(([x, y]) => project(x, y, z0 + o.h));
  const outline = [...bottom, ...topPts];
  const hull = convexHull(outline);
  const faceEdges = !o.smooth && o.flavor === 'wks';
  const rTop = faceEdges ? (o.radius ?? 5) : 0;
  const rSide = faceEdges ? Math.min(o.radius ?? 5, 4) : 0;
  let sides = '';
  if (o.h > 0) {
    // 곡면은 면 사이 틈이 비쳐 보이지 않게 밝은 옆면 색으로 실루엣을 먼저 깔아 둔다
    if (o.smooth) sides += `<path class="iso-side" d="${polyPath(hull)}"/>`;
    for (let i = 0; i < b.length; i++) {
      const p = b[i]!;
      const q = b[(i + 1) % b.length]!;
      const dx = q[0] - p[0];
      const dy = q[1] - p[1];
      if (dx + dy <= 1e-9) continue;
      const quad = [
        bottom[i]!,
        bottom[(i + 1) % b.length]!,
        topPts[(i + 1) % b.length]!,
        topPts[i]!,
      ];
      const d = rSide ? roundPolyPath(quad, rSide) : polyPath(quad);
      const t = r2(shadeOf(dy, -dx) * 0.92);
      if (!o.smooth) sides += `<path class="iso-side" d="${d}"/>`;
      if (t > 0.02) sides += `<path class="iso-shade" d="${d}" opacity="${t}"/>`;
      if (faceEdges) sides += `<path class="iso-edge" d="${d}"/>`;
    }
  }
  const topD = rTop ? roundPolyPath(topPts, rTop) : polyPath(topPts);
  const edges = faceEdges
    ? `<path class="iso-top iso-edge" d="${topD}"/>`
    : `<path class="iso-top" d="${topD}"/>${o.h > 0 ? `<path class="iso-edge iso-hull" d="${polyPath(hull)}"/>` : ''}<path class="iso-edge" d="${topD}"/>`;
  return {
    svg: `<g${o.cls ? ` class="${o.cls}"` : ''}>${sides}${edges}</g>`,
    outline,
    topPts,
  };
}

function faces(g: ShapeGeo, z0: number, h: number): { left: FaceFrame; right: FaceFrame } {
  const x0 = g.cx - g.w / 2;
  const x1 = g.cx + g.w / 2;
  const y0 = g.cy - g.d / 2;
  const lo = project(x0, y0, z0 + h);
  const ro = project(x1, y0, z0 + h);
  return {
    left: {
      origin: lo,
      width: r2(14 * g.w),
      height: h,
      matrix: `matrix(1 0.5 0 1 ${r2(lo[0])} ${r2(lo[1])})`,
    },
    right: {
      origin: ro,
      width: r2(14 * g.d),
      height: h,
      matrix: `matrix(1 -0.5 0 1 ${r2(ro[0])} ${r2(ro[1])})`,
    },
  };
}

const rectBase = (g: ShapeGeo, inset = 0): Pt[] => {
  const hw = g.w / 2 - inset;
  const hd = g.d / 2 - inset;
  return [
    [g.cx - hw, g.cy - hd],
    [g.cx + hw, g.cy - hd],
    [g.cx + hw, g.cy + hd],
    [g.cx - hw, g.cy + hd],
  ];
};

/** dts는 쿠션처럼 둥근 모서리, wks는 각진 바닥에 둥근 선 */
function boxBase(g: ShapeGeo, flavor: IsoFlavor, inset = 0): { base: Pt[]; smooth: boolean } {
  if (flavor === 'dts') {
    const w = g.w - inset * 2;
    const d = g.d - inset * 2;
    return { base: roundedRectBase(g.cx, g.cy, w, d, Math.min(w, d) * 0.24), smooth: true };
  }
  return { base: rectBase(g, inset), smooth: false };
}

function out(
  parts: Extruded[],
  extra: string,
  g: ShapeGeo,
  topZ: number,
  faceZ0 = 0,
  faceH = topZ,
): ShapeOut {
  const outline = parts.flatMap((p) => p.outline);
  return {
    svg: parts.map((p) => p.svg).join('') + extra,
    outline,
    top: project(g.cx, g.cy, topZ),
    topZ,
    ...faces(g, faceZ0, faceH),
  };
}

function box(g: ShapeGeo, flavor: IsoFlavor): ShapeOut {
  const { base, smooth } = boxBase(g, flavor);
  return out([extrude(base, { h: g.h, smooth, flavor })], '', g, g.h);
}

function cylinder(g: ShapeGeo, flavor: IsoFlavor): ShapeOut {
  const r = Math.min(g.w, g.d) / 2;
  const body = extrude(circleBase(g.cx, g.cy, r), { h: g.h, smooth: true, flavor });
  // 원기둥 윗면 바로 아래 띠. 데이터베이스 원통처럼 읽히게 한다
  const band = circleBase(g.cx, g.cy, r)
    .filter(([x, y]) => x - g.cx - (y - g.cy) > -0.2)
    .map(([x, y]) => project(x, y, g.h * 0.62));
  const bandPath =
    band.length > 1
      ? `<path class="iso-edge iso-thin" fill="none" d="${band.map((p, i) => `${i ? 'L' : 'M'}${r2(p[0])},${r2(p[1])}`).join(' ')}"/>`
      : '';
  return out([body], bandPath, g, g.h);
}

function hex(g: ShapeGeo, flavor: IsoFlavor): ShapeOut {
  const r = Math.min(g.w, g.d) / 2;
  return out(
    [extrude(regularBase(g.cx, g.cy, r, 6, Math.PI / 12), { h: g.h, flavor, radius: 4 })],
    '',
    g,
    g.h,
  );
}

function figure(g: ShapeGeo, flavor: IsoFlavor): ShapeOut {
  const plinthH = 6;
  const plinth = extrude(boxBase(g, flavor).base, {
    h: plinthH,
    smooth: flavor === 'dts',
    flavor,
    cls: 'iso-plinth',
  });
  const bodyR = Math.min(g.w, g.d) * 0.27;
  const bodyH = g.h - plinthH - 16;
  const body = extrude(circleBase(g.cx, g.cy, bodyR, 20), {
    z0: plinthH,
    h: bodyH,
    smooth: true,
    flavor,
  });
  const head = project(g.cx, g.cy, plinthH + bodyH + 8);
  const headSvg = `<circle class="iso-top iso-head" cx="${r2(head[0])}" cy="${r2(head[1])}" r="7.5"/><circle class="iso-edge" cx="${r2(head[0])}" cy="${r2(head[1])}" r="7.5"/>`;
  const res = out([plinth, body], headSvg, g, g.h, 0, plinthH);
  res.outline.push([head[0] - 7.5, head[1] - 7.5], [head[0] + 7.5, head[1] + 7.5]);
  return res;
}

function tower(g: ShapeGeo, flavor: IsoFlavor): ShapeOut {
  const plinthH = 5;
  const plinth = extrude(boxBase(g, flavor).base, {
    h: plinthH,
    smooth: flavor === 'dts',
    flavor,
    cls: 'iso-plinth',
  });
  const k = Math.min(g.w, g.d) * 0.3;
  const legs: Pt[] = [
    [g.cx - k, g.cy - k],
    [g.cx + k, g.cy - k],
    [g.cx + k, g.cy + k],
    [g.cx - k, g.cy + k],
  ];
  const apexZ = g.h - 6;
  const legAt = (p: Pt, f: number): Pt =>
    project(
      p[0] + (g.cx - p[0]) * f * 0.82,
      p[1] + (g.cy - p[1]) * f * 0.82,
      plinthH + (apexZ - plinthH) * f,
    );
  const line = (a: Pt, c: Pt) => `M${r2(a[0])},${r2(a[1])} L${r2(c[0])},${r2(c[1])}`;
  const d: string[] = [];
  for (const p of legs) d.push(line(legAt(p, 0), legAt(p, 1)));
  for (const f of [0.18, 0.45, 0.72])
    for (let i = 0; i < 4; i++) {
      const a = legAt(legs[i]!, f);
      const c = legAt(legs[(i + 1) % 4]!, f);
      const c2 = legAt(legs[(i + 1) % 4]!, f + 0.27);
      d.push(line(a, c), line(a, c2));
    }
  const apex = project(g.cx, g.cy, g.h);
  // 전파 호. 상태 클래스가 색과 움직임을 정한다
  const waves = [10, 17, 24]
    .map(
      (r, i) =>
        `<path class="iso-wave" style="--i:${i}" d="M${r2(apex[0] - r)},${r2(apex[1] - r * 0.3)} A${r} ${r} 0 0 1 ${r2(apex[0] - r * 0.3)},${r2(apex[1] - r)} M${r2(apex[0] + r * 0.3)},${r2(apex[1] - r)} A${r} ${r} 0 0 1 ${r2(apex[0] + r)},${r2(apex[1] - r * 0.3)}"/>`,
    )
    .join('');
  const extra = `<path class="iso-lattice" d="${d.join(' ')}"/><circle class="iso-top iso-edge" cx="${r2(apex[0])}" cy="${r2(apex[1])}" r="3.5"/><g class="iso-waves">${waves}</g>`;
  const res = out([plinth], extra, g, g.h, 0, plinthH);
  res.outline.push([apex[0] - 24, apex[1] - 24], [apex[0] + 24, apex[1]]);
  return res;
}

function rack(g: ShapeGeo, flavor: IsoFlavor): ShapeOut {
  const res = box(g, flavor);
  const f = res.left;
  const n = Math.max(2, Math.floor(g.h / 13));
  const step = g.h / n;
  let slots = '';
  for (let i = 0; i < n; i++) {
    const v = r2(step * i + step * 0.3);
    slots += `<rect class="iso-slot" x="4" y="${v}" width="${r2(f.width - 8)}" height="${r2(step * 0.42)}" rx="1.5"/><circle class="iso-led" cx="${r2(f.width - 8)}" cy="${r2(v + step * 0.21)}" r="1.3"/>`;
  }
  res.svg += `<g transform="${f.matrix}">${slots}</g>`;
  return res;
}

function building(g: ShapeGeo, flavor: IsoFlavor): ShapeOut {
  const { base, smooth } = boxBase(g, flavor, 0.15);
  const inner: ShapeGeo = { ...g, w: g.w - 0.3, d: g.d - 0.3 };
  const body = extrude(base, { h: g.h, smooth, flavor });
  const roof = extrude(boxBase(g, flavor).base, { z0: g.h, h: 5, smooth, flavor, cls: 'iso-roof' });
  const fr = faces(inner, 0, g.h);
  const windows = (f: FaceFrame): string => {
    const cols = Math.max(2, Math.floor(f.width / 12));
    const rows = Math.max(2, Math.floor(f.height / 14));
    const cw = f.width / cols;
    const rh = f.height / rows;
    let s = '';
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        s += `<rect class="iso-win" x="${r2(c * cw + cw * 0.25)}" y="${r2(r * rh + rh * 0.25)}" width="${r2(cw * 0.5)}" height="${r2(rh * 0.5)}" rx="1"/>`;
    return `<g transform="${f.matrix}">${s}</g>`;
  };
  return out([body, roof], windows(fr.left) + windows(fr.right), g, g.h + 5, 0, g.h);
}

function ghost(g: ShapeGeo, flavor: IsoFlavor): ShapeOut {
  const pts = boxBase(g, flavor).base.map(([x, y]) => project(x, y, 0));
  const d = flavor === 'dts' ? polyPath(pts) : roundPolyPath(pts, 6);
  return {
    svg: `<path class="iso-ghost" d="${d}"/>`,
    outline: pts,
    top: project(g.cx, g.cy, 0),
    topZ: 0,
    ...faces(g, 0, 0),
  };
}

function slab(g: ShapeGeo, flavor: IsoFlavor): ShapeOut {
  return box(g, flavor);
}

const PRESETS: Record<IsoShapeKind, (g: ShapeGeo, f: IsoFlavor) => ShapeOut> = {
  box,
  slab,
  cylinder,
  hex,
  figure,
  tower,
  rack,
  building,
  ghost,
};

export function drawShape(kind: IsoShapeKind, g: ShapeGeo, flavor: IsoFlavor): ShapeOut {
  return PRESETS[kind](g, flavor);
}
