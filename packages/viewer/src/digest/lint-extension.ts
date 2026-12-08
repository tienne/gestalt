import {
  extensionKey,
  type Block,
  type Extension,
  type ListItem,
  type MindmapNode,
} from './blocks.js';
import { checkSourceQuote, locateCite, normalizeQuote } from './lint-cite.js';
import { citeTranscript, type SlideContext } from './slides.js';
import type { DigestIssue } from './lint.js';
import { boldPattern, keywordPattern, type Cite, type Diagram, type Transcript } from './schema.js';
import { statValueFits } from './svg.js';
import { cleanSum, sankeyColumns, sankeyNodeValue, treemapValue } from './svg-extended.js';
import type { DigestTemplate } from './templates.js';

/**
 * 확장 리포트의 문자열 한 칸.
 * title은 탭과 소제목처럼 이름으로 쓰여 본문 윤문에서 빠진다. 그림 안 글자는 prose.ts가 라벨로 따로 모은다. verbatim은 대사나 댓글 원문이라 손대지 않는다
 */
export interface ExtensionText {
  path: string;
  text: string;
  role: 'title' | 'body' | 'verbatim';
}

export interface ExtensionCite {
  path: string;
  cite: Cite;
  primaryOnly?: boolean;
}

export interface ExtensionLintOptions {
  slides?: SlideContext['slides'];
  /** 아는 템플릿. 있으면 템플릿에 없는 블록 타입과 모르는 템플릿을 경고한다 */
  templates?: ReadonlyMap<string, Pick<DigestTemplate, 'id' | 'blocks'>>;
  /**
   * comments.json의 id → 본문. 있으면 댓글 예시를 대조한다.
   * null은 찾아봤는데 없다는 뜻이라 댓글 블록이 있으면 오류다. 안 주면 대조를 건너뛴다
   */
  comments?: ReadonlyMap<string, string> | null;
  /** 댓글 본문 불일치를 오류로 올린다. 저장을 막아야 하는 merge만 켠다 */
  strictVerbatim?: boolean;
}

/** 마인드맵 상한. 루트가 0단이다. 이보다 크면 한 화면에 안 들어온다 */
export const MINDMAP_MAX_DEPTH = 3;
export const MINDMAP_MAX_NODES = 60;

function* walkList(
  items: ListItem[],
  prefix: string,
  depth = 0,
): Generator<{ item: ListItem; path: string; depth: number }> {
  for (const [k, item] of items.entries()) {
    const path = `${prefix}.${k}`;
    yield { item, path, depth };
    if (item.children) yield* walkList(item.children, `${path}.children`, depth + 1);
  }
}

export function* walkMindmap(
  node: MindmapNode,
  path: string,
  depth = 0,
): Generator<{ node: MindmapNode; path: string; depth: number }> {
  yield { node, path, depth };
  for (const [k, child] of (node.children ?? []).entries()) {
    yield* walkMindmap(child, `${path}.children.${k}`, depth + 1);
  }
}

/** 도식에서 라벨 칸을 경로와 함께 돈다. 열 제목과 축 이름, 시점 글자는 출처가 없어서 cite도 없다 */
export function* walkDiagram(
  d: Diagram,
  prefix: string,
): Generator<{ label: string; cite?: Cite; path: string; labelPath: string }> {
  const node = (n: { label: string; cite?: Cite }, path: string) => ({
    label: n.label,
    cite: n.cite,
    path,
    labelPath: `${path}.label`,
  });
  switch (d.kind) {
    case 'flow':
      for (const [k, step] of d.steps.entries()) {
        const sp = `${prefix}.steps.${k}`;
        yield node(step, sp);
        const b = step.branch;
        if (!b) continue;
        const bp = `${sp}.branch`;
        if (b.yes) yield { label: b.yes, path: bp, labelPath: `${bp}.yes` };
        if (b.no) yield { label: b.no, path: bp, labelPath: `${bp}.no` };
        for (const [j, n] of b.noSteps.entries()) yield node(n, `${bp}.noSteps.${j}`);
      }
      return;
    case 'cycle':
      for (const [k, step] of d.steps.entries()) yield node(step, `${prefix}.steps.${k}`);
      return;
    case 'compare':
      for (const [c, col] of d.columns.entries()) {
        const cp = `${prefix}.columns.${c}`;
        yield { label: col.title, path: cp, labelPath: `${cp}.title` };
        for (const [k, item] of col.items.entries()) yield node(item, `${cp}.items.${k}`);
      }
      return;
    case 'tree':
      for (const w of walkMindmap(d.root, `${prefix}.root`)) yield node(w.node, w.path);
      return;
    case 'timeline':
      for (const [k, ev] of d.events.entries()) {
        const ep = `${prefix}.events.${k}`;
        yield { label: ev.when, path: ep, labelPath: `${ep}.when` };
        yield node(ev, ep);
      }
      return;
    case 'matrix':
      for (const axis of ['x', 'y'] as const) {
        for (const end of ['low', 'high'] as const) {
          const ap = `${prefix}.${axis}.${end}`;
          yield { label: d[axis][end], path: ap, labelPath: ap };
        }
      }
      for (const [c, cell] of d.cells.entries()) {
        for (const [k, item] of cell.entries()) yield node(item, `${prefix}.cells.${c}.${k}`);
      }
      return;
    case 'causal':
      for (const [k, n] of d.inputs.entries()) yield node(n, `${prefix}.inputs.${k}`);
      yield node(d.center, `${prefix}.center`);
      for (const [k, n] of d.outputs.entries()) yield node(n, `${prefix}.outputs.${k}`);
      return;
    case 'beforeAfter':
      for (const side of ['before', 'after'] as const) {
        const sp = `${prefix}.${side}`;
        const { title, items } = d[side];
        if (title) yield { label: title, path: sp, labelPath: `${sp}.title` };
        for (const [k, item] of items.entries()) yield node(item, `${sp}.items.${k}`);
      }
      return;
    case 'hub':
      yield node(d.center, `${prefix}.center`);
      for (const [k, n] of d.satellites.entries()) yield node(n, `${prefix}.satellites.${k}`);
      return;
    case 'stat':
      // value에 출처가 따로 없어서 cite는 label 쪽 하나만 싣는다
      yield { label: d.value, path: prefix, labelPath: `${prefix}.value` };
      yield node(d, prefix);
      return;
    case 'pickGrid':
      for (const [k, c] of d.cells.entries()) yield node(c, `${prefix}.cells.${k}`);
      return;
    case 'swimlane':
      for (const [k, lane] of d.lanes.entries()) {
        yield { label: lane, path: `${prefix}.lanes`, labelPath: `${prefix}.lanes.${k}` };
      }
      for (const [k, s] of d.steps.entries()) yield node(s, `${prefix}.steps.${k}`);
      return;
    case 'gantt':
      for (const [k, p] of d.periods.entries()) {
        yield { label: p, path: `${prefix}.periods`, labelPath: `${prefix}.periods.${k}` };
      }
      for (const [k, t] of d.tasks.entries()) yield node(t, `${prefix}.tasks.${k}`);
      return;
    case 'fishbone':
      yield node(d.effect, `${prefix}.effect`);
      for (const [c, cause] of d.causes.entries()) {
        const cp = `${prefix}.causes.${c}`;
        yield { label: cause.title, path: cp, labelPath: `${cp}.title` };
        for (const [k, item] of cause.items.entries()) yield node(item, `${cp}.items.${k}`);
      }
      return;
    case 'treemap':
      for (const [k, it] of d.items.entries()) {
        const ip = `${prefix}.items.${k}`;
        yield node(it, ip);
        for (const [j, c] of (it.children ?? []).entries()) yield node(c, `${ip}.children.${j}`);
      }
      return;
    case 'sankey':
      for (const [k, n] of d.nodes.entries()) yield node(n, `${prefix}.nodes.${k}`);
      return;
    case 'grid':
      for (const side of ['columns', 'rows'] as const) {
        for (const [k, h] of d[side].entries()) {
          const hp = `${prefix}.${side}.${k}`;
          yield { label: h.title, path: hp, labelPath: `${hp}.title` };
          if (h.note) yield { label: h.note, path: hp, labelPath: `${hp}.note` };
        }
      }
      for (const [k, m] of d.marks.entries()) yield node(m, `${prefix}.marks.${k}`);
      return;
    default: {
      const never: never = d;
      throw new Error(`알 수 없는 도식: ${String(never)}`);
    }
  }
}

/** 블록 하나에서 글자와 출처를 경로와 함께 뽑는다. lint와 윤문이 같은 경로를 쓴다 */
export function blockFields(
  block: Block,
  p: string,
): { texts: ExtensionText[]; cites: ExtensionCite[] } {
  const texts: ExtensionText[] = [];
  const cites: ExtensionCite[] = [];
  const cite = (path: string, c: Cite | undefined, primaryOnly = false) => {
    if (c) cites.push({ path, cite: c, primaryOnly });
  };
  switch (block.type) {
    case 'heading':
      texts.push({ path: `${p}.text`, text: block.text, role: 'title' });
      break;
    case 'text':
      texts.push({ path: `${p}.text`, text: block.text, role: 'body' });
      cite(`${p}.cite`, block.cite);
      break;
    case 'list':
      if (block.title) texts.push({ path: `${p}.title`, text: block.title, role: 'title' });
      for (const { item, path } of walkList(block.items, `${p}.items`)) {
        texts.push({ path: `${path}.text`, text: item.text, role: 'body' });
        cite(`${path}.cite`, item.cite);
      }
      break;
    case 'quote':
      texts.push({ path: `${p}.text`, text: block.text, role: 'verbatim' });
      if (block.translation) {
        texts.push({ path: `${p}.translation`, text: block.translation, role: 'body' });
      }
      if (block.speaker) texts.push({ path: `${p}.speaker`, text: block.speaker, role: 'title' });
      if (block.note) texts.push({ path: `${p}.note`, text: block.note, role: 'body' });
      cite(`${p}.cite`, block.cite);
      break;
    case 'timestamps':
      block.items.forEach((it, k) => {
        texts.push({ path: `${p}.items.${k}.title`, text: it.title, role: 'title' });
        if (it.summary) {
          texts.push({ path: `${p}.items.${k}.summary`, text: it.summary, role: 'body' });
        }
        cite(`${p}.items.${k}.cite`, it.cite);
      });
      break;
    case 'actions':
      block.items.forEach((it, k) => {
        texts.push({ path: `${p}.items.${k}.task`, text: it.task, role: 'body' });
        if (it.owner) texts.push({ path: `${p}.items.${k}.owner`, text: it.owner, role: 'title' });
        if (it.due) texts.push({ path: `${p}.items.${k}.due`, text: it.due, role: 'title' });
        cite(`${p}.items.${k}.cite`, it.cite);
      });
      break;
    case 'qa':
      block.items.forEach((it, k) => {
        texts.push({ path: `${p}.items.${k}.question`, text: it.question, role: 'body' });
        texts.push({ path: `${p}.items.${k}.answer`, text: it.answer, role: 'body' });
        cite(`${p}.items.${k}.cite`, it.cite);
      });
      break;
    case 'flashcards':
      block.cards.forEach((it, k) => {
        texts.push({ path: `${p}.cards.${k}.front`, text: it.front, role: 'body' });
        texts.push({ path: `${p}.cards.${k}.back`, text: it.back, role: 'body' });
        cite(`${p}.cards.${k}.cite`, it.cite);
      });
      break;
    case 'quiz':
      block.questions.forEach((it, k) => {
        const q = `${p}.questions.${k}`;
        texts.push({ path: `${q}.question`, text: it.question, role: 'body' });
        it.choices.forEach((c, ci) => {
          texts.push({ path: `${q}.choices.${ci}`, text: c, role: 'body' });
        });
        texts.push({ path: `${q}.explanation`, text: it.explanation, role: 'body' });
        cite(`${q}.cite`, it.cite);
      });
      break;
    case 'mindmap':
      // 라벨은 그림 안 글자라 굵게를 못 그린다. 이름 칸으로 둔다
      for (const { node, path } of walkMindmap(block.root, `${p}.root`)) {
        texts.push({ path: `${path}.label`, text: node.label, role: 'title' });
        cite(`${path}.cite`, node.cite, true);
      }
      break;
    case 'figure':
      texts.push({ path: `${p}.title`, text: block.title, role: 'title' });
      if (block.diagram.caption) {
        texts.push({ path: `${p}.diagram.caption`, text: block.diagram.caption, role: 'title' });
      }
      // 도식 라벨도 그림 안 글자라 마인드맵처럼 이름 칸으로 둔다
      for (const node of walkDiagram(block.diagram, `${p}.diagram`)) {
        texts.push({ path: node.labelPath, text: node.label, role: 'title' });
        if (node.cite) cite(`${node.path}.cite`, node.cite, true);
      }
      texts.push({ path: `${p}.explanation`, text: block.explanation, role: 'body' });
      cite(`${p}.cite`, block.cite);
      break;
    case 'comments':
      texts.push({ path: `${p}.overview`, text: block.overview, role: 'body' });
      block.groups.forEach((g, k) => {
        const gp = `${p}.groups.${k}`;
        texts.push({ path: `${gp}.title`, text: g.title, role: 'title' });
        texts.push({ path: `${gp}.summary`, text: g.summary, role: 'body' });
        g.examples.forEach((ex, ei) => {
          texts.push({ path: `${gp}.examples.${ei}.text`, text: ex.text, role: 'verbatim' });
        });
      });
      break;
    default: {
      const never: never = block;
      throw new Error(`모르는 블록: ${JSON.stringify(never)}`);
    }
  }
  return { texts, cites };
}

export function extensionFields(ext: Extension, p: string) {
  const texts: ExtensionText[] = [{ path: `${p}.title`, text: ext.title, role: 'title' }];
  const cites: ExtensionCite[] = [];
  ext.blocks.forEach((block, bi) => {
    const f = blockFields(block, `${p}.blocks.${bi}`);
    texts.push(...f.texts);
    cites.push(...f.cites);
  });
  return { texts, cites };
}

function checkListDepth(ext: Extension, p: string, issues: DigestIssue[]): void {
  ext.blocks.forEach((block, bi) => {
    if (block.type !== 'list') return;
    for (const { item, path, depth } of walkList(block.items, `${p}.blocks.${bi}.items`)) {
      if (depth === 1 && item.children && item.children.length > 0) {
        issues.push({
          path: `${path}.children`,
          severity: 'error',
          code: 'LIST_DEPTH',
          message: '목록은 2단까지다',
        });
      }
    }
  });
}

/**
 * 확장 리포트는 키워드 목록이 없어서 키워드 마커를 받지 않는다. 이름 칸에는 굵게도 안 받는다.
 * 원문 칸은 대사를 그대로 옮긴 것이라 마커가 끼면 원문이 아니게 된다
 */
function checkMarkers(texts: ExtensionText[], issues: DigestIssue[]): void {
  for (const t of texts) {
    if (keywordPattern().test(t.text)) {
      issues.push({
        path: t.path,
        severity: 'error',
        code: 'EXTENSION_KEYWORD',
        message: '확장 리포트에는 키워드 마커({{kw:}})를 쓰지 않는다',
      });
    } else if (t.role !== 'body' && boldPattern().test(t.text)) {
      issues.push({
        path: t.path,
        severity: 'error',
        code: t.role === 'title' ? 'TITLE_MARKER' : 'VERBATIM_MARKER',
        message:
          t.role === 'title'
            ? '제목에는 굵게(**)를 쓰지 않는다'
            : '원문 칸에는 굵게(**)를 쓰지 않는다',
      });
    }
  }
}

function checkCites(
  cites: ExtensionCite[],
  transcript: Transcript,
  slides: ExtensionLintOptions['slides'],
  issues: DigestIssue[],
): void {
  for (const { path, cite, primaryOnly } of cites) {
    locateCite(cite, path, transcript, slides, !primaryOnly, issues);
    if (cite.key < cite.from || cite.key > cite.to) {
      issues.push({
        path: `${path}.key`,
        severity: 'error',
        code: 'KEY_OUT_OF_RANGE',
        message: `key(${cite.key})가 ${cite.from}~${cite.to}번 문장 밖이다`,
      });
    }
  }
}

/** 자막 오인식을 바로잡은 인용도 있어서 영상 인용은 경고로 남긴다 */
function checkQuotes(
  ext: Extension,
  p: string,
  transcript: Transcript,
  slides: ExtensionLintOptions['slides'],
  issues: DigestIssue[],
): void {
  ext.blocks.forEach((block, bi) => {
    if (block.type !== 'quote') return;
    const original = citeTranscript(block.cite, transcript, slides);
    if (!original || block.cite.to >= original.segments.length) return;
    checkSourceQuote(
      block.text,
      block.cite,
      original,
      `${p}.blocks.${bi}.text`,
      issues,
      block.cite.source ? 'error' : 'warning',
    );
  });
}

function checkQuiz(ext: Extension, p: string, issues: DigestIssue[]): void {
  ext.blocks.forEach((block, bi) => {
    if (block.type !== 'quiz') return;
    block.questions.forEach((q, k) => {
      if (q.answer >= q.choices.length) {
        issues.push({
          path: `${p}.blocks.${bi}.questions.${k}.answer`,
          severity: 'error',
          code: 'QUIZ_ANSWER_OUT_OF_RANGE',
          message: `answer(${q.answer})는 0~${q.choices.length - 1} 중 하나여야 한다`,
        });
      }
    });
  });
}

export interface TreeLimit {
  maxNodes: number;
  depthCode: string;
  sizeCode: string;
  /** 메시지에 쓰는 이름. topic은 조사까지 붙인 꼴이다 (마인드맵은, 도식 트리는) */
  name: string;
  topic: string;
}

/** 마인드맵과 대섹션 도식 트리가 같은 깊이 규칙을 쓴다. 노드 상한과 코드만 다르다 */
export function checkTree(
  root: MindmapNode,
  rootPath: string,
  limit: TreeLimit,
  issues: DigestIssue[],
): void {
  let count = 0;
  for (const { node, path, depth } of walkMindmap(root, rootPath)) {
    count += 1;
    if (depth === MINDMAP_MAX_DEPTH && node.children && node.children.length > 0) {
      issues.push({
        path: `${path}.children`,
        severity: 'error',
        code: limit.depthCode,
        message: `${limit.topic} 루트 아래 ${MINDMAP_MAX_DEPTH}단까지다`,
      });
    }
  }
  if (count > limit.maxNodes) {
    issues.push({
      path: rootPath,
      severity: 'error',
      code: limit.sizeCode,
      message: `${limit.name} 노드가 ${count}개다. ${limit.maxNodes}개까지 쓴다`,
    });
  }
}

/** 대섹션 도식의 트리는 마인드맵보다 작게 둔다. 본문 사이에 끼는 그림이라서다 */
export const DIAGRAM_TREE_MAX_NODES = 30;

const DIAGRAM_TREE_LIMIT: TreeLimit = {
  maxNodes: DIAGRAM_TREE_MAX_NODES,
  depthCode: 'DIAGRAM_DEPTH',
  sizeCode: 'DIAGRAM_SIZE',
  name: '도식 트리',
  topic: '도식 트리는',
};

/**
 * 스키마로는 못 잡는 도식 모양을 본다. 트리 깊이와 크기, 상자 하나만 남는 인과도와 빈 매트릭스, 빈 격자표,
 * 강조가 여럿인 허브, 길거나 출처 없는 핵심 수치, 고른 칸이 없거나 전부거나 많은 격자다.
 * 확장 리포트의 figure 블록도 같은 검사를 쓴다
 */
export function checkDiagramShape(d: Diagram, dp: string, issues: DigestIssue[]): void {
  if (d.kind === 'tree') checkTree(d.root, `${dp}.root`, DIAGRAM_TREE_LIMIT, issues);
  if (d.kind === 'causal' && d.inputs.length === 0 && d.outputs.length === 0) {
    issues.push({
      path: dp,
      severity: 'error',
      code: 'DIAGRAM_EMPTY',
      message:
        '인과도는 inputs와 outputs 중 하나는 채운다. 원인도 결과도 없으면 상자 하나만 남는다',
    });
  }
  if (d.kind === 'matrix' && d.cells.every((c) => c.length === 0)) {
    issues.push({
      path: `${dp}.cells`,
      severity: 'error',
      code: 'DIAGRAM_EMPTY',
      message: '매트릭스 네 칸이 다 비었다. 칸마다 노드를 0~4개 둔다',
    });
  }
  if (d.kind === 'hub') {
    const focused = d.satellites.flatMap((s, k) => (s.focus ? [k] : []));
    if (focused.length > 1) {
      issues.push({
        path: `${dp}.satellites.${focused[1]!}.focus`,
        severity: 'error',
        code: 'DIAGRAM_FOCUS_MULTI',
        message: `허브의 focus는 위성 하나에만 단다. 지금 ${focused.length}개다(${focused.join(', ')}번)`,
      });
    }
  }
  if (d.kind === 'flow') checkFlowBranches(d, dp, issues);
  if (d.kind === 'stat') checkStat(d, dp, issues);
  if (d.kind === 'pickGrid') checkPickGrid(d, dp, issues);
  if (d.kind === 'swimlane') checkSwimlane(d, dp, issues);
  if (d.kind === 'gantt') checkGantt(d, dp, issues);
  if (d.kind === 'treemap') checkTreemap(d, dp, issues);
  if (d.kind === 'sankey') checkSankey(d, dp, issues);
  if (d.kind === 'grid') checkGrid(d, dp, issues);
  if (d.kind === 'fishbone' && d.causes.every((c) => c.items.length === 0)) {
    issues.push({
      path: `${dp}.causes`,
      severity: 'warning',
      code: 'DIAGRAM_FISHBONE_BARE',
      message:
        '피시본 원인 뼈에 세부 원인(items)이 하나도 없다. 원인 이름만 늘어놓을 거면 hub나 compare가 더 맞는다',
    });
  }
}

/** 생키에 쓸 수 있는 열 수. 열이 이보다 많으면 띠가 길게 늘어져 어느 노드에서 왔는지 안 읽힌다 */
export const DIAGRAM_SANKEY_MAX_COLUMNS = 4;

function checkSankey(
  d: Extract<Diagram, { kind: 'sankey' }>,
  dp: string,
  issues: DigestIssue[],
): void {
  const n = d.nodes.length;
  const bad = new Set<number>();
  for (const [k, l] of d.links.entries()) {
    const lp = `${dp}.links.${k}`;
    // 범위 밖을 먼저 본다. {from:9, to:9}처럼 둘 다 없는 노드면 자기 순환보다 없는 노드가 먼저 고칠 일이다
    const missing = l.from >= n ? 'from' : l.to >= n ? 'to' : undefined;
    if (!missing && l.from !== l.to) continue;
    bad.add(k);
    issues.push({
      path: `${lp}.${missing ?? 'to'}`,
      severity: 'error',
      code: 'DIAGRAM_SANKEY_NODE',
      message: missing
        ? `없는 노드 ${l[missing]}번을 가리킨다. nodes가 ${n}개라 0~${n - 1}만 쓴다`
        : `흐름이 같은 노드(${l.from}번)로 돌아온다. from과 to는 다른 노드다`,
    });
  }
  const links = d.links.filter((_, k) => !bad.has(k));
  let overflowed = false;
  for (const [i, node] of d.nodes.entries()) {
    const sides = [links.filter((l) => l.to === i), links.filter((l) => l.from === i)];
    if (sides.every((ls) => Number.isFinite(ls.reduce((a, l) => a + l.value, 0)))) continue;
    overflowed = true;
    issues.push({
      path: `${dp}.nodes.${i}`,
      severity: 'error',
      code: 'DIAGRAM_VALUE_OVERFLOW',
      message: `"${node.label}"에 들고 나는 흐름을 더하니 숫자 범위를 넘는다. 원문 단위를 키워(예: 원 → 억 원) 값을 줄인다`,
    });
  }
  // 들어오는 흐름이 없는 노드부터 지워 나가서 끝까지 남는 노드가 있으면 순환이다
  const indeg = d.nodes.map((_, i) => links.filter((l) => l.to === i).length);
  const queue = indeg.flatMap((v, i) => (v === 0 ? [i] : []));
  let seen = 0;
  while (queue.length) {
    const i = queue.shift()!;
    seen += 1;
    for (const l of links) {
      if (l.from === i && --indeg[l.to]! === 0) queue.push(l.to);
    }
  }
  if (seen < n) {
    const loop = indeg.flatMap((v, i) => (v > 0 ? [d.nodes[i]!.label] : []));
    issues.push({
      path: `${dp}.links`,
      severity: 'error',
      code: 'DIAGRAM_SANKEY_CYCLE',
      message: `흐름이 돌아서 제자리로 온다(${loop.join(', ')}). 생키는 한 방향 흐름만 그린다. 되돌아오는 흐름은 cycle 도식으로 옮긴다`,
    });
    return;
  }
  const orphans = d.nodes.flatMap((_, i) =>
    links.some((l) => l.from === i || l.to === i) ? [] : [i],
  );
  if (orphans.length) {
    issues.push({
      path: `${dp}.nodes.${orphans[0]!}`,
      severity: 'warning',
      code: 'DIAGRAM_SANKEY_ORPHAN',
      message: `흐름이 하나도 안 닿는 노드가 있다(${orphans.map((i) => d.nodes[i]!.label).join(', ')}). 빼거나 흐름을 잇는다`,
    });
  }
  const colOf = sankeyColumns(n, links);
  // 노드 합이 이미 넘쳤으면 같은 원인이라 열 합은 한 번 더 알리지 않는다
  const colSums = new Map<number, number>();
  for (const [i, c] of colOf.entries()) {
    colSums.set(c, (colSums.get(c) ?? 0) + sankeyNodeValue(i, links));
  }
  const wideCol = [...colSums.entries()].find(([, v]) => !Number.isFinite(v));
  if (!overflowed && wideCol) {
    issues.push({
      path: `${dp}.links`,
      severity: 'error',
      code: 'DIAGRAM_VALUE_OVERFLOW',
      message: `${wideCol[0] + 1}열 노드의 흐름을 모두 더하니 숫자 범위를 넘는다. 원문 단위를 키워(예: 원 → 억 원) 값을 줄인다`,
    });
  }
  const cols = Math.max(0, ...colOf) + 1;
  if (cols > DIAGRAM_SANKEY_MAX_COLUMNS) {
    issues.push({
      path: `${dp}.links`,
      severity: 'warning',
      code: 'DIAGRAM_SANKEY_DEEP',
      message: `생키가 ${cols}열이다. ${DIAGRAM_SANKEY_MAX_COLUMNS}열까지 써야 띠가 읽힌다. 중간 단계를 합치거나 flow로 나눈다`,
    });
  }
}

/** 트리맵에 쓸 수 있는 칸 수. 이보다 많으면 칸이 작아져 글자가 거의 안 들어간다 */
export const DIAGRAM_TREEMAP_MAX_CELLS = 24;

function checkTreemap(
  d: Extract<Diagram, { kind: 'treemap' }>,
  dp: string,
  issues: DigestIssue[],
): void {
  let cells = 0;
  let overflowed = false;
  for (const [k, it] of d.items.entries()) {
    const kids = it.children ?? [];
    cells += Math.max(1, kids.length);
    if (!kids.length && it.value === undefined) {
      issues.push({
        path: `${dp}.items.${k}.value`,
        severity: 'error',
        code: 'DIAGRAM_TREEMAP_VALUE',
        message: `"${it.label}"에 value도 children도 없다. 면적을 정할 값이 없으니 원문 숫자를 value에 옮긴다`,
      });
    }
    const sum = cleanSum(kids.reduce((a, c) => a + c.value, 0));
    if (!Number.isFinite(sum)) {
      overflowed = true;
      issues.push({
        path: `${dp}.items.${k}.children`,
        severity: 'error',
        code: 'DIAGRAM_VALUE_OVERFLOW',
        message: `"${it.label}" 하위 값을 더하니 숫자 범위를 넘는다. 원문 단위를 키워(예: 원 → 억 원) 값을 줄인다`,
      });
    } else if (kids.length && it.value !== undefined) {
      if (Math.abs(sum - it.value) > Math.abs(it.value) * 0.01) {
        issues.push({
          path: `${dp}.items.${k}.value`,
          severity: 'warning',
          code: 'DIAGRAM_TREEMAP_SUM',
          message: `"${it.label}" value ${it.value}와 하위 합 ${sum}이 다르다. 나머지 항목이 빠졌으면 "기타"로 채우거나 value를 뺀다`,
        });
      }
    }
  }
  // 하위 합이 이미 넘쳤으면 같은 원인이라 전체 합은 한 번 더 알리지 않는다
  if (
    !overflowed &&
    !Number.isFinite(cleanSum(d.items.reduce((a, it) => a + treemapValue(it), 0)))
  ) {
    issues.push({
      path: `${dp}.items`,
      severity: 'error',
      code: 'DIAGRAM_VALUE_OVERFLOW',
      message:
        '트리맵 값을 모두 더하니 숫자 범위를 넘는다. 원문 단위를 키워(예: 원 → 억 원) 값을 줄인다',
    });
  }
  if (cells > DIAGRAM_TREEMAP_MAX_CELLS) {
    issues.push({
      path: `${dp}.items`,
      severity: 'error',
      code: 'DIAGRAM_SIZE',
      message: `트리맵 칸이 ${cells}개다. ${DIAGRAM_TREEMAP_MAX_CELLS}개까지 쓴다. 작은 항목은 "기타"로 묶는다`,
    });
  }
}

function checkGantt(
  d: Extract<Diagram, { kind: 'gantt' }>,
  dp: string,
  issues: DigestIssue[],
): void {
  const last = d.periods.length - 1;
  for (const [k, t] of d.tasks.entries()) {
    const tp = `${dp}.tasks.${k}`;
    if (t.end < t.start || t.end > last) {
      issues.push({
        path: `${tp}.end`,
        severity: 'error',
        code: 'DIAGRAM_GANTT_RANGE',
        message: `작업 기간이 칸을 벗어났다(start ${t.start}, end ${t.end}). periods가 ${d.periods.length}칸이라 0 <= start <= end <= ${last}로 쓴다`,
      });
    }
    if (t.after === undefined) continue;
    const dep = d.tasks[t.after];
    if (t.after >= k || !dep) {
      issues.push({
        path: `${tp}.after`,
        severity: 'error',
        code: 'DIAGRAM_GANTT_AFTER',
        message: `after ${t.after}번은 이 작업(${k}번)보다 앞에 적힌 작업만 가리킨다. 선행 작업을 위에 둔다`,
      });
    } else if (t.start <= dep.end) {
      issues.push({
        path: `${tp}.start`,
        severity: 'warning',
        code: 'DIAGRAM_GANTT_AFTER_OVERLAP',
        message: `"${t.label}"은 "${dep.label}"이 끝난 뒤에 시작한다고 했는데 시작 칸(${t.start})이 앞 작업이 끝나는 칸(${dep.end})과 같거나 그보다 앞이다. start를 ${dep.end + 1} 이상으로 두거나 after를 뺀다`,
      });
    }
  }
}

function checkGrid(d: Extract<Diagram, { kind: 'grid' }>, dp: string, issues: DigestIssue[]): void {
  if (d.marks.length === 0) {
    issues.push({
      path: `${dp}.marks`,
      severity: 'error',
      code: 'DIAGRAM_EMPTY',
      message:
        '격자표에 점(marks)이 하나도 없다. 머리만 있는 빈 표가 된다. 단계가 그 자리에 쓰는 칸마다 점을 단다',
    });
    return;
  }
  const seen = new Map<string, number>();
  for (const [k, m] of d.marks.entries()) {
    const mp = `${dp}.marks.${k}`;
    if (m.row >= d.rows.length || m.col >= d.columns.length) {
      issues.push({
        path: m.row >= d.rows.length ? `${mp}.row` : `${mp}.col`,
        severity: 'error',
        code: 'DIAGRAM_GRID_UNKNOWN',
        message: `점 (row ${m.row}, col ${m.col})이 표 밖에 있다. 표는 ${d.rows.length}행 ${d.columns.length}열이라 row 0~${d.rows.length - 1}, col 0~${d.columns.length - 1}만 쓴다`,
      });
      continue;
    }
    const key = `${m.row},${m.col}`;
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, k);
      continue;
    }
    issues.push({
      path: mp,
      severity: 'error',
      code: 'DIAGRAM_GRID_DUP',
      message: `${k}번 점이 ${first}번 점과 같은 칸(row ${m.row}, col ${m.col})에 있다. 한 칸에는 점 하나만 찍고 라벨을 쉼표로 합친다`,
    });
  }
}

function checkSwimlane(
  d: Extract<Diagram, { kind: 'swimlane' }>,
  dp: string,
  issues: DigestIssue[],
): void {
  for (const [k, s] of d.steps.entries()) {
    if (s.lane >= d.lanes.length) {
      issues.push({
        path: `${dp}.steps.${k}.lane`,
        severity: 'error',
        code: 'DIAGRAM_LANE_UNKNOWN',
        message: `단계 lane ${s.lane}번 줄이 없다. lanes는 ${d.lanes.length}줄이라 0~${d.lanes.length - 1}만 쓴다`,
      });
    }
  }
  const empty = d.lanes.flatMap((_, l) => (d.steps.some((s) => s.lane === l) ? [] : [l]));
  if (empty.length) {
    issues.push({
      path: `${dp}.lanes.${empty[0]!}`,
      severity: 'warning',
      code: 'DIAGRAM_LANE_EMPTY',
      message: `단계가 하나도 없는 줄이 있다(${empty.map((l) => d.lanes[l]).join(', ')}). 맡은 단계가 없으면 줄을 뺀다`,
    });
  }
}

/** 흐름 하나에 둘 수 있는 조건 단계 수. 아니오 분기가 셋이면 오른쪽 열이 길어져 본 줄이 안 읽힌다 */
export const DIAGRAM_BRANCH_MAX = 2;

function checkFlowBranches(
  d: Extract<Diagram, { kind: 'flow' }>,
  dp: string,
  issues: DigestIssue[],
): void {
  const at = d.steps.flatMap((s, k) => (s.branch ? [k] : []));
  if (at.length > DIAGRAM_BRANCH_MAX) {
    issues.push({
      path: `${dp}.steps.${at[DIAGRAM_BRANCH_MAX]!}.branch`,
      severity: 'error',
      code: 'DIAGRAM_BRANCH_MANY',
      message: `흐름의 조건 단계는 ${DIAGRAM_BRANCH_MAX}개까지다. 지금 ${at.length}개다(${at.join(', ')}번). 분기가 많으면 흐름을 나누거나 tree로 그린다`,
    });
  }
  const last = d.steps.length - 1;
  if (d.steps[last]!.branch) {
    issues.push({
      path: `${dp}.steps.${last}.branch`,
      severity: 'error',
      code: 'DIAGRAM_BRANCH_LAST',
      message:
        '마지막 단계에 분기가 있으면 예 분기가 갈 곳이 없다. 예 분기로 이어질 단계를 뒤에 둔다',
    });
  }
}

/** picked가 이 비율을 넘으면 고른 칸이 다수라서 고른다는 느낌이 약하다 */
export const DIAGRAM_PICK_MANY_RATIO = 0.5;

function checkPickGrid(
  d: Extract<Diagram, { kind: 'pickGrid' }>,
  dp: string,
  issues: DigestIssue[],
): void {
  const picked = d.cells.filter((c) => c.picked).length;
  if (picked === 0) {
    issues.push({
      path: `${dp}.cells`,
      severity: 'error',
      code: 'DIAGRAM_PICK_NONE',
      message: '격자에서 picked인 칸이 하나도 없다. 고르는 그림이 아니다. 고른 칸에 picked를 단다',
    });
  } else if (picked === d.cells.length) {
    issues.push({
      path: `${dp}.cells`,
      severity: 'error',
      code: 'DIAGRAM_PICK_ALL',
      message: `격자 ${d.cells.length}칸이 전부 picked다. 고르는 그림이 아니다. 고르지 않은 칸의 picked를 뺀다`,
    });
  } else if (picked > d.cells.length * DIAGRAM_PICK_MANY_RATIO) {
    issues.push({
      path: `${dp}.cells`,
      severity: 'warning',
      code: 'DIAGRAM_PICK_MANY',
      message: `격자 ${d.cells.length}칸 중 ${picked}칸이 picked다. 절반을 넘으면 고른다는 느낌이 약하다. 정말 고른 칸만 남긴다`,
    });
  }
}

function checkStat(d: Extract<Diagram, { kind: 'stat' }>, dp: string, issues: DigestIssue[]): void {
  if (!statValueFits(d.value)) {
    issues.push({
      path: `${dp}.value`,
      severity: 'warning',
      code: 'DIAGRAM_STAT_LONG',
      message: `핵심 수치 value("${d.value}")가 한 줄에 안 들어가 그림에서 말줄임표로 잘린다. 한글 9자 안의 숫자와 단위만 두고 설명은 label로 옮긴다`,
    });
  }
  // 수치는 원문 표와 대조하는 장치가 없어서 cite가 없으면 지어낸 숫자를 걸러낼 길이 없다
  if (!d.cite) {
    issues.push({
      path: dp,
      severity: 'warning',
      code: 'DIAGRAM_STAT_NO_CITE',
      message: '핵심 수치에 cite가 없다. 숫자가 나온 원문 자리를 단다',
    });
  }
}

const MINDMAP_LIMIT: TreeLimit = {
  maxNodes: MINDMAP_MAX_NODES,
  depthCode: 'MINDMAP_DEPTH',
  sizeCode: 'MINDMAP_SIZE',
  name: '마인드맵',
  topic: '마인드맵은',
};

function checkShapes(ext: Extension, p: string, issues: DigestIssue[]): void {
  ext.blocks.forEach((block, bi) => {
    const bp = `${p}.blocks.${bi}`;
    if (block.type === 'mindmap') checkTree(block.root, `${bp}.root`, MINDMAP_LIMIT, issues);
    if (block.type === 'figure') checkDiagramShape(block.diagram, `${bp}.diagram`, issues);
  });
}

// 정규화하면 빈 문자열이 되는 이모지 댓글이나 한두 글자 조각은 부분 일치로 넘기면 어느 원문에나 맞는다
function matchesComment(text: string, source: string): boolean {
  if (text.trim() === source.trim()) return true;
  const needle = normalizeQuote(text);
  const hay = normalizeQuote(source);
  if (needle !== '' && needle === hay) return true;
  return needle.length >= 4 && hay.includes(needle);
}

/**
 * 댓글 예시는 원문이어야 한다. 없는 댓글을 지어내거나 고쳐 쓴 문장을 원문처럼 보이게 두지 않는다.
 * id가 없으면 오류다. 본문이 다르면 merge에서는 오류, validate와 render에서는 경고다. 긴 댓글의 일부를 4자 이상 옮긴 예시는 통과시킨다
 */
function checkComments(
  ext: Extension,
  p: string,
  comments: ExtensionLintOptions['comments'],
  strictVerbatim: boolean,
  issues: DigestIssue[],
): void {
  ext.blocks.forEach((block, bi) => {
    if (block.type !== 'comments') return;
    const bp = `${p}.blocks.${bi}`;
    const counted = block.groups.reduce((sum, g) => sum + g.count, 0);
    if (counted > block.total) {
      issues.push({
        path: `${bp}.total`,
        severity: 'warning',
        code: 'COMMENT_COUNT_EXCEEDS',
        message: `묶음 개수 합(${counted})이 total(${block.total})보다 크다`,
      });
    }
    if (comments === undefined) return;
    if (comments === null) {
      issues.push({
        path: bp,
        severity: 'error',
        code: 'COMMENTS_SOURCE_MISSING',
        message: 'comments.json이 없다. gestalt digest comments로 댓글을 먼저 받는다',
      });
      return;
    }
    block.groups.forEach((g, k) => {
      g.examples.forEach((ex, ei) => {
        const path = `${bp}.groups.${k}.examples.${ei}`;
        const source = comments.get(ex.id);
        if (source === undefined) {
          issues.push({
            path: `${path}.id`,
            severity: 'error',
            code: 'COMMENT_NOT_FOUND',
            message: `comments.json에 ${ex.id} 댓글이 없다`,
          });
        } else if (!matchesComment(ex.text, source)) {
          issues.push({
            path: `${path}.text`,
            severity: strictVerbatim ? 'error' : 'warning',
            code: 'COMMENT_TEXT_MISMATCH',
            message: `${ex.id} 댓글 원문과 다르다. 번역하거나 고쳐 쓰지 말고 원문을 옮긴다`,
          });
        }
      });
    });
  });
}

function checkTemplate(
  ext: Extension,
  p: string,
  templates: ExtensionLintOptions['templates'],
  issues: DigestIssue[],
): void {
  if (!templates) return;
  const t = templates.get(ext.template);
  if (!t) {
    issues.push({
      path: `${p}.template`,
      severity: 'warning',
      code: 'UNKNOWN_TEMPLATE',
      message: `템플릿 ${ext.template}를 못 찾았다. 렌더는 되지만 다시 만들 수 없다`,
    });
    return;
  }
  const allowed = new Set<string>(t.blocks);
  ext.blocks.forEach((block, bi) => {
    if (!allowed.has(block.type)) {
      issues.push({
        path: `${p}.blocks.${bi}.type`,
        severity: 'warning',
        code: 'BLOCK_NOT_IN_TEMPLATE',
        message: `템플릿 ${t.id}는 ${block.type} 블록을 쓰지 않는다(${t.blocks.join(', ')})`,
      });
    }
  });
}

export function lintExtensions(
  extensions: Extension[],
  transcript: Transcript,
  issues: DigestIssue[],
  opts: ExtensionLintOptions = {},
): void {
  const seen = new Map<string, number>();
  extensions.forEach((ext, xi) => {
    const p = `extensions.${xi}`;
    const key = extensionKey(ext);
    const before = seen.get(key);
    if (before !== undefined) {
      issues.push({
        path: `${p}.template`,
        severity: 'error',
        code: 'DUPLICATE_EXTENSION',
        message: `extensions.${before}와 템플릿과 언어가 같다(${key}). 탭이 둘 중 하나만 연다`,
      });
    } else {
      seen.set(key, xi);
    }
    const { texts, cites } = extensionFields(ext, p);
    checkMarkers(texts, issues);
    checkCites(cites, transcript, opts.slides, issues);
    checkListDepth(ext, p, issues);
    checkQuotes(ext, p, transcript, opts.slides, issues);
    checkQuiz(ext, p, issues);
    checkShapes(ext, p, issues);
    checkComments(ext, p, opts.comments, opts.strictVerbatim ?? false, issues);
    checkTemplate(ext, p, opts.templates, issues);
  });
}
