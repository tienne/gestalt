import {
  ARROW,
  BOX_H,
  MARGIN,
  PAD_X,
  arrowHead,
  arrowLine,
  escapeXml,
  fitLabel,
  measure,
  nodeSvg,
  plainText,
  plainWidth,
  secAttrs,
  textWidth,
  wrapSvg,
  type DiagramNode,
  type Measured,
  type SvgOptions,
} from './svg.js';
import type { GridActor } from './diagram-schema.js';

/**
 * svg.ts 뒤에 더한 도식 종류(스윔레인, 간트, 피시본, 트리맵, 생키, 격자표)를 그린다.
 * 상자 크기와 등장 순서, 출처 링크는 svg.ts의 규칙을 그대로 쓴다. 색은 클래스로만 칠한다
 */

const f = (n: number) => Math.round(n * 10) / 10;

/** 부동소수 합의 잡음을 걷는다. 0.1+0.2가 0.30000000000000004로 글자에 나가지 않게 합을 내는 자리에만 씌운다 */
export const cleanSum = (v: number): number => Number(v.toPrecision(15));

/** 라벨 폭 상한을 종류마다 달리 쓴다. 상자가 여러 열로 늘어서는 그림은 svg.ts의 기본 폭이면 옆으로 너무 길어져서다 */
const measureAt = (node: DiagramNode, maxPx: number): Measured => {
  const fit = fitLabel(node.label, maxPx);
  return { node, text: fit.text, w: Math.ceil(textWidth(fit.text)) + PAD_X * 2 };
};

export interface SwimlaneStep extends DiagramNode {
  lane: number;
}

export const LANE_NOTE = '담당';
const LANE_LABEL_MAX = 100;
const LANE_STEP_MAX = 120;
const LANE_PAD = 8;

/**
 * 단계마다 열 번호를 준다. 줄만 바뀌고 방향이 같으면 같은 열에 세로로 쌓고
 * 같은 줄에 머물거나 방향이 꺾이면 다음 열로 넘긴다. 세로 화살표가 같은 열의 다른 상자를 지나지 않게 하려는 것이다
 */
export function swimlaneColumns(steps: { lane: number }[]): number[] {
  const cols: number[] = [];
  let col = 0;
  let dir = 0;
  steps.forEach((s, i) => {
    const d = i === 0 ? 0 : Math.sign(s.lane - steps[i - 1]!.lane);
    if (i > 0 && (d === 0 || (dir !== 0 && d !== dir))) {
      col += 1;
      dir = 0;
    } else if (d !== 0) {
      dir = d;
    }
    cols.push(col);
  });
  return cols;
}

/**
 * 스윔레인. 줄마다 맡은 사람이나 시스템을 두고 단계는 순서대로 왼쪽에서 오른쪽으로 놓는다.
 * 같은 열 안에서는 세로 화살표로, 열이 바뀌면 곧거나 꺾인 화살표로 다음 단계에 잇는다
 */
export function swimlaneSvg(
  lanes: string[],
  steps: SwimlaneStep[],
  opts: SvgOptions = {},
  ariaLabel = '스윔레인',
): string {
  const ms = steps.map((s) => measureAt(s, LANE_STEP_MAX));
  const w = Math.max(...ms.map((m) => m.w));
  const labelW = Math.max(...lanes.map((l) => plainWidth(l, LANE_LABEL_MAX))) + LANE_PAD * 2;
  const laneH = BOX_H + LANE_PAD * 2;
  const cols = swimlaneColumns(steps);
  const x0 = MARGIN + labelW + LANE_PAD;
  const xOf = (i: number) => x0 + cols[i]! * (w + ARROW);
  const cyOf = (lane: number) => MARGIN + lane * laneH + laneH / 2;
  const right = xOf(steps.length - 1) + w + LANE_PAD;
  const parts: string[] = [];
  lanes.forEach((lane, l) => {
    const y = MARGIN + l * laneH;
    if (l % 2 === 1) {
      parts.push(
        `<rect class="dg-lane-alt" x="${MARGIN}" y="${y}" width="${right - MARGIN}" height="${laneH}" aria-hidden="true"/>`,
      );
    }
    if (l > 0) {
      parts.push(`<path class="dg-lane-line" d="M${MARGIN} ${y}H${right}" aria-hidden="true"/>`);
    }
    parts.push(
      plainText(lane, MARGIN + LANE_PAD, y + laneH / 2, 'dg-lane-label', 'start', LANE_LABEL_MAX),
    );
  });
  parts.push(
    `<path class="dg-lane-line" d="M${MARGIN + labelW} ${MARGIN}V${MARGIN + lanes.length * laneH}" aria-hidden="true"/>`,
  );
  steps.forEach((s, i) => {
    const x = xOf(i);
    const cy = cyOf(s.lane);
    parts.push(nodeSvg(ms[i]!, x, cy, w, opts, '', `${lanes[s.lane] ?? ''} ${LANE_NOTE}`));
    const next = steps[i + 1];
    if (!next) return;
    const ny = cyOf(next.lane);
    if (cols[i + 1] === cols[i]) {
      const cx = x + w / 2;
      const dir = Math.sign(ny - cy);
      parts.push(arrowLine(cx, cy + dir * (BOX_H / 2 + 3), cx, ny - dir * (BOX_H / 2 + 4)));
      return;
    }
    const x1 = x + w + 3;
    const x2 = xOf(i + 1) - 4;
    if (next.lane === s.lane) {
      parts.push(arrowLine(x1, cy, x2, cy));
      return;
    }
    const mx = x + w + ARROW / 2;
    parts.push(`<path d="M${f(x1)} ${f(cy)}H${f(mx)}V${f(ny)}H${f(x2)}"/>`, arrowHead(x2, ny, 0));
  });
  const width = Math.ceil(right + MARGIN);
  const height = Math.ceil(MARGIN * 2 + lanes.length * laneH);
  return wrapSvg('swimlane', width, height, parts.join(''), ariaLabel);
}

export interface GanttTask extends DiagramNode {
  start: number;
  end: number;
  after?: number;
}

/** 계열색 개수. 작업 색은 이 개수만큼 돌려 쓴다 */
export const SERIES_COUNT = 6;
const GANTT_LABEL_MAX = 140;
const GANTT_PERIOD_MAX = 72;
const GANTT_COL_MIN = 40;
const GANTT_ROW = 30;
const GANTT_BAR_H = 16;
const GANTT_HEAD = 24;
const GANTT_INSET = 3;

/** 작업 기간 글자. 한 칸이면 그 칸 이름만, 여러 칸이면 처음과 끝을 물결로 잇는다 */
export const ganttRange = (periods: string[], t: { start: number; end: number }): string => {
  const a = periods[t.start] ?? `${t.start + 1}번 칸`;
  const b = periods[t.end] ?? `${t.end + 1}번 칸`;
  return t.start === t.end ? a : `${a}~${b}`;
};

/** 칸마다 걸친 작업 번호. 둘 이상이면 그 칸에서 작업이 겹친다 */
export function ganttBusy(periods: string[], tasks: { start: number; end: number }[]): number[][] {
  return periods.map((_, c) => tasks.flatMap((t, k) => (t.start <= c && c <= t.end ? [k] : [])));
}

/**
 * 간트. 작업마다 한 줄을 두고 왼쪽에 이름, 오른쪽 기간 칸에 막대를 놓는다.
 * 작업이 둘 이상 걸친 칸은 바탕을 칠해 겹침을 보이고 after가 있으면 앞 작업 막대 끝에서 이 막대 머리로 화살표를 긋는다
 */
export function ganttSvg(
  periods: string[],
  tasks: GanttTask[],
  opts: SvgOptions = {},
  ariaLabel = '간트',
): string {
  const labelW = Math.max(...tasks.map((t) => plainWidth(t.label, GANTT_LABEL_MAX))) + PAD_X * 2;
  const colW = Math.max(
    GANTT_COL_MIN,
    ...periods.map((p) => plainWidth(p, GANTT_PERIOD_MAX) + PAD_X),
  );
  const x0 = MARGIN + labelW;
  const y0 = MARGIN + GANTT_HEAD;
  const right = x0 + periods.length * colW;
  const bottom = y0 + tasks.length * GANTT_ROW;
  const cyOf = (k: number) => y0 + k * GANTT_ROW + GANTT_ROW / 2;
  const barX = (c: number) => x0 + c * colW + GANTT_INSET;
  const barEnd = (c: number) => x0 + (c + 1) * colW - GANTT_INSET;
  const parts: string[] = [];
  ganttBusy(periods, tasks).forEach((ks, c) => {
    if (ks.length < 2) return;
    const names = ks.map((k) => tasks[k]!.label).join(', ');
    parts.push(
      `<rect class="dg-gbusy" x="${x0 + c * colW}" y="${y0}" width="${colW}" height="${bottom - y0}"><title>${escapeXml(`${periods[c]} 동시 진행: ${names}`)}</title></rect>`,
    );
  });
  periods.forEach((p, c) => {
    parts.push(
      plainText(
        p,
        x0 + c * colW + colW / 2,
        MARGIN + GANTT_HEAD / 2,
        'dg-axis',
        'middle',
        GANTT_PERIOD_MAX,
      ),
    );
  });
  const grid = periods.map((_, c) => `M${x0 + c * colW} ${MARGIN}V${bottom}`).join('');
  parts.push(
    `<path class="dg-grid" d="${grid}M${right} ${MARGIN}V${bottom}M${MARGIN} ${y0}H${right}" aria-hidden="true"/>`,
  );
  tasks.forEach((t, k) => {
    const cy = cyOf(k);
    const fit = fitLabel(t.label, GANTT_LABEL_MAX);
    const note = ganttRange(periods, t);
    const { link, attrs: sec } = secAttrs(t, opts, note);
    const cls = ['dg-node', 'dg-gtask', `dg-s${(k % SERIES_COUNT) + 1}`, link ? 'dg-cite' : ''];
    const x = barX(t.start);
    const w = Math.max(barEnd(t.end) - x, colW / 2);
    parts.push(
      `<g class="${cls.filter(Boolean).join(' ')}"${sec}><title>${escapeXml(`${t.label}, ${note}`)}</title><text x="${MARGIN + PAD_X}" y="${f(cy)}" dominant-baseline="central">${escapeXml(fit.text)}</text><rect x="${f(x)}" y="${f(cy - GANTT_BAR_H / 2)}" width="${f(w)}" height="${GANTT_BAR_H}" rx="4"/></g>`,
    );
    const dep = t.after === undefined ? undefined : tasks[t.after];
    if (!dep || t.after! >= k) return;
    const x1 = barEnd(dep.end) + 1;
    const mx = x + Math.min(8, w / 2);
    const y1 = cyOf(t.after!);
    const y2 = cy - GANTT_BAR_H / 2 - 2;
    parts.push(`<path d="M${f(x1)} ${f(y1)}H${f(mx)}V${f(y2)}"/>`, arrowHead(mx, y2, Math.PI / 2));
  });
  const width = Math.ceil(right + MARGIN);
  const height = Math.ceil(bottom + MARGIN);
  return wrapSvg('gantt', width, height, parts.join(''), ariaLabel);
}

export interface FishboneCause {
  title: string;
  items: DiagramNode[];
}

const FB_TITLE_MAX = 120;
const FB_ITEM_MAX = 130;
const FB_ROW = 24;
const FB_TICK = 8;
const FB_GAP = 24;
const FB_SLANT = 0.5;

/**
 * 피시본. 오른쪽 머리에 결과를 두고 가운데 등뼈에서 원인 뼈가 위아래로 번갈아 비스듬히 뻗는다.
 * 뼈 끝에는 원인 이름 상자를, 뼈를 따라 왼쪽에는 세부 원인을 짧은 가지와 함께 놓는다
 */
export function fishboneSvg(
  effect: DiagramNode,
  causes: FishboneCause[],
  opts: SvgOptions = {},
  ariaLabel = '피시본',
): string {
  const titles = causes.map((c) => measureAt({ label: c.title }, FB_TITLE_MAX));
  const items = causes.map((c) => c.items.map((n) => measureAt(n, FB_ITEM_MAX)));
  const rowsOf = (side: number) =>
    Math.max(1, ...causes.flatMap((c, i) => (i % 2 === side ? [c.items.length] : [])));
  const boneH = [rowsOf(0) * FB_ROW + 12, rowsOf(1) * FB_ROW + 12];
  const slant = boneH.map((h) => h * FB_SLANT);
  const spineY = MARGIN + BOX_H + boneH[0]!;
  const itemW = (i: number) => Math.max(0, ...items[i]!.map((m) => m.w));
  const parts: string[] = [];
  const bones: string[] = [];
  let colLeft = MARGIN + FB_TICK;
  for (let j = 0; j * 2 < causes.length; j++) {
    const pair = [j * 2, j * 2 + 1].filter((i) => i < causes.length);
    const left = Math.max(...pair.map((i) => Math.max(itemW(i) + FB_TICK, titles[i]!.w / 2)));
    const topX = colLeft + left;
    for (const i of pair) {
      const side = i % 2;
      const h = boneH[side]!;
      const sl = slant[side]!;
      const t = titles[i]!;
      // 위쪽 뼈는 이름 상자 아래에서 등뼈로 내려오고 아래쪽 뼈는 등뼈에서 이름 상자 위로 내려간다
      const y0 = side === 0 ? MARGIN + BOX_H : spineY;
      const boneX = (y: number) => topX + sl * (side === 0 ? (y - y0) / h : 1 - (y - y0) / h);
      const titleCy = side === 0 ? MARGIN + BOX_H / 2 : spineY + h + BOX_H / 2;
      const part = [nodeSvg(t, topX - t.w / 2, titleCy, t.w, opts, 'dg-cat')];
      part.push(
        `<path d="M${f(topX)} ${f(side === 0 ? y0 : y0 + h)}L${f(topX + sl)} ${f(spineY)}"/>`,
      );
      items[i]!.forEach((m, k) => {
        const y = y0 + 6 + FB_ROW * (k + 0.5);
        const bx = boneX(y);
        const x = bx - FB_TICK - m.w;
        const tick = `<path d="M${f(x + m.w - PAD_X + 4)} ${f(y)}H${f(bx)}"/>`;
        part.push(nodeSvg(m, x, y, m.w, opts, 'dg-fitem', causes[i]!.title, { tail: tick }));
      });
      bones.push(part.join(''));
    }
    colLeft =
      Math.max(...pair.map((i) => topX + Math.max(titles[i]!.w / 2, slant[i % 2]!))) + FB_GAP;
  }
  const head = measure(effect);
  const headX = colLeft;
  parts.push(arrowLine(MARGIN, spineY, headX - 4, spineY));
  parts.push(nodeSvg(head, headX, spineY, head.w, opts, 'dg-head'));
  parts.push(...bones);
  const width = Math.ceil(headX + head.w + MARGIN);
  const height = Math.ceil(spineY + boneH[1]! + BOX_H + MARGIN);
  return wrapSvg('fishbone', width, height, parts.join(''), ariaLabel);
}

export interface TreemapLeaf extends DiagramNode {
  value: number;
}

export interface TreemapItem extends DiagramNode {
  value?: number;
  children?: TreemapLeaf[];
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * squarified 배치. 큰 값부터 한 줄씩 짧은 변을 따라 쌓고 칸이 정사각형에서 멀어지면 줄을 바꾼다.
 * 돌려주는 칸은 values와 같은 순서다
 */
export function squarify(values: number[], box: Box): Box[] {
  const out: Box[] = values.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }));
  const total = values.reduce((a, b) => a + b, 0);
  // lint를 안 거친 입력에서 합이 넘치면 scale이 0이 되어 좌표가 NaN이 된다. 빈 칸으로 돌려준다
  if (!Number.isFinite(total) || total <= 0) return out;
  const scale = (box.w * box.h) / total;
  const order = values.map((_, i) => i).sort((a, b) => values[b]! - values[a]!);
  let rest = { ...box };
  // 행의 넓이 합과 최대, 최소를 더해 가며 들고 있어 칸 하나를 더할 때 행 전체를 다시 훑지 않는다.
  // 훑으면 긴 행에서 제곱으로 느려지고 Math.max(...areas) 펼침이 엔진 인자 한도에 걸린다
  const worst = (sum: number, max: number, min: number, side: number) =>
    Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  const lay = (row: number[], s: number) => {
    if (rest.w >= rest.h) {
      const cw = s / rest.h;
      let y = rest.y;
      for (const i of row) {
        const h = (values[i]! * scale) / cw;
        out[i] = { x: rest.x, y, w: cw, h };
        y += h;
      }
      rest = { x: rest.x + cw, y: rest.y, w: rest.w - cw, h: rest.h };
    } else {
      const rh = s / rest.w;
      let x = rest.x;
      for (const i of row) {
        const w = (values[i]! * scale) / rh;
        out[i] = { x, y: rest.y, w, h: rh };
        x += w;
      }
      rest = { x: rest.x, y: rest.y + rh, w: rest.w, h: rest.h - rh };
    }
  };
  let row: number[] = [];
  let sum = 0;
  let max = 0;
  let min = Infinity;
  for (const i of order) {
    const a = values[i]! * scale;
    const side = Math.min(rest.w, rest.h);
    if (
      row.length === 0 ||
      worst(sum + a, Math.max(max, a), Math.min(min, a), side) <= worst(sum, max, min, side)
    ) {
      row.push(i);
      sum += a;
      max = Math.max(max, a);
      min = Math.min(min, a);
    } else {
      lay(row, sum);
      row = [i];
      sum = a;
      max = a;
      min = a;
    }
  }
  if (row.length) lay(row, sum);
  return out;
}

/** 묶음 값. value를 적었으면 그 값을, 안 적었으면 하위 값의 합을 쓴다 */
export const treemapValue = (item: TreemapItem): number =>
  item.value ?? cleanSum((item.children ?? []).reduce((a, c) => a + c.value, 0));

/** 값은 적힌 숫자를 그대로 쓰고 단위만 붙인다. 비율을 계산해 새 숫자를 만들지 않는다 */
export const treemapValueText = (v: number, unit = ''): string => `${v}${unit}`;

/**
 * 묶음 칸이 작아 못 그린 하위 항목을 읽을 글로 옮긴다. 하위 항목의 출처는 그림에서 누를 수 없게 되니
 * 출처가 있는 항목은 "출처 있음"을 붙여 목록으로 보기에서 찾아가게 한다
 */
export const treemapHidden = (kids: TreemapLeaf[], unit = ''): string =>
  `하위 ${kids.length}개: ${kids
    .map((c) => `${c.label} ${treemapValueText(c.value, unit)}${c.cite ? '(출처 있음)' : ''}`)
    .join(', ')}`;

export const TREEMAP_W = 560;
export const TREEMAP_H = 320;
const TM_GAP = 2;
const TM_HEAD = 22;
const TM_LABEL_MIN_W = 44;
const TM_LABEL_MIN_H = 22;
const TM_VALUE_MIN_H = 40;

/**
 * 트리맵. 값 크기를 면적으로 보인다. 묶음마다 계열색 하나를 쓰고 하위 항목이 있으면 묶음 테두리 안에 다시 나눠 놓는다.
 * 칸이 작아 글자가 안 들어가면 글자를 빼고 title과 aria에만 남긴다
 */
export function treemapSvg(
  items: TreemapItem[],
  unit: string | undefined,
  opts: SvgOptions = {},
  ariaLabel = '트리맵',
): string {
  const parts: string[] = [];
  const outer = { x: MARGIN, y: MARGIN, w: TREEMAP_W, h: TREEMAP_H };
  const boxes = squarify(items.map(treemapValue), outer);
  // hidden은 칸이 작아 못 그린 하위 항목 설명이다. 칸에 보이는 값 글자와 섞이지 않게 title과 aria에만 붙인다
  const node = (n: DiagramNode, v: number, b: Box, cls: string, head = false, hidden = '') => {
    const note = treemapValueText(v, unit);
    const spoken = hidden ? `${note}, ${hidden}` : note;
    const { link, attrs: sec } = secAttrs(n, opts, spoken);
    const x = b.x + TM_GAP / 2;
    const y = b.y + TM_GAP / 2;
    const w = Math.max(0, b.w - TM_GAP);
    const h = Math.max(0, b.h - TM_GAP);
    const texts: string[] = [];
    const room = w - PAD_X;
    // 숫자가 말줄임으로 잘리면 다른 숫자로 읽힌다. 다 안 들어가면 숫자는 빼고 title과 aria에만 남긴다
    if (head && w >= TM_LABEL_MIN_W) {
      const full = fitLabel(`${n.label} ${note}`, room);
      const fit = full.cut ? fitLabel(n.label, room) : full;
      texts.push(
        `<text x="${f(x + 6)}" y="${f(y + TM_HEAD / 2)}" dominant-baseline="central">${escapeXml(fit.text)}</text>`,
      );
    } else if (!head && w >= TM_LABEL_MIN_W && h >= TM_LABEL_MIN_H) {
      const fit = fitLabel(n.label, room);
      const ly = h >= TM_VALUE_MIN_H ? y + 14 : y + h / 2;
      texts.push(
        `<text x="${f(x + 6)}" y="${f(ly)}" dominant-baseline="central">${escapeXml(fit.text)}</text>`,
      );
      const vt = fitLabel(note, room);
      if (h >= TM_VALUE_MIN_H && !vt.cut) {
        texts.push(
          `<text class="dg-tvalue" x="${f(x + 6)}" y="${f(y + 32)}" dominant-baseline="central">${escapeXml(vt.text)}</text>`,
        );
      }
    }
    const all = ['dg-node', ...cls.split(' '), link ? 'dg-cite' : ''].filter(Boolean).join(' ');
    return `<g class="${all}"${sec}><title>${escapeXml(`${n.label}, ${spoken}`)}</title><rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="3"/>${texts.join('')}</g>`;
  };
  items.forEach((it, k) => {
    const b = boxes[k]!;
    const s = `dg-s${(k % SERIES_COUNT) + 1}`;
    const kids = it.children ?? [];
    const inner = { x: b.x + 3, y: b.y + TM_HEAD, w: b.w - 6, h: b.h - TM_HEAD - 3 };
    if (!kids.length) {
      parts.push(node(it, treemapValue(it), b, `dg-tcell ${s}`));
      return;
    }
    if (inner.w < TM_LABEL_MIN_W || inner.h < TM_LABEL_MIN_H) {
      parts.push(node(it, treemapValue(it), b, `dg-tcell ${s}`, false, treemapHidden(kids, unit)));
      return;
    }
    parts.push(node(it, treemapValue(it), b, `dg-tgroup ${s}`, true));
    const kb = squarify(
      kids.map((c) => c.value),
      inner,
    );
    kids.forEach((c, j) => parts.push(node(c, c.value, kb[j]!, `dg-tcell ${s}`)));
  });
  return wrapSvg(
    'treemap',
    TREEMAP_W + MARGIN * 2,
    TREEMAP_H + MARGIN * 2,
    parts.join(''),
    ariaLabel,
  );
}

export interface SankeyLink {
  from: number;
  to: number;
  value: number;
}

/**
 * 노드마다 열 번호를 준다. 들어오는 흐름이 없는 노드에서 가장 긴 경로의 길이이고 나가는 흐름이 없는 노드는 마지막 열로 민다.
 * lint가 순환과 없는 노드를 막지만 들어와도 멈추도록 노드 수만큼만 돈다
 */
export function sankeyColumns(count: number, links: SankeyLink[]): number[] {
  const ok = links.filter((l) => l.from !== l.to && l.from < count && l.to < count);
  const col = Array.from({ length: count }, () => 0);
  for (let round = 0; round < count; round++) {
    let moved = false;
    for (const l of ok) {
      if (col[l.to]! < col[l.from]! + 1) {
        col[l.to] = col[l.from]! + 1;
        moved = true;
      }
    }
    if (!moved) break;
  }
  const last = Math.max(0, ...col);
  return col.map((c, n) =>
    ok.some((l) => l.from === n) || !ok.some((l) => l.to === n) ? c : last,
  );
}

/** 노드 양. 들어온 합과 나간 합 중 큰 쪽이다 */
export const sankeyNodeValue = (n: number, links: SankeyLink[]): number => {
  const sum = (pick: (l: SankeyLink) => boolean) =>
    links.filter(pick).reduce((a, l) => a + l.value, 0);
  return cleanSum(
    Math.max(
      sum((l) => l.to === n),
      sum((l) => l.from === n),
    ),
  );
};

const SK_H = 280;
const SK_BAR = 12;
const SK_GAP = 14;
const SK_LABEL_MAX = 120;
const SK_COL_MIN = 220;
const SK_MIN_H = 3;

/**
 * 생키. 노드를 열로 세우고 흐름 양을 띠 두께로 잇는다. 띠 색은 출발 노드의 계열색이다.
 * 첫 열 이름은 막대 왼쪽에, 나머지는 오른쪽에 써서 양 끝 이름이 띠와 안 겹친다.
 * 가운데 열 이름은 띠 위에 놓이므로 바탕색 테두리를 두른다
 */
export function sankeySvg(
  nodes: DiagramNode[],
  links: SankeyLink[],
  unit: string | undefined,
  opts: SvgOptions = {},
  ariaLabel = '생키',
): string {
  const cols = sankeyColumns(nodes.length, links);
  const last = Math.max(0, ...cols);
  const value = nodes.map((_, n) => sankeyNodeValue(n, links));
  const byCol = Array.from({ length: last + 1 }, (_, c) =>
    nodes.flatMap((_, n) => (cols[n] === c ? [n] : [])),
  );
  const k = Math.min(
    ...byCol
      .filter((ns) => ns.length)
      .map(
        (ns) =>
          (SK_H - (ns.length - 1) * SK_GAP) /
          Math.max(
            1,
            ns.reduce((a, n) => a + value[n]!, 0),
          ),
      ),
  );
  const h = value.map((v) => Math.max(SK_MIN_H, v * k));
  const widthOf = (c: number) =>
    Math.max(0, ...(byCol[c] ?? []).map((n) => plainWidth(nodes[n]!.label, SK_LABEL_MAX)));
  const leftOf = (n: number) => cols[n] === 0 && last > 0;
  const leftW = last > 0 ? widthOf(0) + 6 : 0;
  const midW = Math.max(0, ...byCol.slice(1, last).map((_, c) => widthOf(c + 1)));
  const colGap = Math.max(SK_COL_MIN, midW + PAD_X * 3);
  const xOf = (c: number) => MARGIN + leftW + c * colGap;
  const y: number[] = Array.from({ length: nodes.length }, () => 0);
  for (const ns of byCol) {
    const total = ns.reduce((a, n) => a + h[n]!, 0) + (ns.length - 1) * SK_GAP;
    let at = MARGIN + (SK_H - total) / 2;
    for (const n of ns) {
      y[n] = at;
      at += h[n]! + SK_GAP;
    }
  }
  const outAt = [...y];
  const inAt = [...y];
  const order = links
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => l.from !== l.to && l.from < nodes.length && l.to < nodes.length)
    .sort((a, b) => y[a.l.from]! - y[b.l.from]! || y[a.l.to]! - y[b.l.to]!);
  const ribbons: string[] = [];
  for (const { l } of order) {
    const t = l.value * k;
    const x0 = xOf(cols[l.from]!) + SK_BAR;
    const x1 = xOf(cols[l.to]!);
    const y0 = outAt[l.from]!;
    const y1 = inAt[l.to]!;
    outAt[l.from] = y0 + t;
    inAt[l.to] = y1 + t;
    const mx = (x0 + x1) / 2;
    const tip = `${nodes[l.from]!.label} → ${nodes[l.to]!.label}: ${treemapValueText(l.value, unit)}`;
    ribbons.push(
      `<path class="dg-ribbon dg-s${(l.from % SERIES_COUNT) + 1}" d="M${f(x0)} ${f(y0)}C${f(mx)} ${f(y0)} ${f(mx)} ${f(y1)} ${f(x1)} ${f(y1)}V${f(y1 + t)}C${f(mx)} ${f(y1 + t)} ${f(mx)} ${f(y0 + t)} ${f(x0)} ${f(y0 + t)}Z"><title>${escapeXml(tip)}</title></path>`,
    );
  }
  const bars = nodes.map((n, i) => {
    const x = xOf(cols[i]!);
    const note = treemapValueText(value[i]!, unit);
    const { link, attrs: sec } = secAttrs(n, opts, note);
    // 도착만 하는 노드는 띠를 안 내보내므로 계열색을 주지 않는다. 같은 색이면 출발 노드로 읽힌다
    const sink = !links.some((l) => l.from === i);
    const tone = sink ? 'dg-sink' : `dg-s${(i % SERIES_COUNT) + 1}`;
    const cls = ['dg-node', 'dg-snode', tone, link ? 'dg-cite' : ''];
    const end = leftOf(i);
    const fit = fitLabel(n.label, SK_LABEL_MAX);
    const tx = end ? x - 6 : x + SK_BAR + 6;
    return `<g class="${cls.filter(Boolean).join(' ')}"${sec}><title>${escapeXml(`${n.label}, ${note}`)}</title><rect x="${f(x)}" y="${f(y[i]!)}" width="${SK_BAR}" height="${f(h[i]!)}" rx="2"/><text x="${f(tx)}" y="${f(y[i]! + h[i]! / 2)}" text-anchor="${end ? 'end' : 'start'}" dominant-baseline="central">${escapeXml(fit.text)}</text></g>`;
  });
  const width = Math.ceil(xOf(last) + SK_BAR + 6 + widthOf(last) + MARGIN);
  const height = Math.ceil(SK_H + MARGIN * 2);
  return wrapSvg('sankey', width, height, ribbons.join('') + bars.join(''), ariaLabel, [
    `--n:${nodes.length}`,
  ]);
}

export interface GridColumn {
  title: string;
  actor?: GridActor;
  note?: string;
}

export interface GridRow {
  title: string;
  note?: string;
}

export interface GridMark extends DiagramNode {
  row: number;
  col: number;
}

/** 열 머리 배지 글자와 계열색 번호. 색만으로 가르지 않게 글자를 같이 단다 */
export const GRID_ACTOR: Record<GridActor, { label: string; series: number }> = {
  human: { label: '사람', series: 1 },
  ai: { label: 'AI', series: 2 },
  code: { label: '코드', series: 3 },
};

const GRID_NOTE_FONT = 11;
const GRID_PAD = 8;
const GRID_HEAD_MAX = 120;
const GRID_COL_TEXT_MAX = 108;
const GRID_COL_MIN = 72;
const GRID_BADGE_H = 18;
const GRID_TITLE_H = 18;
const GRID_NOTE_H = 16;
const GRID_ROW_H = 48;
/** 칸 라벨이 두 줄로 접히는 표의 행 높이 */
const GRID_ROW_H_WRAP = 64;
const GRID_DOT_R = 5;
const GRID_INSET = 3;

const noteWidth = (text: string, maxPx: number) =>
  Math.ceil(textWidth(fitLabel(text, maxPx, GRID_NOTE_FONT).text, GRID_NOTE_FONT));
// 배지 글자는 590 굵기라 보통 굵기로 잰 폭보다 넓다. 부제는 보통 굵기라 noteWidth에 안 넣고 배지에만 얹는다
const GRID_BADGE_BOLD = 2;
const badgeWidth = (label: string) =>
  noteWidth(label, GRID_COL_TEXT_MAX) + GRID_BADGE_BOLD + GRID_PAD * 2;

/** 머리 부제. 잘렸으면 전체를 title 툴팁으로 단다 */
function gridNote(text: string, x: number, y: number, anchor: 'start' | 'middle', maxPx: number) {
  const fit = fitLabel(text, maxPx, GRID_NOTE_FONT);
  const tip = fit.cut ? `<title>${escapeXml(text)}</title>` : '';
  return `<g class="dg-axis dg-gnote">${tip}<text x="${f(x)}" y="${f(y)}" text-anchor="${anchor}" dominant-baseline="central">${escapeXml(fit.text)}</text></g>`;
}

/**
 * 칸 라벨을 칸 폭에 맞춰 두 줄까지 접는다. 띄어쓰기에서 먼저 끊고 띄어쓰기가 없으면 글자 단위로 끊는다.
 * 둘째 줄도 넘치면 말줄임한다. 전체 라벨은 title 툴팁과 목록 보기에 남는다
 */
export function gridLabelLines(text: string, maxPx = GRID_COL_TEXT_MAX): string[] {
  if (textWidth(text) <= maxPx) return [text];
  let cut = 0;
  for (const m of text.matchAll(/\s+/g)) {
    if (m.index && textWidth(text.slice(0, m.index)) <= maxPx) cut = m.index;
  }
  if (cut === 0) {
    let w = 0;
    for (const ch of text) {
      w += textWidth(ch);
      if (w > maxPx) break;
      cut += ch.length;
    }
  }
  return [text.slice(0, cut).trimEnd(), fitLabel(text.slice(cut).trim(), maxPx).text];
}

/** 칸 이름. 그림 밖 목록과 aria가 같은 꼴로 읽게 행을 먼저 쓴다 */
export const gridCellName = (rows: GridRow[], columns: GridColumn[], m: GridMark): string =>
  `${rows[m.row]?.title ?? `${m.row + 1}번 행`}, ${columns[m.col]?.title ?? `${m.col + 1}번 열`}`;

/**
 * 격자표. 열 머리에 행위자 배지와 이름, 부제를, 행 머리에 이름과 부제를 둔다.
 * 점이 있는 칸만 칠하고 점 아래 짧은 라벨을 단다. 점은 열 순서대로 떠서 단계가 지나가며 어디에 쓰는지 보인다
 */
export function gridSvg(
  columns: GridColumn[],
  rows: GridRow[],
  marks: GridMark[],
  opts: SvgOptions = {},
  ariaLabel = '격자표',
): string {
  const hasActor = columns.some((c) => c.actor);
  const hasColNote = columns.some((c) => c.note);
  const inRange = marks.filter((m) => m.row < rows.length && m.col < columns.length);
  const colText = Math.max(
    ...columns.map((c) =>
      Math.max(
        plainWidth(c.title, GRID_COL_TEXT_MAX),
        c.note ? noteWidth(c.note, GRID_COL_TEXT_MAX) : 0,
        c.actor ? badgeWidth(GRID_ACTOR[c.actor].label) : 0,
      ),
    ),
    ...inRange.map((m) => plainWidth(m.label, GRID_COL_TEXT_MAX)),
  );
  const colW = Math.max(GRID_COL_MIN, colText + GRID_PAD * 2);
  const lines = new Map(inRange.map((m) => [m, gridLabelLines(m.label)]));
  const rowH = [...lines.values()].some((l) => l.length > 1) ? GRID_ROW_H_WRAP : GRID_ROW_H;
  const headW =
    Math.max(
      ...rows.map((r) =>
        Math.max(plainWidth(r.title, GRID_HEAD_MAX), r.note ? noteWidth(r.note, GRID_HEAD_MAX) : 0),
      ),
    ) +
    GRID_PAD * 2;
  const headH =
    GRID_PAD * 2 +
    (hasActor ? GRID_BADGE_H + 4 : 0) +
    GRID_TITLE_H +
    (hasColNote ? GRID_NOTE_H : 0);
  const x0 = MARGIN + headW;
  const y0 = MARGIN + headH;
  const right = x0 + columns.length * colW;
  const bottom = y0 + rows.length * rowH;
  const parts: string[] = [];
  rows.forEach((r, k) => {
    const top = y0 + k * rowH;
    if (k % 2 === 1) {
      parts.push(
        `<rect class="dg-lane-alt" x="${MARGIN}" y="${top}" width="${right - MARGIN}" height="${rowH}" aria-hidden="true"/>`,
      );
    }
    const cy = top + rowH / 2;
    const tx = MARGIN + GRID_PAD;
    if (!r.note) {
      parts.push(plainText(r.title, tx, cy, 'dg-axis dg-gtitle', 'start', GRID_HEAD_MAX));
      return;
    }
    parts.push(plainText(r.title, tx, cy - 8, 'dg-axis dg-gtitle', 'start', GRID_HEAD_MAX));
    parts.push(gridNote(r.note, tx, cy + 9, 'start', GRID_HEAD_MAX));
  });
  columns.forEach((c, k) => {
    const cx = x0 + k * colW + colW / 2;
    let y = MARGIN + GRID_PAD;
    if (hasActor) {
      if (c.actor) {
        const a = GRID_ACTOR[c.actor];
        const bw = badgeWidth(a.label);
        parts.push(
          `<g class="dg-axis dg-gbadge dg-s${a.series}"><rect x="${f(cx - bw / 2)}" y="${y}" width="${bw}" height="${GRID_BADGE_H}" rx="${GRID_BADGE_H / 2}"/><text x="${f(cx)}" y="${y + GRID_BADGE_H / 2}" text-anchor="middle" dominant-baseline="central">${escapeXml(a.label)}</text></g>`,
        );
      }
      y += GRID_BADGE_H + 4;
    }
    parts.push(
      plainText(
        c.title,
        cx,
        y + GRID_TITLE_H / 2,
        'dg-axis dg-gtitle',
        'middle',
        GRID_COL_TEXT_MAX,
      ),
    );
    y += GRID_TITLE_H;
    if (c.note) parts.push(gridNote(c.note, cx, y + GRID_NOTE_H / 2, 'middle', GRID_COL_TEXT_MAX));
  });
  const vlines = columns.map((_, k) => `M${x0 + k * colW} ${MARGIN}V${bottom}`).join('');
  const hlines = rows.map((_, k) => `M${MARGIN} ${y0 + k * rowH}H${right}`).join('');
  parts.push(`<path class="dg-grid" d="${vlines}${hlines}" aria-hidden="true"/>`);
  const order = [...inRange].sort((a, b) => a.col - b.col || a.row - b.row);
  for (const m of order) {
    const x = x0 + m.col * colW;
    const top = y0 + m.row * rowH;
    const cx = x + colW / 2;
    const cy = top + rowH / 2;
    const name = gridCellName(rows, columns, m);
    const { link, attrs } = secAttrs(m, opts, name);
    const cls = ['dg-node', 'dg-gmark', link ? 'dg-cite' : ''].filter(Boolean).join(' ');
    const label = lines.get(m)!;
    // 두 줄이면 점을 올리고 줄 사이를 16으로 둔다. 점과 글자 묶음이 칸 가운데에 오게 하려는 것이다
    const dotY = label.length > 1 ? cy - 15 : cy - 9;
    const text = label
      .map(
        (t, j) =>
          `<text x="${f(cx)}" y="${f(dotY + 18 + j * 16)}" text-anchor="middle" dominant-baseline="central">${escapeXml(t)}</text>`,
      )
      .join('');
    parts.push(
      `<g class="${cls}"${attrs}><title>${escapeXml(`${name}: ${m.label}`)}</title><rect x="${x + GRID_INSET}" y="${top + GRID_INSET}" width="${colW - GRID_INSET * 2}" height="${rowH - GRID_INSET * 2}" rx="6"/><circle class="dg-gdot" cx="${f(cx)}" cy="${f(dotY)}" r="${GRID_DOT_R}"/>${text}</g>`,
    );
  }
  const width = Math.ceil(right + MARGIN);
  const height = Math.ceil(bottom + MARGIN);
  return wrapSvg('mark-grid', width, height, parts.join(''), ariaLabel);
}
