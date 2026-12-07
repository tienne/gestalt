import {
  ARROW,
  BOX_H,
  MARGIN,
  PAD_X,
  arrowHead,
  arrowLine,
  escapeXml,
  fitLabel,
  linkAttrs,
  measure,
  nodeSvg,
  plainText,
  plainWidth,
  textWidth,
  wrapSvg,
  type DiagramNode,
  type Measured,
  type SvgOptions,
} from './svg.js';

/**
 * svg.ts 뒤에 더한 도식 종류(스윔레인, 간트, 피시본, 트리맵, 생키)를 그린다.
 * 상자 크기와 등장 순서, 출처 링크는 svg.ts의 규칙을 그대로 쓴다. 색은 클래스로만 칠한다
 */

const f = (n: number) => Math.round(n * 10) / 10;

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
    const link = linkAttrs(t, opts, note);
    const sec = link || ` role="img" aria-label="${escapeXml(`${t.label}, ${note}`)}"`;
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
        part.push(
          nodeSvg(m, x, y, m.w, opts, 'dg-fitem', causes[i]!.title).replace(
            /<\/g>$/,
            `${tick}</g>`,
          ),
        );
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
  if (total <= 0) return out;
  const scale = (box.w * box.h) / total;
  const order = values.map((_, i) => i).sort((a, b) => values[b]! - values[a]!);
  let rest = { ...box };
  const area = (row: number[]) => row.reduce((a, i) => a + values[i]! * scale, 0);
  const worst = (row: number[], side: number) => {
    const s = area(row);
    const areas = row.map((i) => values[i]! * scale);
    return Math.max(
      (side * side * Math.max(...areas)) / (s * s),
      (s * s) / (side * side * Math.min(...areas)),
    );
  };
  const lay = (row: number[]) => {
    const s = area(row);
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
  for (const i of order) {
    const side = Math.min(rest.w, rest.h);
    if (row.length === 0 || worst([...row, i], side) <= worst(row, side)) {
      row.push(i);
    } else {
      lay(row);
      row = [i];
    }
  }
  if (row.length) lay(row);
  return out;
}

/** 묶음 값. value를 적었으면 그 값을, 안 적었으면 하위 값의 합을 쓴다 */
export const treemapValue = (item: TreemapItem): number =>
  item.value ?? (item.children ?? []).reduce((a, c) => a + c.value, 0);

/** 값은 적힌 숫자를 그대로 쓰고 단위만 붙인다. 비율을 계산해 새 숫자를 만들지 않는다 */
export const treemapValueText = (v: number, unit = ''): string => `${v}${unit}`;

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
  const node = (n: DiagramNode, v: number, b: Box, cls: string, head = false) => {
    const note = treemapValueText(v, unit);
    const link = linkAttrs(n, opts, note);
    const sec = link || ` role="img" aria-label="${escapeXml(`${n.label}, ${note}`)}"`;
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
    return `<g class="${all}"${sec}><title>${escapeXml(`${n.label}, ${note}`)}</title><rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="3"/>${texts.join('')}</g>`;
  };
  items.forEach((it, k) => {
    const b = boxes[k]!;
    const s = `dg-s${(k % SERIES_COUNT) + 1}`;
    const kids = it.children ?? [];
    const inner = { x: b.x + 3, y: b.y + TM_HEAD, w: b.w - 6, h: b.h - TM_HEAD - 3 };
    if (!kids.length || inner.w < TM_LABEL_MIN_W || inner.h < TM_LABEL_MIN_H) {
      parts.push(node(it, treemapValue(it), b, `dg-tcell ${s}`));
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
