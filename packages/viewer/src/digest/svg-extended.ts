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
