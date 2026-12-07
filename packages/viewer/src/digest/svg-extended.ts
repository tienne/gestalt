import {
  ARROW,
  BOX_H,
  MARGIN,
  PAD_X,
  arrowHead,
  arrowLine,
  fitLabel,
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
