import {
  extensionKey,
  type Block,
  type CommentsBlock,
  type Extension,
  type ListItem,
  type MindmapNode,
} from './blocks.js';
import { boldPattern, keywordPattern, type Cite, type Diagram } from './schema.js';
import {
  BRANCH_NO,
  BRANCH_YES,
  DECISION_NOTE,
  beforeAfterSvg,
  causalSvg,
  compareSvg,
  cycleSvg,
  flowSvg,
  hubSvg,
  matrixSvg,
  pickGridSvg,
  statSvg,
  timelineSvg,
  treeSvg,
  type SvgOptions,
} from './svg.js';
import {
  GRID_ACTOR,
  fishboneSvg,
  ganttBusy,
  ganttRange,
  ganttSvg,
  gridSvg,
  sankeySvg,
  swimlaneSvg,
  treemapSvg,
  treemapValue,
  treemapValueText,
} from './svg-extended.js';

/**
 * 확장 리포트 블록을 HTML과 마크다운으로 그린다. 블록 타입을 더하면 여기와 lint-extension.ts의
 * blockFields 두 곳에 case를 넣는다. 둘 다 never로 빠진 타입을 컴파일 때 잡는다
 */

export interface BlockHtmlContext {
  escape: (s: string) => string;
  cite: (c: Cite) => string;
  /** cite.key 문장의 시작 시각 링크. 누르면 영상이 그 자리로 간다 */
  time: (c: Cite) => string;
  /** cite.key 문장의 시작 초. SVG 노드에 data-sec으로 단다 */
  sec: (c: Cite) => number;
  /** 글 자료면 있다. SVG 노드에 sec 대신 문단 자리를 단다 */
  unit?: (c: Cite) => { index: number; label: string };
  /** 도식 배치 옵션. 온보딩 화면만 넘긴다. 영상 요약과 렌즈는 비워서 그림이 그대로다 */
  layout?: Pick<SvgOptions, 'rowWidth' | 'wrapWidth'>;
}

export interface BlockMdContext {
  cite: (c: Cite) => string;
  time: (c: Cite) => string;
}

// 확장 리포트는 키워드 목록이 없어 lint가 마커를 막는다. 그래도 들어오면 표시 글자만 남긴다
const stripKeywords = (text: string) =>
  text.replace(keywordPattern(), (_m, _id, label: string) => label);

const htmlInline = (text: string, ctx: BlockHtmlContext) =>
  ctx
    .escape(stripKeywords(text))
    .replace(boldPattern(), (_m, inner: string) => `<strong>${inner}</strong>`);

const htmlCite = (c: Cite | undefined, ctx: BlockHtmlContext) => (c ? ctx.cite(c) : '');
const mdCite = (c: Cite | undefined, ctx: BlockMdContext) => (c ? ctx.cite(c) : '');

function listHtml(items: ListItem[], ctx: BlockHtmlContext): string {
  return `<ul>${items
    .map(
      (it) =>
        `<li>${htmlInline(it.text, ctx)}${htmlCite(it.cite, ctx)}${it.children?.length ? listHtml(it.children, ctx) : ''}</li>`,
    )
    .join('')}</ul>`;
}

const TONE_LABEL: Record<CommentsBlock['groups'][number]['tone'], string> = {
  positive: '긍정',
  negative: '부정',
  neutral: '중립',
  question: '질문',
};

function outlineHtml(node: MindmapNode, ctx: BlockHtmlContext): string {
  const kids = node.children?.length
    ? `<ul>${node.children.map((c) => outlineHtml(c, ctx)).join('')}</ul>`
    : '';
  return `<li>${ctx.escape(node.label)}${node.cite ? ` ${ctx.time(node.cite)}` : ''}${kids}</li>`;
}

function outlineMd(node: MindmapNode, ctx: BlockMdContext, depth = 0): string[] {
  return [
    `${'  '.repeat(depth)}- ${mdInline(node.label)}${node.cite ? ` ${ctx.time(node.cite)}` : ''}`,
    ...(node.children ?? []).flatMap((c) => outlineMd(c, ctx, depth + 1)),
  ];
}

/**
 * 그림 하나와 확대 버튼, 스크립트 없이도 읽히는 목록. 대섹션 도식도 이 틀을 쓴다.
 * 다시 재생 버튼은 스크립트가 hidden을 푼다. 스크립트가 없으면 누를 수 없는 버튼이 남아서다
 */
export function diagramFigure(svg: string, outline: string, caption?: string): string {
  return `<figure class="diagram"><div class="dg-scroll">${svg}</div><div class="dg-bar">${
    caption ? `<span>${caption}</span>` : ''
  }<button type="button" class="replay-btn" data-vs-replay hidden>다시 재생</button><button type="button" class="zoom-btn" data-zoom>크게 보기</button></div><details class="dg-outline"><summary>목록으로 보기</summary>${outline}</details></figure>`;
}

export const DIAGRAM_LABEL: Record<Diagram['kind'], string> = {
  flow: '흐름도',
  cycle: '순환도',
  compare: '비교표',
  tree: '구조도',
  timeline: '타임라인',
  matrix: '매트릭스',
  causal: '인과도',
  beforeAfter: '전후 비교',
  hub: '허브',
  stat: '핵심 수치',
  pickGrid: '격자 고르기',
  swimlane: '스윔레인',
  gantt: '간트',
  fishbone: '피시본',
  treemap: '트리맵',
  sankey: '생키',
  grid: '격자표',
};

const BEFORE = '전';
const AFTER = '후';

/** 매트릭스 칸 이름. 가로축 값을 먼저 쓴다 */
const matrixCellNames = (d: Extract<Diagram, { kind: 'matrix' }>) => [
  `${d.x.low}, ${d.y.high}`,
  `${d.x.high}, ${d.y.high}`,
  `${d.x.low}, ${d.y.low}`,
  `${d.x.high}, ${d.y.low}`,
];

/** 인과도를 원인, 현상, 결과를 가지로 둔 트리로 바꾼다. 목록 보기와 마크다운이 같은 꼴을 쓴다 */
const causalOutline = (d: Extract<Diagram, { kind: 'causal' }>): MindmapNode[] => [
  ...(d.inputs.length ? [{ label: '원인', children: d.inputs }] : []),
  { ...d.center, label: `현상: ${d.center.label}` },
  ...(d.outputs.length ? [{ label: '결과', children: d.outputs }] : []),
];

const FOCUS = '핵심';

/** 허브를 중심 아래 위성을 단 트리로 바꾼다. 강조한 위성은 그림의 색 대신 글자로 표시한다 */
const hubOutline = (d: Extract<Diagram, { kind: 'hub' }>): MindmapNode => ({
  ...d.center,
  children: d.satellites.map(({ focus, ...s }) =>
    focus ? { ...s, label: `${s.label} (${FOCUS})` } : s,
  ),
});

const PICKED = '선택됨';

/** 고른 칸은 그림의 색과 표식 대신 글자로도 알린다. 그림에 놓인 순서대로 둔다 */
const pickOutline = (d: Extract<Diagram, { kind: 'pickGrid' }>): MindmapNode[] =>
  d.cells.map(({ picked, ...c }) => (picked ? { ...c, label: `${c.label} (${PICKED})` } : c));

type Swimlane = Extract<Diagram, { kind: 'swimlane' }>;

/** 단계가 놓인 줄 이름. lint가 없는 줄을 막지만 그래도 들어오면 빈 줄 이름 대신 표시를 남긴다 */
const laneOf = (d: Swimlane, s: Swimlane['steps'][number]) =>
  d.lanes[s.lane] ?? `${s.lane + 1}번 줄`;

const EFFECT = '결과';

/** 피시본을 결과 아래 원인 이름, 그 아래 세부 원인을 단 트리로 바꾼다 */
const fishboneOutline = (d: Extract<Diagram, { kind: 'fishbone' }>): MindmapNode => ({
  ...d.effect,
  label: `${EFFECT}: ${d.effect.label}`,
  children: d.causes.map((c) => ({ label: c.title, children: c.items })),
});

/** 트리맵을 값이 붙은 트리로 바꾼다. 면적 대신 숫자를 글자로 읽게 한다 */
const treemapOutline = (d: Extract<Diagram, { kind: 'treemap' }>): MindmapNode[] => {
  const tag = (label: string, v: number) => `${label} (${treemapValueText(v, d.unit)})`;
  return d.items.map((it) => ({
    label: tag(it.label, treemapValue(it)),
    cite: it.cite,
    children: it.children?.map((c) => ({ label: tag(c.label, c.value), cite: c.cite })),
  }));
};

type Sankey = Extract<Diagram, { kind: 'sankey' }>;

/** 흐름 한 줄. 띠 두께 대신 양을 글자로 읽게 한다. lint가 없는 노드를 막지만 들어오면 번호로 남긴다 */
const sankeyRows = (d: Sankey) => {
  const name = (n: number) => d.nodes[n]?.label ?? `${n + 1}번 노드`;
  return d.links.map((l) => ({
    from: name(l.from),
    to: name(l.to),
    value: treemapValueText(l.value, d.unit),
  }));
};

type Gantt = Extract<Diagram, { kind: 'gantt' }>;

const GANTT_BUSY = '동시 진행';

/** 작업 기간 뒤에 붙는 선행 작업. 그림의 화살표를 글자로 옮긴다 */
const ganttAfter = (d: Gantt, t: Gantt['tasks'][number]) => {
  const dep = t.after === undefined ? undefined : d.tasks[t.after];
  return dep ? ` (${dep.label} 다음)` : '';
};

/** 작업이 둘 이상 걸친 칸. 그림의 바탕색을 글자로 옮긴다 */
const ganttBusyText = (d: Gantt): string =>
  ganttBusy(d.periods, d.tasks)
    .flatMap((ks, c) =>
      ks.length > 1 ? [`${d.periods[c]}(${ks.map((k) => d.tasks[k]!.label).join(', ')})`] : [],
    )
    .join(', ');

type Grid = Extract<Diagram, { kind: 'grid' }>;

/** 머리 이름 뒤에 행위자와 부제를 괄호로 붙인다. 그림의 배지와 작은 글자를 글자로 옮긴다 */
const gridHead = (h: {
  title: string;
  actor?: Grid['columns'][number]['actor'];
  note?: string;
}) => {
  const tail = [h.actor ? GRID_ACTOR[h.actor].label : '', h.note ?? ''].filter(Boolean).join(', ');
  return tail ? `${h.title} (${tail})` : h.title;
};

/** 열마다 점이 찍힌 행을 모은다. 그림처럼 열 순서로 읽히게 열을 위에 둔다. 없는 자리를 가리킨 점은 lint가 막아서 뺀다 */
const gridOutline = (d: Grid): MindmapNode[] =>
  d.columns.map((c, k) => ({
    label: gridHead(c),
    children: d.marks
      .filter((m) => m.col === k && d.rows[m.row])
      .sort((a, b) => a.row - b.row)
      .map((m) => ({ label: `${d.rows[m.row]!.title}: ${m.label}`, cite: m.cite })),
  }));

type FlowStep = Extract<Diagram, { kind: 'flow' }>['steps'][number];

/** 조건 단계 아래에 붙는 두 분기. 예 분기는 다음 단계 번호로, 아니오 분기는 단계와 돌아갈 곳이나 끝으로 적는다 */
const branchArms = (
  s: FlowStep,
  k: number,
): { yes: string; no: string; noSteps: MindmapNode[]; end: string } | null => {
  if (!s.branch) return null;
  const b = s.branch;
  return {
    yes: `${b.yes ?? BRANCH_YES}: ${k + 2}단계로`,
    no: b.no ?? BRANCH_NO,
    noSteps: b.noSteps,
    end: b.rejoin ? `${k + 2}단계로 돌아감` : '끝',
  };
};

/** 흐름 단계 목록. 조건 단계는 그림의 모양 대신 글자로 조건임을 알리고 분기를 하위 목록으로 단다 */
function flowOutlineHtml(steps: FlowStep[], ctx: BlockHtmlContext): string {
  const at = (n: { cite?: Cite }) => (n.cite ? ` ${ctx.time(n.cite)}` : '');
  return `<ol>${steps
    .map((s, k) => {
      const arms = branchArms(s, k);
      if (!arms) return outlineHtml(s, ctx);
      const no = `${arms.noSteps.map((n) => `${ctx.escape(n.label)}${at(n)}`).join(' → ')} → ${ctx.escape(arms.end)}`;
      return `<li>${ctx.escape(s.label)} (${DECISION_NOTE})${at(s)}<ul><li>${ctx.escape(arms.yes)}</li><li>${ctx.escape(arms.no)}: ${no}</li></ul></li>`;
    })
    .join('')}</ol>`;
}

/** 그림과 스크립트 없이 읽히는 목록. aria는 그림의 aria-label이다 */
export function diagramParts(
  d: Diagram,
  aria: string,
  ctx: BlockHtmlContext,
): { svg: string; outline: string } {
  const opts: SvgOptions = { sec: ctx.sec, unit: ctx.unit, ...ctx.layout };
  const li = (n: MindmapNode) => outlineHtml(n, ctx);
  switch (d.kind) {
    case 'flow':
      return { svg: flowSvg(d.steps, opts, aria), outline: flowOutlineHtml(d.steps, ctx) };
    case 'cycle':
      return {
        svg: cycleSvg(d.steps, opts, aria),
        outline: `<ol>${d.steps.map(li).join('')}</ol>`,
      };
    case 'compare':
      return {
        svg: compareSvg(d.columns, opts, aria),
        outline: `<ul>${d.columns.map((c) => li({ label: c.title, children: c.items })).join('')}</ul>`,
      };
    case 'tree':
      return { svg: treeSvg(d.root, opts, aria), outline: `<ul>${li(d.root)}</ul>` };
    case 'timeline':
      return {
        svg: timelineSvg(d.events, opts, aria),
        outline: `<ol>${d.events
          .map(
            (e) =>
              `<li><b>${ctx.escape(e.when)}</b> ${ctx.escape(e.label)}${e.cite ? ` ${ctx.time(e.cite)}` : ''}</li>`,
          )
          .join('')}</ol>`,
      };
    case 'matrix': {
      const names = matrixCellNames(d);
      return {
        svg: matrixSvg(d.x, d.y, d.cells, opts, aria),
        outline: `<ul>${d.cells.map((c, k) => li({ label: names[k]!, children: c })).join('')}</ul>`,
      };
    }
    case 'causal':
      return {
        svg: causalSvg(d.inputs, d.center, d.outputs, opts, aria),
        outline: `<ul>${causalOutline(d).map(li).join('')}</ul>`,
      };
    case 'beforeAfter':
      return {
        svg: beforeAfterSvg(d.before, d.after, opts, aria),
        outline: `<ul>${li({ label: d.before.title ?? BEFORE, children: d.before.items })}${li({
          label: d.after.title ?? AFTER,
          children: d.after.items,
        })}</ul>`,
      };
    case 'hub':
      return {
        svg: hubSvg(d.center, d.satellites, opts, aria),
        outline: `<ul>${li(hubOutline(d))}</ul>`,
      };
    // 그림의 aria-label에 숫자와 설명을 실어야 role="img"일 때도 보조기기가 값을 읽는다
    case 'stat':
      return {
        svg: statSvg(d.value, d, opts, `${aria}: ${d.value} ${d.label}`),
        outline: `<p><b>${ctx.escape(d.value)}</b> ${ctx.escape(d.label)}${d.cite ? ` ${ctx.time(d.cite)}` : ''}</p>`,
      };
    case 'pickGrid':
      return {
        svg: pickGridSvg(
          d.cells,
          opts,
          `${aria}: ${d.cells
            .filter((c) => c.picked)
            .map((c) => c.label)
            .join(', ')} ${PICKED}`,
        ),
        outline: `<ul>${pickOutline(d).map(li).join('')}</ul>`,
      };
    // 줄은 그림의 위치 대신 단계 앞 글자로 알린다
    case 'swimlane':
      return {
        svg: swimlaneSvg(d.lanes, d.steps, opts, aria),
        outline: `<ol>${d.steps
          .map(
            (s) =>
              `<li><b>${ctx.escape(laneOf(d, s))}</b> ${ctx.escape(s.label)}${s.cite ? ` ${ctx.time(s.cite)}` : ''}</li>`,
          )
          .join('')}</ol>`,
      };
    // 막대 위치와 겹친 칸의 바탕색은 기간 글자와 동시 진행 줄로 옮긴다
    case 'gantt': {
      const busy = ganttBusyText(d);
      return {
        svg: ganttSvg(d.periods, d.tasks, opts, aria),
        outline: `<ol>${d.tasks
          .map(
            (t) =>
              `<li><b>${ctx.escape(ganttRange(d.periods, t))}</b> ${ctx.escape(t.label)}${ctx.escape(ganttAfter(d, t))}${t.cite ? ` ${ctx.time(t.cite)}` : ''}</li>`,
          )
          .join('')}</ol>${busy ? `<p>${GANTT_BUSY}: ${ctx.escape(busy)}</p>` : ''}`,
      };
    }
    case 'fishbone':
      return {
        svg: fishboneSvg(d.effect, d.causes, opts, aria),
        outline: `<ul>${li(fishboneOutline(d))}</ul>`,
      };
    case 'treemap':
      return {
        svg: treemapSvg(d.items, d.unit, opts, aria),
        outline: `<ul>${treemapOutline(d).map(li).join('')}</ul>`,
      };
    case 'sankey':
      return {
        svg: sankeySvg(d.nodes, d.links, d.unit, opts, aria),
        outline: `<ul>${sankeyRows(d)
          .map((r) => `<li>${ctx.escape(`${r.from} → ${r.to}`)} <b>${ctx.escape(r.value)}</b></li>`)
          .join('')}</ul>`,
      };
    // 배지와 부제는 머리 뒤 괄호로, 점 위치는 열 아래 행 이름으로 옮긴다
    case 'grid':
      return {
        svg: gridSvg(d.columns, d.rows, d.marks, opts, aria),
        outline: `<ul>${gridOutline(d).map(li).join('')}</ul>`,
      };
    default: {
      const never: never = d;
      throw new Error(`알 수 없는 도식: ${String(never)}`);
    }
  }
}

/** 대섹션 도식. title은 그림의 aria-label에 붙는 대섹션 제목이다 */
export function sectionDiagramHtml(d: Diagram, title: string, ctx: BlockHtmlContext): string {
  const { svg, outline } = diagramParts(d, `${title} ${DIAGRAM_LABEL[d.kind]}`, ctx);
  return diagramFigure(svg, outline, d.caption ? ctx.escape(d.caption) : undefined);
}

/** 마크다운에는 그림 대신 목록이나 표로 옮긴다. 순서가 있는 흐름과 순환, 타임라인은 번호를 단다 */
export function sectionDiagramMd(d: Diagram, ctx: BlockMdContext): string[] {
  const head = d.caption ? [`*${DIAGRAM_LABEL[d.kind]}: ${mdInline(d.caption)}*`, ''] : [];
  const at = (n: { cite?: Cite }) => (n.cite ? ` ${ctx.time(n.cite)}` : '');
  const step = (n: MindmapNode, k: number) => `${k + 1}. ${mdInline(n.label)}${at(n)}`;
  switch (d.kind) {
    case 'flow':
      return [
        ...head,
        ...d.steps.flatMap((s, k) => {
          const arms = branchArms(s, k);
          if (!arms) return [step(s, k)];
          const no = arms.noSteps.map((n) => `${mdInline(n.label)}${at(n)}`).join(' → ');
          return [
            `${k + 1}. ${mdInline(s.label)} (${DECISION_NOTE})${at(s)}`,
            `   - ${mdInline(arms.yes)}`,
            `   - ${mdInline(arms.no)}: ${no} → ${arms.end}`,
          ];
        }),
        '',
      ];
    case 'cycle':
      return [...head, ...d.steps.map(step), ''];
    case 'compare':
      return [
        ...head,
        ...d.columns.flatMap((c) => outlineMd({ label: c.title, children: c.items }, ctx)),
        '',
      ];
    case 'tree':
      return [...head, ...outlineMd(d.root, ctx), ''];
    case 'timeline':
      return [
        ...head,
        ...d.events.map((e, k) => `${k + 1}. **${mdInline(e.when)}** ${mdInline(e.label)}${at(e)}`),
        '',
      ];
    case 'matrix': {
      // 칸 안 여러 노드는 표 한 칸에 쉼표로 잇는다. mdInline이 |를 이스케이프해서 표가 안 깨진다
      const cell = (k: number) =>
        d.cells[k]!.map((n) => `${mdInline(n.label)}${at(n)}`).join(', ') || ' ';
      return [
        ...head,
        `| | ${mdInline(d.x.low)} | ${mdInline(d.x.high)} |`,
        '| --- | --- | --- |',
        `| ${mdInline(d.y.high)} | ${cell(0)} | ${cell(1)} |`,
        `| ${mdInline(d.y.low)} | ${cell(2)} | ${cell(3)} |`,
        '',
      ];
    }
    case 'causal':
      return [...head, ...causalOutline(d).flatMap((n) => outlineMd(n, ctx)), ''];
    case 'beforeAfter':
      return [
        ...head,
        ...outlineMd({ label: d.before.title ?? BEFORE, children: d.before.items }, ctx),
        ...outlineMd({ label: d.after.title ?? AFTER, children: d.after.items }, ctx),
        '',
      ];
    case 'hub':
      return [...head, ...outlineMd(hubOutline(d), ctx), ''];
    case 'stat':
      return [...head, `**${mdInline(d.value)}** ${mdInline(d.label)}${at(d)}`, ''];
    case 'pickGrid':
      return [...head, ...pickOutline(d).flatMap((n) => outlineMd(n, ctx)), ''];
    case 'swimlane':
      return [
        ...head,
        ...d.steps.map(
          (s, k) => `${k + 1}. **${mdInline(laneOf(d, s))}** ${mdInline(s.label)}${at(s)}`,
        ),
        '',
      ];
    case 'gantt': {
      const busy = ganttBusyText(d);
      return [
        ...head,
        ...d.tasks.map(
          (t, k) =>
            `${k + 1}. **${mdInline(ganttRange(d.periods, t))}** ${mdInline(t.label + ganttAfter(d, t))}${at(t)}`,
        ),
        ...(busy ? ['', `${GANTT_BUSY}: ${mdInline(busy)}`] : []),
        '',
      ];
    }
    case 'fishbone':
      return [...head, ...outlineMd(fishboneOutline(d), ctx), ''];
    case 'treemap':
      return [...head, ...treemapOutline(d).flatMap((n) => outlineMd(n, ctx)), ''];
    case 'sankey':
      return [
        ...head,
        '| 출발 | 도착 | 양 |',
        '| --- | --- | --- |',
        ...sankeyRows(d).map(
          (r) => `| ${mdInline(r.from)} | ${mdInline(r.to)} | ${mdInline(r.value)} |`,
        ),
        '',
      ];
    case 'grid': {
      // 같은 칸에 점이 둘이면 lint가 막지만 들어오면 쉼표로 잇는다. mdInline이 |를 이스케이프해서 표가 안 깨진다
      const cell = (r: number, c: number) =>
        d.marks
          .filter((m) => m.row === r && m.col === c)
          .map((m) => `● ${mdInline(m.label)}${at(m)}`)
          .join(', ') || ' ';
      return [
        ...head,
        `| | ${d.columns.map((c) => mdInline(gridHead(c))).join(' | ')} |`,
        `| --- |${' --- |'.repeat(d.columns.length)}`,
        ...d.rows.map(
          (r, k) =>
            `| ${mdInline(gridHead(r))} | ${d.columns.map((_, c) => cell(k, c)).join(' | ')} |`,
        ),
        '',
      ];
    }
    default: {
      const never: never = d;
      throw new Error(`알 수 없는 도식: ${String(never)}`);
    }
  }
}

// 댓글과 자막 인용은 남이 쓴 글이라 마크다운 문법으로 읽히면 링크나 HTML이 끼어든다. 문법 글자를 무력화한다
// `~`는 '1~2개와 3~4개'가 취소선으로 바뀌어서 함께 막는다
// 맨 URL은 보이는 글자가 곧 목적지라 숨은 링크가 아니므로 두고 링크 문법과 HTML만 막는다
const mdVerbatim = (text: string) => text.replace(/[\\`*_[\]<>#|&~]/g, (ch) => `\\${ch}`);

// 한 줄로 쓰는 칸에 개행이 섞이면 목록이나 인용 밖으로 빠져나간다. HTML도 이 칸들의 개행을 공백으로 접어 보여준다
export const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

// 줄 첫머리의 `-`, `+`, `1.`, `1)`은 뒤에 공백이 오거나 줄이 끝나면 목록으로, `---`와 `===`는 구분선이나 제목 밑줄로 읽힌다
// HTML은 평문으로 보여줘서 맞춘다. `-5도`나 `3.5배`는 문법이 아니라서 그대로 둔다
const lineHead = (text: string) =>
  text
    .replace(/^([-+])(?=\s|$|-)/, '\\$1')
    .replace(/^(=+)(?=[ \t]*$)/, '\\$1')
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2');

// 제목, 라벨, 이름 칸도 자막과 댓글에서 나온 값이다. lint가 `**`를 막는 칸이라 문법 글자를 전부 이스케이프해도 잃는 서식이 없다
export const mdInline = (text: string) => lineHead(mdVerbatim(oneLine(text)));

// 본문 칸도 자막에서 나온 글이라 링크나 HTML, 줄 머리 문법이 끼어들 수 있다. HTML 쪽처럼 굵게만 살린다
// 개행은 굵게를 가른 뒤에 접는다. 먼저 접으면 줄을 넘는 `**`가 마크다운에서만 굵게가 된다
const mdBody = (text: string) =>
  lineHead(
    oneLine(
      stripKeywords(text)
        .split(boldPattern())
        .map((part, k) => (k % 2 ? `**${mdVerbatim(part)}**` : mdVerbatim(part)))
        .join(''),
    ),
  );

// 인용 원문은 줄을 살리므로 줄마다 첫머리를 막는다. 마크다운은 홑 `\r`도 줄 끝으로 읽어서 같이 가른다
// 앞 공백이 4칸이면 코드 블록이 되고 뒤 공백은 `===` 밑줄 판정을 가려서 양끝을 걷는다
const quoteLines = (text: string) =>
  text.split(/\r\n|\r|\n/).map((l) => `> ${lineHead(l.trim())}`.trimEnd());

function listMd(items: ListItem[], ctx: BlockMdContext, depth = 0): string[] {
  return items.flatMap((it) => [
    `${'  '.repeat(depth)}- ${mdBody(it.text)}${mdCite(it.cite, ctx)}`,
    ...(it.children ? listMd(it.children, ctx, depth + 1) : []),
  ]);
}

/** id는 블록마다 겹치지 않는 접두어다. 퀴즈 라디오 그룹 이름에 쓴다 */
export function blockHtml(block: Block, ctx: BlockHtmlContext, id = 'b'): string {
  switch (block.type) {
    case 'heading':
      return `<h3>${ctx.escape(block.text)}</h3>`;
    case 'text':
      return `<p>${htmlInline(block.text, ctx)}${htmlCite(block.cite, ctx)}</p>`;
    case 'list':
      return `${block.title ? `<h4>${ctx.escape(block.title)}</h4>` : ''}${listHtml(block.items, ctx)}`;
    case 'quote':
      return `<figure class="quote"><blockquote>${ctx.escape(block.text)}${ctx.cite(block.cite)}</blockquote>${
        block.translation ? `<p class="quote-tr">${htmlInline(block.translation, ctx)}</p>` : ''
      }${
        block.speaker || block.note
          ? `<figcaption>${block.speaker ? `<b>${ctx.escape(block.speaker)}</b>` : ''}${
              block.note ? `<span>${htmlInline(block.note, ctx)}</span>` : ''
            }</figcaption>`
          : ''
      }</figure>`;
    case 'timestamps':
      return `<ol class="ext-toc">${block.items
        .map(
          (it) =>
            `<li>${ctx.time(it.cite)}<div><b>${ctx.escape(it.title)}</b>${
              it.summary ? `<p>${htmlInline(it.summary, ctx)}</p>` : ''
            }</div></li>`,
        )
        .join('')}</ol>`;
    case 'actions':
      return `<ul class="actions">${block.items
        .map((it) => {
          const meta = [
            it.owner ? `<span>담당 ${ctx.escape(it.owner)}</span>` : '',
            it.due ? `<span>기한 ${ctx.escape(it.due)}</span>` : '',
          ].join('');
          return `<li><span class="box" aria-hidden="true"></span><div>${htmlInline(it.task, ctx)}${htmlCite(it.cite, ctx)}${
            meta ? `<small>${meta}</small>` : ''
          }</div></li>`;
        })
        .join('')}</ul>`;
    case 'qa':
      return `<dl class="qa">${block.items
        .map(
          (it) =>
            `<dt>${htmlInline(it.question, ctx)}</dt><dd>${htmlInline(it.answer, ctx)}${htmlCite(it.cite, ctx)}</dd>`,
        )
        .join('')}</dl>`;
    case 'flashcards':
      return `<div class="cards vs-cards">${block.cards
        .map(
          (c) =>
            `<details class="vs-card"><summary>${htmlInline(c.front, ctx)}</summary><div class="card-back">${htmlInline(c.back, ctx)}${htmlCite(c.cite, ctx)}</div></details>`,
        )
        .join('')}</div>`;
    case 'quiz':
      return `<ol class="quiz">${block.questions
        .map((q, k) => {
          const name = ctx.escape(`${id}-q${k}`);
          const choices = q.choices
            .map(
              (c, ci) =>
                `<label class="quiz-choice"><input type="radio" name="${name}" value="${ci}"> <span>${htmlInline(c, ctx)}</span></label>`,
            )
            .join('');
          const right = q.choices[q.answer] ?? '';
          return `<li><fieldset class="quiz-q" data-answer="${q.answer}"><legend>${htmlInline(q.question, ctx)}</legend>${choices}<button type="button" class="quiz-check">정답 확인</button><p class="quiz-result" role="status" aria-live="polite"></p><div class="quiz-exp" hidden><p><b>정답 ${q.answer + 1}번</b> ${htmlInline(right, ctx)}</p><p>${htmlInline(q.explanation, ctx)}${htmlCite(q.cite, ctx)}</p></div></fieldset></li>`;
        })
        .join('')}</ol>`;
    case 'mindmap':
      return diagramFigure(
        treeSvg(block.root, { sec: ctx.sec, unit: ctx.unit }, `${block.root.label} 마인드맵`),
        `<ul>${outlineHtml(block.root, ctx)}</ul>`,
      );
    case 'figure': {
      const { svg, outline } = diagramParts(
        block.diagram,
        `${block.title} ${DIAGRAM_LABEL[block.diagram.kind]}`,
        ctx,
      );
      const caption = block.diagram.caption ? ctx.escape(block.diagram.caption) : undefined;
      return `<article class="fig-card"><h3>${ctx.escape(block.title)}</h3>${diagramFigure(svg, outline, caption)}<p class="fig-exp">${htmlInline(block.explanation, ctx)}${ctx.cite(block.cite)}</p></article>`;
    }
    case 'comments': {
      const groups = block.groups
        .map((g) => {
          const pct =
            block.total > 0 ? Math.min(100, Math.round((g.count / block.total) * 100)) : 0;
          const examples = g.examples.length
            ? `<ul class="cm-ex">${g.examples.map((x) => `<li><q>${ctx.escape(x.text)}</q></li>`).join('')}</ul>`
            : '';
          return `<li class="cm-group cm-${g.tone}"><div class="cm-head"><b>${ctx.escape(g.title)}</b><span class="cm-tone">${TONE_LABEL[g.tone]}</span><span class="cm-count">${g.count}개</span></div><div class="cm-bar" aria-hidden="true"><i style="width:${pct}%"></i></div><p>${htmlInline(g.summary, ctx)}</p>${examples}</li>`;
        })
        .join('');
      return `<div class="comments"><p class="cm-overview">${htmlInline(block.overview, ctx)}</p><p class="cm-meta">분석한 댓글 ${block.total}개</p><ul class="cm-groups">${groups}</ul></div>`;
    }
    default: {
      const never: never = block;
      throw new Error(`모르는 블록: ${JSON.stringify(never)}`);
    }
  }
}

export function blockMarkdown(block: Block, ctx: BlockMdContext): string[] {
  switch (block.type) {
    case 'heading':
      return [`## ${mdInline(block.text)}`, ''];
    case 'text':
      return [`${mdBody(block.text)}${mdCite(block.cite, ctx)}`, ''];
    case 'list':
      return [
        ...(block.title ? [`**${mdInline(block.title)}**`, ''] : []),
        ...listMd(block.items, ctx),
        '',
      ];
    case 'quote': {
      const by = [
        block.speaker ? `— ${mdInline(block.speaker)}` : '',
        block.note ? mdBody(block.note) : '',
      ]
        .filter(Boolean)
        .join(', ');
      const text = quoteLines(mdVerbatim(block.text));
      text[text.length - 1] += ctx.cite(block.cite);
      return [
        ...text,
        ...(block.translation ? ['>', ...quoteLines(mdBody(block.translation))] : []),
        ...(by ? ['>', ...quoteLines(by)] : []),
        '',
      ];
    }
    case 'timestamps':
      return [
        ...block.items.map(
          (it) =>
            `- ${ctx.time(it.cite)} **${mdInline(it.title)}**${it.summary ? ` ${mdBody(it.summary)}` : ''}`,
        ),
        '',
      ];
    case 'actions':
      return [
        ...block.items.map((it) => {
          const meta = [
            it.owner ? `담당 ${mdInline(it.owner)}` : '',
            it.due ? `기한 ${mdInline(it.due)}` : '',
          ]
            .filter(Boolean)
            .join(', ');
          return `- [ ] ${mdBody(it.task)}${meta ? ` (${meta})` : ''}${mdCite(it.cite, ctx)}`;
        }),
        '',
      ];
    case 'qa':
      return block.items.flatMap((it) => [
        `**Q. ${mdBody(it.question)}**`,
        '',
        `${mdBody(it.answer)}${mdCite(it.cite, ctx)}`,
        '',
      ]);
    case 'flashcards':
      return [
        ...block.cards.flatMap((c) => [
          `- Q. ${mdBody(c.front)}`,
          `  - A. ${mdBody(c.back)}${mdCite(c.cite, ctx)}`,
        ]),
        '',
      ];
    case 'quiz':
      return block.questions.flatMap((q, k) => [
        `**${k + 1}. ${mdBody(q.question)}**`,
        '',
        ...q.choices.map((c, ci) => `- (${ci + 1}) ${mdBody(c)}`),
        '',
        `> 정답 (${q.answer + 1}) ${mdBody(q.choices[q.answer] ?? '')}. ${mdBody(q.explanation)}${mdCite(q.cite, ctx)}`,
        '',
      ]);
    case 'mindmap':
      return [...outlineMd(block.root, ctx), ''];
    case 'figure':
      return [
        `### ${mdInline(block.title)}`,
        '',
        ...sectionDiagramMd(block.diagram, ctx),
        `${mdBody(block.explanation)}${ctx.cite(block.cite)}`,
        '',
      ];
    case 'comments':
      return [
        mdBody(block.overview),
        '',
        `분석한 댓글 ${block.total}개`,
        '',
        ...block.groups.flatMap((g) => [
          `**${mdInline(g.title)}** (${TONE_LABEL[g.tone]}, ${g.count}개)`,
          '',
          mdBody(g.summary),
          '',
          ...g.examples.flatMap((x) => [...quoteLines(mdVerbatim(x.text)), '']),
        ]),
      ];
    default: {
      const never: never = block;
      throw new Error(`모르는 블록: ${JSON.stringify(never)}`);
    }
  }
}

/** 탭 id와 패널 id. 키에 들어가는 글자(영숫자, -, .)는 id에 그대로 써도 된다 */
export const extensionPanelId = (ext: Pick<Extension, 'template' | 'lang'>) =>
  `ext-${extensionKey(ext)}`;

export function extensionHtml(ext: Extension, ctx: BlockHtmlContext): string {
  const id = extensionPanelId(ext);
  return `<section class="ext" id="${ctx.escape(id)}" role="tabpanel" aria-labelledby="tab-${ctx.escape(id)}" lang="${ctx.escape(ext.lang)}" tabindex="0" hidden><h2>${ctx.escape(ext.title)}</h2>${ext.blocks
    .map((b, bi) => blockHtml(b, ctx, `${id}-b${bi}`))
    .join('')}</section>`;
}
