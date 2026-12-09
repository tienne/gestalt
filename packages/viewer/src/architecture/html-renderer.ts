import {
  BAND_LINE_X,
  BAND_LINE_Y,
  BAND_TITLE_HALF,
  BAND_TITLE_X,
  CANVAS_PAD_TOP,
  CANVAS_PAD_X,
  LANE_INSET_Y,
  routeCanvas,
} from './canvas-geometry.js';
import type { RoutedEdge } from './canvas-geometry.js';
import {
  BLUEPRINT_EMPTY_TEXT,
  BLUEPRINT_HEAD_W,
  BLUEPRINT_ROW_TEXT,
  BLUEPRINT_VISIBILITY_NOTE,
  BLUEPRINT_VISIBILITY_TEXT,
  blueprintStageTitle,
  computeBlueprintLayout,
  deriveBlueprint,
  type BlueprintLayout,
  type BlueprintModel,
} from './blueprint-layout.js';
import {
  flowCountByService,
  INFRA_LEVEL_ID,
  innerCounts,
  ROOT_LEVEL_ID,
  type DrillChunk,
  type DrillEdge,
  type DrillLevel,
  type DrillOutside,
  type Drilldown,
} from './drilldown.js';
import {
  computeErLayout,
  deriveEr,
  erFoldText,
  isUnconfirmedFk,
  type ErLayout,
  type ErModel,
} from './er-layout.js';
import { cspMeta } from './csp.js';
import { CHUNK_DESC_MAX_UNITS } from './layout-tuning.js';
import { LIVE_FORM_CSS, renderLiveScript } from './live-client.js';
import { computeFlowLayout, type FlowLevel } from './flow-layout.js';
import { themeSwitchHtml } from '#design-system/theme/theme-color.js';
import { markBidi, renderClientScript, THEME_BOOT_SCRIPT } from './html-client.js';
import {
  datastoreEngine,
  iconUse,
  PRODUCT_COLORS,
  renderCss,
  renderIconSprite,
  VIEW_CSS,
  CAPTURE_CSS,
  DOC_CSS,
  FLOW_BRANCH_CSS,
  LIFECYCLE_CSS,
  BLUEPRINT_CSS,
  ER_CSS,
  FRAME_LABEL_CSS,
  SEQ_VIEW_CSS,
  DRILL_CSS,
  INFRA_CSS,
  VIEW_STRIP_CSS,
} from './html-theme.js';
import { INFRA_CANVAS_PAD as INFRA_CANVAS_LEFT, type InfraLayout } from './infra-layout.js';
import { ICON_CREDITS, type IconSet } from './vendor-icons.js';
import {
  EDGE_KIND_ABOUT,
  LANE_ABOUT,
  LANE_TITLES,
  NODE_KIND_ABOUT,
  STAGE_LANE_ABOUT,
  flowBadgeText,
  MICRO_HOST_SHORT,
  NODE_KIND_SHORT,
  PLATFORM_CHIP_TEXT,
  PLATFORM_NAME,
  WEB_HOSTING_CHIP_TEXT,
  WEB_HOSTING_NAME,
  platformChipText,
  platformName,
} from './kind-text.js';
import {
  cardChipTexts,
  compareEnvironment,
  FLAT_BACKWARD_EDGE_KINDS,
  textUnits,
  type LayoutResult,
} from './layout.js';
import { indexMicroApps } from './micro-app.js';
import { ALL_PACKS_VOCABULARY, irVocabulary, type Vocabulary } from './packs/index.js';
import { KNOWLEDGE_COVERAGE_KINDS, KNOWLEDGE_DOC_KINDS } from './packs/knowledge.js';
import { computeCompareLayout, type CompareLayout } from './compare-layout.js';
import {
  computeLifecycleLayout,
  deriveLifecycle,
  LIFECYCLE_BAND_TEXT,
  type LifecycleLayout,
  type LifecycleModel,
} from './lifecycle-layout.js';
import { computeDataflowLayout, type DataflowLayout } from './dataflow-layout.js';
import { computeSequenceLayout, type SequenceLayout } from './sequence-layout.js';
import {
  clipText,
  computePhaseBoard,
  computeWalkLayout,
  phaseMetaText,
  resolveSequencePhases,
  sequenceCallDepths,
  type PhaseCardLayout,
  type SequencePhase,
} from './sequence-views.js';
import { cardNames, nodeLabel, type TermChip } from './node-label.js';
import { computeServiceFacts, type ServiceFacts } from './service-facts.js';
import type { Audience } from '#engine/explain/audience.js';
import type {
  CloudProvider,
  ArchitectureEdge,
  ArchitectureFlow,
  ArchitectureIr,
  ArchitectureNode,
  ArchitectureProjection,
  FlowActor,
  FlowStepOutcome,
  ProjectionMessage,
  SequenceBlockKind,
  EdgeKind,
  DisplayKind,
  Evidence,
  NodeColumn,
  UnresolvedQuestion,
} from './types.js';
import { chipTextOverride, displayKindOf, hasCardDescription } from './types.js';
import {
  maskSharedQuestion,
  maskSharedText,
  redactForSharing,
  type ValidatedIr,
} from './validator.js';

export type ArchitectureAudience = 'private' | 'shared';

export interface RenderArchitectureHtmlOptions {
  audience: ArchitectureAudience;
  /** 인프라 레벨 타일과 박스의 공식 아이콘. 없으면 전부 내장 선 아이콘으로 그린다. private과 shared가 같은 값을 받아야 같은 그림이 된다 */
  icons?: IconSet;
  /** 읽는 사람. 카드에서 쉬운 이름과 기술 용어 중 어느 쪽을 크게 보일지 정한다. 없으면 쉬운 이름이 크다 */
  reader?: Audience;
}

const DASHED_PATTERN = '6 4';
const INFERRED_BADGE = '추정';
const EMPTY_LEVEL_SIZE = { width: 560, height: 240 };
// 묶음 테두리 라벨 자리. layout의 GROUP_LABEL_H(20) 줄 안에 글자가 들도록 테두리 왼쪽 위에서 이만큼 들인다
const FRAME_LABEL_INSET = 12;
const FRAME_LABEL_BASELINE = 18;
// clipText가 세는 한 칸의 폭. 라벨이 테두리 안쪽 폭을 넘지 않을 만큼만 남긴다
const FRAME_LABEL_UNIT_W = 6;

const VIEW_TITLES: Record<ArchitectureIr['view'], string> = {
  'screen-chain': '화면별 호출 흐름',
  'deploy-path': '배포 경로',
  knowledge: '지식 문서 지도',
  'knowledge-link': '지식과 아키텍처',
};

/** 하네스 레포는 화면이 없어 '화면별'이 틀린 말이 된다. 화면이 하나라도 있으면 웹 그림으로 친다 */
export function viewTitle(ir: ArchitectureIr): string {
  if (ir.view !== 'screen-chain' || ir.nodes.some((n) => n.kind === 'screen')) {
    return VIEW_TITLES[ir.view];
  }
  if (ir.nodes.some((n) => n.kind === 'skill')) return '스킬별 호출 흐름';
  if (ir.nodes.some((n) => n.kind === 'endpoint' && n.protocol === 'mcp'))
    return 'MCP 도구 호출 흐름';
  // 팩을 적은 IR에서 web-product가 빠졌으면 화면도 호출도 없는 그림이다. 팩이 없는 옛 IR은 제목을 그대로 둔다
  if (ir.packs && !ir.packs.includes('web-product')) {
    return ir.nodes.length === 0 && (ir.flows?.length ?? 0) > 0 ? '업무 흐름' : '구성 요소 연결';
  }
  return VIEW_TITLES[ir.view];
}

// 페이지에 보이는 글자는 IR 식별자 대신 읽는 사람 말로 바꿔 보여준다
const NODE_KIND_TEXT = Object.fromEntries(
  Object.entries(ALL_PACKS_VOCABULARY.looks).map(([k, d]) => [k, d.text]),
) as Record<DisplayKind, string>;
const EDGE_KIND_TEXT = {
  ...Object.fromEntries(
    Object.entries(ALL_PACKS_VOCABULARY.edgeKinds).map(([k, d]) => [k, d.text]),
  ),
  contains: '포함',
} as Record<EdgeKind | 'contains', string>;
const EVIDENCE_TYPE_TEXT: Record<Evidence['type'], string> = {
  code: '코드',
  spec: '스펙',
  doc: '문서',
  user: '사용자 확인',
  live: '실제 조회',
};

const FLOW_TEXT = {
  step: '흐름 단계',
  transition: '상태 전이',
  main: '정상 흐름',
  side: '옆 흐름',
  back: '앞 단계로 되돌아감',
  end: '흐름 끝',
  decision: '갈림길',
  trigger: '누른 것',
  condition: '조건',
  person: '사람',
  system: '시스템',
};

const HINT_DRILL =
  '카드나 선, 칸 제목을 누르면 설명과 출처가 보여요. 더블클릭하거나 상세보기를 누르면 한 단계 안으로 들어가고 뒤로가기로 돌아와요. 전체 화면에서 Shift나 ⌘를 누른 채 두 항목을 고르면 그 사이 경로를 보여줘요. /나 ⌘K로 모든 레벨에서 이름을 찾아요.';
const HINT_FLAT =
  '카드나 선, 칸 제목을 누르면 설명과 출처가 보여요. 끌어서 옮기고 ⌘나 Ctrl을 누른 채 휠을 굴리면 크게 볼 수 있어요.';

function compareStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return compareStr(a.id, b.id);
}

/** HTML 글자와 속성 값으로 넣을 글자를 이스케이프한다. bidi 제어 문자는 눈에 보이는 표식으로 바꾼다 */
export function escapeHtml(s: string): string {
  return markBidi(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 객체 키를 코드 유닛 순으로 정렬해 직렬화한다. undefined 값은 JSON.stringify처럼 빠진다 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => (v === undefined ? 'null' : stableStringify(v))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(obj).sort(compareStr)) {
    const v = obj[key];
    if (v === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${stableStringify(v)}`);
  }
  return `{${parts.join(',')}}`;
}

// script 블록 안에서는 HTML 파서가 </script, <!--, <script 같은 조각을 태그로 읽는다. JSON 문자열 안에만 나올 수 있는
// 글자라 \uXXXX로 바꿔도 JSON.parse 결과는 같다. U+2028과 U+2029는 예전 엔진에서 줄바꿈으로 읽혀 함께 바꾼다
const JSON_UNSAFE = /[<>&\u2028\u2029]/g;
export function embedJson(json: string): string {
  return json.replace(JSON_UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

// ir은 공유본이면 이미 가린 사본이다. 자동 질문은 검증기가 원본 이름으로 지었으므로 여기서 한 번 더 가린다
function openQuestions(
  ir: ArchitectureIr,
  validated: ValidatedIr,
  shared: boolean,
): UnresolvedQuestion[] {
  const fromIr = ir.unresolved.filter((q) => q.answer === undefined || q.answer === '');
  const auto = shared ? validated.autoUnresolved.map(maskSharedQuestion) : validated.autoUnresolved;
  return [...fromIr, ...auto].sort(byId);
}

/** 기술 카드에 얹는 문서 한 줄. 본문 조각은 없고 경로와 제목, 수만 싣는다 */
interface DocOverlayEntry {
  id: string;
  path: string;
  title?: string;
  via: string;
  verified: boolean;
  gaps: number;
  unverified: number;
  broken: number;
  staleSince?: string;
}

/** 지식과 아키텍처 그림에서 기술 노드 id → 그 노드를 설명하는 문서. 다른 그림이면 undefined */
function docOverlayOf(
  ir: ArchitectureIr,
  drawable: ReadonlySet<string>,
): Record<string, DocOverlayEntry[]> | undefined {
  if (ir.view !== 'knowledge-link') return undefined;
  const docById = new Map(ir.nodes.map((n) => [n.id, n]));
  const out: Record<string, DocOverlayEntry[]> = {};
  for (const e of [...ir.edges].sort(byId)) {
    if (e.kind !== 'describes' || !drawable.has(e.to)) continue;
    const d = docById.get(e.from);
    if (d?.doc === undefined || !KNOWLEDGE_DOC_KINDS.includes(d.kind)) continue;
    const gaps = d.doc.gaps ?? [];
    (out[e.to] ??= []).push({
      id: d.id,
      path: d.doc.path,
      ...(d.displayName !== undefined ? { title: d.displayName } : {}),
      via: e.docLink?.via ?? 'session',
      verified: e.docLink?.refs.some((r) => r.verified) ?? false,
      gaps: gaps.filter((g) => g.kind === 'gap').length,
      unverified: gaps.filter((g) => g.kind === 'unverified').length,
      broken: d.doc.links?.broken ?? 0,
      ...(d.doc.staleSince !== undefined ? { staleSince: d.doc.staleSince } : {}),
    });
  }
  return out;
}

/** 카드 배지에 쓰는 문서 수와 낡은 문서 수. 문서가 있어야 할 kind는 0개도 싣는다 */
function docCoverOf(
  nodes: readonly ArchitectureNode[],
  overlay: Record<string, DocOverlayEntry[]> | undefined,
): Record<string, DocCover> | undefined {
  if (overlay === undefined) return undefined;
  // 담당은 공유본에서 빠진다. 담당이 하나도 안 실린 그림에서 "담당 없음"을 달면 전부 비어 보이므로 그때는 안 단다
  const ownersKnown = nodes.some((n) => (n.owners ?? []).length > 0);
  const out: Record<string, DocCover> = {};
  for (const n of nodes) {
    const list = overlay[n.id] ?? [];
    const slot = KNOWLEDGE_COVERAGE_KINDS.includes(n.kind);
    if (list.length === 0 && !slot) continue;
    out[n.id] = {
      docs: list.length,
      stale: list.filter((d) => d.staleSince !== undefined).length,
      ...(ownersKnown && slot && (n.owners ?? []).length === 0 ? { unowned: true } : {}),
    };
  }
  return out;
}

function docCoverSpec(
  nodes: readonly ArchitectureNode[],
  overlay: Record<string, DocOverlayEntry[]> | undefined,
): { docCover?: Record<string, DocCover> } {
  const docCover = docCoverOf(nodes, overlay);
  return docCover !== undefined ? { docCover } : {};
}

function docCoverageOf(
  nodes: readonly ArchitectureNode[],
  overlay: Record<string, DocOverlayEntry[]> | undefined,
): { covered: number; total: number } | undefined {
  if (overlay === undefined) return undefined;
  const slots = nodes.filter((n) => KNOWLEDGE_COVERAGE_KINDS.includes(n.kind));
  return {
    covered: slots.filter((n) => (overlay[n.id] ?? []).length > 0).length,
    total: slots.length,
  };
}

interface DocCover {
  docs: number;
  stale: number;
  unowned?: true;
}

// 페이지가 실제로 쓰는 필드만 싣는다. repo root 같은 로컬 경로와 sourcesUsed 식별자가 공유본으로 새지 않게 한다
function buildPayload(ir: ArchitectureIr, validated: ValidatedIr, shared: boolean) {
  const nodes = ir.nodes.filter((n) => validated.drawableNodeIds.has(n.id)).sort(byId);
  const edges = ir.edges.filter((e) => validated.drawableEdgeIds.has(e.id)).sort(byId);
  const services = Object.fromEntries(computeServiceFacts(nodes, edges));
  const apps = indexMicroApps(nodes, edges);
  // 호스트 칩 글자를 클라이언트가 새로 그리는 카드에도 달아야 해서 싣는다. 앱이 없는 IR은 키 자체를 안 넣어 바이트가 그대로다
  const microHosts = [...apps.hosts].sort(compareStr);
  const docOverlay = docOverlayOf(ir, validated.drawableNodeIds);
  return {
    schemaVersion: ir.schemaVersion,
    view: ir.view,
    generatedAt: ir.generatedAt,
    repos: ir.repos.map((r) => ({ id: r.id, name: r.name })).sort(byId),
    nodes,
    edges,
    services,
    ...(microHosts.length > 0 ? { microHosts } : {}),
    ...(docOverlay !== undefined ? { docOverlay } : {}),
    unresolved: openQuestions(ir, validated, shared),
  };
}

/** 양 끝 노드가 서로 다른 계정에 속하면 계정을 넘는 선이다. 한쪽이라도 계정을 모르면 넘는다고 하지 않는다 */
function crossesAccount(
  nodeById: Map<string, ArchitectureNode>,
  edge: Pick<CanvasEdge, 'from' | 'to'>,
): boolean {
  const a = nodeById.get(edge.from)?.account;
  const b = nodeById.get(edge.to)?.account;
  return a !== undefined && b !== undefined && a !== b;
}

function nodeName(node: Pick<ArchitectureNode, 'label' | 'displayName'>): string {
  return node.displayName ?? node.label;
}

function isGuess(node: ArchitectureNode): boolean {
  return node.displayName !== undefined && node.displayNameInferred === true;
}

/** 묶음 선 굵기. 건수의 제곱근을 따라야 수백 건짜리 선이 화면을 덮지 않는다 */
function edgeWidth(count: number): number {
  return round2(Math.min(8, Math.max(1.5, 1.5 + (Math.sqrt(Math.max(count, 1)) - 1) * 1.1)));
}

/** 레벨에 그리는 선. 평면 그림의 IR 엣지도 건수 1짜리로 맞춰 같은 함수로 그린다 */
type CanvasEdge = Pick<
  DrillEdge,
  'id' | 'from' | 'to' | 'count' | 'lineStyle' | 'kind' | 'inferred'
> & {
  backward?: boolean;
};

function asCanvasEdge(edge: ArchitectureEdge): CanvasEdge {
  return {
    id: edge.id,
    from: edge.from,
    to: edge.to,
    kind: edge.kind,
    count: 1,
    lineStyle: edge.lineStyle,
    ...(FLAT_BACKWARD_EDGE_KINDS.has(edge.kind) ? { backward: true } : {}),
  };
}

function platformChips(facts: ServiceFacts | undefined): string {
  if (!facts) return '';
  return facts.platforms
    .map(
      (p) =>
        `<span class="pf pf-${p}" role="img" aria-label="${platformName(p, facts.webHosting)}" title="${platformName(p, facts.webHosting)}">` +
        `${iconUse(`p-${p}`, p === 'web' ? '' : `brand b-${p}`)}${platformChipText(p, facts.webHosting)}</span>`,
    )
    .join('');
}

/** 문서 카드의 열린 구멍 수와 깨진 근거 링크 수. 문서가 아닌 카드에는 아무것도 안 붙인다 */
function docBadges(node: ArchitectureNode): string {
  const doc = node.doc;
  if (doc === undefined) return '';
  const gaps = doc.gaps?.length ?? 0;
  const broken = doc.links?.broken ?? 0;
  return (
    (gaps > 0 ? `<span class="doc-badge" title="열린 구멍 ${gaps}개">구멍 ${gaps}</span>` : '') +
    (broken > 0
      ? `<span class="doc-badge broken" title="깨진 근거 링크 ${broken}개">깨짐 ${broken}</span>`
      : '') +
    (doc.orphan
      ? '<span class="doc-badge none" title="README나 SKILL 같은 진입 문서에서 링크를 따라가도 안 닿아요">고립</span>'
      : '') +
    (doc.aged
      ? '<span class="doc-badge none" title="반년 넘게 아무도 안 고친 문서예요">오래됨</span>'
      : '')
  );
}

/** 지식과 아키텍처 그림의 기술 카드 배지. 문서가 없으면 "문서 없음"을 단다. 있으면 수와 낡은 수를 단다 */
function docCoverBadge(cover: DocCover | undefined): string {
  if (cover === undefined) return '';
  const owner = cover.unowned
    ? '<span class="doc-badge none" title="CODEOWNERS에 이 자리를 맡은 담당이 없어요">담당 없음</span>'
    : '';
  if (cover.docs === 0)
    return (
      '<span class="doc-badge none" title="이 자리를 설명하는 문서가 없어요">문서 없음</span>' +
      owner
    );
  return (
    `<span class="doc-badge cover" title="설명하는 문서 ${cover.docs}개">문서 ${cover.docs}</span>` +
    (cover.stale > 0
      ? `<span class="doc-badge stale" title="코드가 문서보다 늦게 바뀐 문서 ${cover.stale}개">낡음 ${cover.stale}</span>`
      : '') +
    owner
  );
}

/** 레인 제목의 aria-label. 클라이언트가 환경 필터로 수를 바꿀 때도 같은 꼴로 다시 단다 */
function laneAria(title: string, count: number): string {
  return `${title} 레인, 카드 ${count}개`;
}

function renderCard(
  node: ArchitectureNode,
  box: LayoutResult['nodes'][number],
  enterable: boolean,
  focus: boolean,
  facts: ServiceFacts | undefined,
  band: number | undefined,
  micro: {
    host: boolean;
    frame?: string;
    outside?: boolean;
    /** 드릴다운 레벨 카드 꼴. lg는 큰 카드, pill은 바깥 알약이다. 없으면 평면 그림의 작은 카드다 */
    look?: 'lg' | 'pill';
    /** 눌러 들어갈 레벨에 선 카드 수. 큰 카드 칩 줄에 찍는다 */
    inner?: number;
    reader?: Audience;
  },
  flows = 0,
  products: readonly string[] = [],
  productIds: readonly number[] = [],
  cover?: DocCover,
  where?: string,
): string {
  const names = micro.reader !== undefined ? cardNames(nodeLabel(node, micro.reader)) : undefined;
  const name = names?.primary ?? nodeName(node);
  const guess = isGuess(node);
  const desc = hasCardDescription(node.description);
  const platforms = facts?.platforms.map((p) => platformName(p, facts.webHosting)) ?? [];
  const dk = displayKindOf(node);
  const cls = ['node', `k-${dk}`];
  if (products.length > 1) cls.push('shared');
  if (enterable) cls.push('enterable');
  if (focus) cls.push('is-focus');
  if (micro.outside === true) cls.push('outside');
  if (micro.look !== undefined) cls.push(micro.look === 'pill' ? 'out-pill' : micro.look);
  const aria =
    `${name}, ${chipTextOverride(node) ?? NODE_KIND_TEXT[dk]}${guess ? `, ${INFERRED_BADGE} 이름` : ''}` +
    (micro.outside === true ? ', 이 레벨 밖' : '') +
    (platforms.length > 0 ? `, ${platforms.join(', ')}` : '') +
    (flows > 0 ? `, 사용자 흐름 ${flows}개` : '') +
    (products.length > 1 ? `, 같이 쓰는 제품 ${products.join(', ')}` : '');
  const tooltip =
    (node.displayName === undefined
      ? node.label
      : `${node.displayName}${guess ? ` (${INFERRED_BADGE})` : ''}\n${node.label}`) +
    (facts?.prodDomain !== undefined ? `\n${facts.prodDomain}` : '') +
    (desc ? `\n${node.description!}` : '');
  const subText =
    where !== undefined
      ? `<span class="tc">${escapeHtml(where)}</span>`
      : facts?.prodDomain !== undefined
        ? `<span class="tc dom">${escapeHtml(facts.prodDomain)}</span>`
        : node.displayName !== undefined
          ? `<span class="tc">${escapeHtml(names?.secondary ?? node.label)}</span>`
          : '';
  const chips = platformChips(facts);
  const second = chips === '' ? subText : `<span class="l2">${subText}${chips}</span>`;
  const engine = datastoreEngine(node);
  const x = round2(box.x + CANVAS_PAD_X);
  const y = round2(box.y + CANVAS_PAD_TOP);
  const kindChip = `<span class="kc">${engine !== undefined ? iconUse(`e-${engine}`, `brand b-${engine}`) : iconUse(`i-${dk}`)}${escapeHtml(micro.host ? MICRO_HOST_SHORT : (chipTextOverride(node) ?? NODE_KIND_SHORT[dk]))}</span>`;
  const head =
    `<div class="${cls.join(' ')}" data-node-id="${escapeHtml(node.id)}"${band !== undefined ? ` data-band="${band}"` : ''}` +
    `${productIds.length > 1 ? ` data-products="${productIds.join(' ')}"` : ''}` +
    `${node.environment !== undefined ? ` data-env="${escapeHtml(node.environment)}"` : ''}` +
    `${micro.frame !== undefined ? ` data-frame="${escapeHtml(micro.frame)}"` : ''} role="button" tabindex="0" ` +
    `aria-label="${escapeHtml(aria)}" title="${escapeHtml(tooltip)}" ` +
    `style="left:${x}px;top:${y}px;width:${box.width}px;height:${box.height}px">`;
  const flowBadge =
    flows > 0
      ? `<span class="flow-badge" title="사용자 흐름 보기">${iconUse('u-flow')}${escapeHtml(flowBadgeText(flows))}</span>`
      : '';
  const guessBadge = guess ? `<span class="guess">${INFERRED_BADGE}</span>` : '';
  if (micro.look === 'pill') {
    // 바깥 알약은 이름 한 줄만 둔다. 누르면 그 카드가 선 레벨로 가므로 ↗로 밖으로 나간다는 걸 알린다
    return (
      head +
      kindChip +
      `<span class="nm"><span class="t">${escapeHtml(name)}</span>${guessBadge}</span>` +
      '<span class="ext" aria-hidden="true">↗</span></div>'
    );
  }
  if (micro.look === 'lg') {
    const texts = cardChipTexts(node.displayName, node.displayNameInferred, {
      ...(micro.inner !== undefined ? { inner: micro.inner } : {}),
      flows,
    });
    const row =
      texts.length > 0
        ? '<span class="chips-row">' +
          (micro.inner !== undefined && micro.inner > 0
            ? `<span class="cr-n">${escapeHtml(texts[0]!)}</span>`
            : '') +
          guessBadge +
          flowBadge +
          '</span>'
        : '';
    return (
      head +
      kindChip +
      `<span class="nm"><span class="t">${escapeHtml(name)}</span>${docBadges(node)}${docCoverBadge(cover)}</span>` +
      second +
      (desc ? `<span class="ds">${escapeHtml(node.description!)}</span>` : '') +
      row +
      (enterable ? '<span class="go" aria-hidden="true">›</span>' : '') +
      (products.length > 1 ? renderProductBricks(products, productIds, box.width) : '') +
      `</div>`
    );
  }
  return (
    `<div class="${cls.join(' ')}" data-node-id="${escapeHtml(node.id)}"${band !== undefined ? ` data-band="${band}"` : ''}` +
    `${productIds.length > 1 ? ` data-products="${productIds.join(' ')}"` : ''}` +
    `${node.environment !== undefined ? ` data-env="${escapeHtml(node.environment)}"` : ''}` +
    `${micro.frame !== undefined ? ` data-frame="${escapeHtml(micro.frame)}"` : ''} role="button" tabindex="0" ` +
    `aria-label="${escapeHtml(aria)}" title="${escapeHtml(tooltip)}" ` +
    `style="left:${x}px;top:${y}px;width:${box.width}px;height:${box.height}px">` +
    `<span class="kc">${engine !== undefined ? iconUse(`e-${engine}`, `brand b-${engine}`) : iconUse(`i-${dk}`)}${escapeHtml(micro.host ? MICRO_HOST_SHORT : (chipTextOverride(node) ?? NODE_KIND_SHORT[dk]))}</span>` +
    `<span class="nm"><span class="t">${escapeHtml(name)}</span>${guess ? `<span class="guess">${INFERRED_BADGE}</span>` : ''}` +
    (flows > 0
      ? `<span class="flow-badge" title="사용자 흐름 보기">${iconUse('u-flow')}${escapeHtml(flowBadgeText(flows))}</span>`
      : '') +
    docBadges(node) +
    docCoverBadge(cover) +
    `</span>` +
    second +
    (desc ? `<span class="ds">${escapeHtml(node.description!)}</span>` : '') +
    (enterable ? '<span class="go" aria-hidden="true">›</span>' : '') +
    (products.length > 1 ? renderProductBricks(products, productIds, box.width) : '') +
    `</div>`
  );
}

// 제품 브릭 폭 어림값. 카드 폭처럼 글자 수로 재야 서버 결과가 폰트에 안 흔들린다
const BRICK_PAD = 12;
const BRICK_UNIT = 5.6;
const BRICK_GAP = 2;
const BRICK_ROW_INSET = 16;
const BRICK_MORE = 30;

/**
 * 같이 쓰는 카드 위에 꽂는 제품 브릭 한 줄. 카드 폭에 들어가는 만큼만 꽂고 남은 수는 +N 버튼에 적는다.
 * +N을 누르면 스크립트가 그 카드를 같이 쓰는 제품 전부를 드롭다운으로 띄운다
 */
function renderProductBricks(
  names: readonly string[],
  ids: readonly number[],
  cardWidth: number,
): string {
  const room = cardWidth - BRICK_ROW_INSET;
  let used = 0;
  let shown = 0;
  for (let i = 0; i < names.length; i++) {
    const w = BRICK_PAD + textUnits(names[i]!) * BRICK_UNIT;
    const reserve = i < names.length - 1 ? BRICK_MORE : 0;
    if (used + w + reserve > room) break;
    used += w + BRICK_GAP;
    shown += 1;
  }
  const bricks = names
    .slice(0, shown)
    .map((n, i) => `<span class="pb p-${ids[i]! % PRODUCT_COLORS}">${escapeHtml(n)}</span>`)
    .join('');
  const rest = names.length - shown;
  const more =
    rest > 0
      ? `<button type="button" class="pb more" aria-haspopup="true" aria-expanded="false" ` +
        `aria-label="${escapeHtml(`같이 쓰는 제품 ${names.length}개 모두 보기`)}">+${rest}</button>`
      : '';
  return `<span class="pbricks" aria-hidden="${rest > 0 ? 'false' : 'true'}">${bricks}${more}</span>`;
}

// 근거가 섞인 묶음의 배지는 테두리를 점선으로 둔다. 공용 CSS를 고치면 섞인 묶음이 없는 그림까지 바이트가 바뀌어 속성으로 단다
const MIXED_PILL = ` stroke-dasharray="3 2"`;

/** 카드 아래 용어 칩. 뜻풀이는 engine/explain/terms가 찾은 풀이 문장을 그대로 쓴다 */
export function renderTermChips(chips: readonly TermChip[]): string {
  if (chips.length === 0) return '';
  return (
    '<ul class="term-chips" aria-label="만나게 될 용어">' +
    chips
      .map(
        (c) =>
          `<li class="term-chip" data-source="${escapeHtml(c.sourceModule)}">` +
          `<span class="term">${escapeHtml(c.term)}</span>` +
          `<span class="gloss">${escapeHtml(c.gloss)}</span></li>`,
      )
      .join('') +
    '</ul>'
  );
}

export const TERM_CHIP_CSS = `.term-chips { display: flex; flex-wrap: wrap; gap: var(--gestalt-gap-inline); margin: 0; padding: 0; list-style: none; }
.term-chip { display: grid; gap: 2px; max-width: 320px; padding: 6px 10px; border: 1px solid var(--border); border-radius: var(--gestalt-radius-panel); background: var(--surface); }
.term-chip .term { font-family: var(--mono); font-size: var(--gestalt-type-caption-size); color: var(--text); }
.term-chip .gloss { font-size: var(--gestalt-type-caption-size); color: var(--text-2); }
`;

/** 묶음 이름 뒤에 붙는 말. 코드로 확인된 고리와 문서나 사용자 근거뿐인 고리가 섞였을 때만 붙는다 */
export function inferredNote(inferred: number | undefined): string {
  return inferred !== undefined ? ` (문서 근거만 있는 연결 ${inferred}개 포함)` : '';
}

function renderPill(count: number, at: { x: number; y: number }, mixed = false): string {
  const text = String(count);
  const w = 14 + text.length * 7;
  return (
    `<g class="pill" transform="translate(${at.x},${at.y})">` +
    `<rect x="${round2(-w / 2)}" y="-9" width="${w}" height="18" rx="9"${mixed ? MIXED_PILL : ''}/><text>${text}</text></g>`
  );
}

function renderLink(
  edge: CanvasEdge,
  route: RoutedEdge,
  labelOf: (id: string) => string,
  crossAccount: boolean,
): string {
  const width = edgeWidth(edge.count);
  const dash = edge.lineStyle === 'dashed' ? ` stroke-dasharray="${DASHED_PATTERN}"` : '';
  const ends = `data-from="${escapeHtml(edge.from)}" data-to="${escapeHtml(edge.to)}"`;
  const xa = crossAccount ? ' x-account' : '';
  const xaText = crossAccount ? ' (계정을 넘는 연결)' : '';
  const hit = `<path class="hit" d="${route.d}" stroke-width="${Math.max(12, width + 8)}"/>`;
  const tip = `<path class="tip" d="${route.tip}"/>`;
  if (edge.kind === 'bundle') {
    const name = `${labelOf(edge.from)} → ${labelOf(edge.to)} ${edge.count}개${inferredNote(edge.inferred)}${xaText}`;
    return (
      `<g class="link bundle${xa}" data-bundle-id="${escapeHtml(edge.id)}" ${ends} tabindex="0" role="button" aria-label="${escapeHtml(name)}">` +
      `<title>${escapeHtml(name)}</title>${hit}` +
      `<path class="edge" d="${route.d}" stroke-width="${width}"${dash}/>${tip}` +
      `${renderPill(edge.count, route.mid, edge.inferred !== undefined)}</g>`
    );
  }
  const name = `${EDGE_KIND_TEXT[edge.kind]}: ${labelOf(edge.from)} → ${labelOf(edge.to)}${xaText}`;
  return (
    `<g class="link e-${edge.kind}${xa}" ${ends} data-link-id="${escapeHtml(edge.id)}" tabindex="0" role="button" aria-label="${escapeHtml(name)}"><title>${escapeHtml(name)}</title>${hit}` +
    `<path class="edge" data-edge-id="${escapeHtml(edge.id)}" d="${route.d}" stroke-width="${width}"${dash}/>${tip}</g>`
  );
}

interface CanvasSpec {
  levelId: string;
  svgId: string;
  title: string;
  nodes: ArchitectureNode[];
  edges: CanvasEdge[];
  layout: LayoutResult;
  enter: Record<string, string>;
  focusId?: string;
  hidden: boolean;
  services: Record<string, ServiceFacts>;
  microHosts: ReadonlySet<string>;
  /** 지식과 아키텍처 그림만. 노드 id → 문서 수 */
  docCover?: Record<string, DocCover>;
  /** 서비스 id → 흐름 수. 드릴다운 그림에만 있다 */
  flows?: Record<string, number>;
  /** 카드가 없는 레벨에서 대신 보여줄 흐름 링크. 서비스 없는 흐름만 있는 그림의 전체 레벨이 그렇다 */
  emptyLinks?: { level: string; title: string }[];
  /** 전체 레벨 지도 위에 한 줄로 놓는 질문별 그림 카드. 투영이 있는 그림에만 있다 */
  viewStrip?: ViewCard[];
  /** 같은 줄 맨 앞에 놓는 인프라 레벨 입구. 인프라 레벨이 있을 때만 있다 */
  infraCard?: InfraCard;
  /** service와 server 레벨의 바깥 맥락. 바깥 카드는 점선 테두리로 긋고 넘친 장수를 레인 제목에 적는다 */
  outside?: DrillOutside;
  /** 드릴다운 레벨이면 큰 카드와 바깥 알약으로 그린다. 평면 그림은 작은 카드 그대로다 */
  big?: boolean;
  /** 카드 id → 눌러 들어갈 레벨의 카드 수. 큰 카드 칩 줄에 찍는다 */
  inner?: Record<string, number>;
  /** 접힌 root의 덩어리 카드. 있으면 nodes 대신 이걸 그린다 */
  chunks?: ChunkCard[];
  reader?: Audience;
}

/** 렌더러가 글자를 채운 덩어리 카드. 공유본이면 제목과 설명이 가린 글자다 */
interface ChunkCard {
  chunk: DrillChunk;
  title: string;
  /** 대표 카드 이름 줄. "A, B, C 외 N개" 꼴이다 */
  desc: string;
}

/** 덩어리 카드. 누르면 해시로 그 레인 레벨에 들어간다. 노드가 아니라서 data-node-id를 안 단다 */
function renderChunkCard(c: ChunkCard, box: LayoutResult['nodes'][number]): string {
  const n = c.chunk.memberIds.length;
  const aria = `${c.chunk.order}번 레인 ${c.title}, 카드 ${n}개. ${c.desc}`;
  return (
    `<a class="chunk" href="#/level/${escapeHtml(c.chunk.level)}" data-chunk-id="${escapeHtml(c.chunk.id)}" ` +
    `data-level="${escapeHtml(c.chunk.level)}" aria-label="${escapeHtml(aria)}" ` +
    `style="left:${round2(box.x + CANVAS_PAD_X)}px;top:${round2(box.y + CANVAS_PAD_TOP)}px;width:${box.width}px;height:${box.height}px">` +
    `<span class="ch-head"><span class="ord">${c.chunk.order}</span><span class="t">${escapeHtml(c.title)}</span></span>` +
    `<span class="ds">${escapeHtml(c.desc)}</span>` +
    `<span class="chips-row"><span class="cr-n">항목 ${n}</span></span>` +
    '<span class="go" aria-hidden="true">›</span></a>'
  );
}

interface InfraCard {
  level: string;
  title: string;
  vendors: string;
  nodes: number;
  edges: number;
}

interface ViewCard {
  level: string;
  projection: ArchitectureProjection;
  steps: number;
  /** participants를 비운 투영은 메시지 양 끝에서 센다 */
  actors: number;
  /** 메시지로 세지 않는 모양의 숫자 줄. 있으면 단계와 참여 대신 찍는다 */
  summary?: string;
}

const VIEW_SHAPE_NAME: Record<ArchitectureProjection['shape'], string> = {
  sequence: '순서도',
  dataflow: '데이터 이동',
  compare: '견주기',
  lifecycle: '상태 흐름',
  blueprint: '서비스 블루프린트',
  er: '테이블 관계',
};
const STRIP_CARD_W = 240;
const STRIP_GAP = 12;
/** 제목 줄과 카드, 지도와 띄우는 여백까지 합친 높이 */
const STRIP_H = 136;

/** 질문별 그림이 몇 개 있는지 헤더 단추를 안 눌러도 보이게 지도 위에 카드로 깐다. 섹션을 이만큼 내리고 그 위 빈자리에 둔다 */
function renderViewStrip(cards: ViewCard[], infra?: InfraCard): { html: string; width: number } {
  const lead = infra !== undefined ? 1 : 0;
  const infraItem =
    infra !== undefined
      ? `<a class="view-card infra-card" href="#/level/${encodeURIComponent(infra.level)}" style="left:0px;width:${STRIP_CARD_W}px">` +
        `<span class="vc-shape">인프라</span><b>${escapeHtml(infra.title)}</b>` +
        `<span class="vc-q">${escapeHtml(infra.vendors)}</span>` +
        `<span class="vc-n">항목 ${infra.nodes}, 연결 ${infra.edges}</span></a>`
      : '';
  const items = cards
    .map(
      (c, i) =>
        `<a class="view-card" href="#/level/${encodeURIComponent(c.level)}" style="left:${(i + lead) * (STRIP_CARD_W + STRIP_GAP)}px;width:${STRIP_CARD_W}px">` +
        `<span class="vc-shape">${VIEW_SHAPE_NAME[c.projection.shape]}</span>` +
        `<b>${escapeHtml(c.projection.title)}</b>` +
        `<span class="vc-q">${escapeHtml(c.projection.question)}</span>` +
        `<span class="vc-n">${c.summary !== undefined ? escapeHtml(c.summary) : `단계 ${c.steps}${c.actors > 0 ? `, 참여 ${c.actors}` : ''}`}</span></a>`,
    )
    .join('');
  // 질문별 그림만 있으면 제목이 예전 그대로여야 옛 그림 바이트가 안 바뀐다
  const heading = lead === 0 ? '질문별 그림' : cards.length === 0 ? '인프라 구성' : '다른 그림';
  const count = cards.length + lead;
  return {
    html:
      `<nav class="view-strip" aria-label="${heading}" style="left:${CANVAS_PAD_X}px;top:-${STRIP_H}px">` +
      `<h3>${heading} <span class="n">${count}</span></h3><div class="vs-row">${infraItem}${items}</div></nav>`,
    width: CANVAS_PAD_X * 2 + count * (STRIP_CARD_W + STRIP_GAP) - STRIP_GAP,
  };
}

/**
 * 레이아웃은 원본 IR로 계산해 레인 제목(구간 이름)과 제품 이름이 원문이다.
 * 공유본은 좌표는 그대로 쓰고 글자만 IR과 같은 기준으로 가린다
 */
function maskLayoutText(layout: LayoutResult): LayoutResult {
  return {
    ...layout,
    lanes: layout.lanes.map((l) => ({ ...l, title: maskSharedText(l.title) })),
    ...(layout.regions !== undefined
      ? {
          regions: {
            ...layout.regions,
            groups: layout.regions.groups.map((g) => ({ ...g, name: maskSharedText(g.name) })),
          },
        }
      : {}),
  };
}

function productNames(layout: LayoutResult, id: string): string[] {
  const regions = layout.regions;
  return (regions?.productsOf[id] ?? []).map((i) => regions!.groups[i]!.name);
}

/** 맨 위 같이 쓰는 띠와 제품마다 전용 띠. 띠마다 머리에 점선 구분선과 이름을 단다 */
function renderBands(
  layout: LayoutResult,
  width: number,
): { regionRects: string; regionTitles: string } {
  const regions = layout.regions;
  if (!regions) return { regionRects: '', regionTitles: '' };
  const lines = regions.bands.map((b) => {
    const y = round2(b.y + CANVAS_PAD_TOP + BAND_LINE_Y);
    return `<line class="band-line" x1="${BAND_LINE_X}" y1="${y}" x2="${round2(width - BAND_LINE_X)}" y2="${y}"/>`;
  });
  const titles = regions.bands.map((b) => {
    const top = round2(b.y + CANVAS_PAD_TOP + BAND_LINE_Y - BAND_TITLE_HALF);
    const name =
      b.band === 0
        ? '같이 쓰는 카드'
        : `<i class="sw p-${(b.band - 1) % PRODUCT_COLORS}"></i>${escapeHtml(regions.groups[b.band - 1]!.name)} 전용`;
    return `<div class="band-title" data-band="${b.band}" style="left:${BAND_TITLE_X}px;top:${top}px">${name}</div>`;
  });
  return { regionRects: lines.join(''), regionTitles: titles.join('') };
}

// 스타일을 인라인으로 두는 건 공용 CSS에 규칙을 더하면 기존 그림의 바이트가 바뀌어서다
function emptyFlowLinks(links: { level: string; title: string }[]): string {
  const items = links
    .map(
      (l) =>
        `<li><a href="#/level/${encodeURIComponent(l.level)}" style="color:var(--text)">${escapeHtml(l.title)}</a></li>`,
    )
    .join('');
  return (
    `<div class="empty-state"><div><p style="margin:0 0 8px">이 그림은 흐름만 있어요. 볼 흐름을 고르세요.</p>` +
    `<ul style="margin:0;padding-left:18px;line-height:1.8">${items}</ul></div></div>`
  );
}

function frameLabelText(label: string, frameWidth: number): string {
  return clipText(
    label,
    Math.max(1, Math.floor((frameWidth - FRAME_LABEL_INSET * 2) / FRAME_LABEL_UNIT_W)),
  );
}

const OUTSIDE_LANES: ReadonlySet<string> = new Set(['outside_from', 'outside_to']);

/** 레벨 하나. 레인 띠와 선은 SVG, 카드는 그 위에 겹친 HTML이다. 좌표는 전부 서버가 박는다 */
function renderLevelSection(spec: CanvasSpec): string {
  const open = `<section class="level" data-level-id="${escapeHtml(spec.levelId)}" aria-label="${escapeHtml(spec.title)}"`;
  const hidden = spec.hidden ? ' hidden' : '';
  const chunkById = new Map((spec.chunks ?? []).map((c) => [c.chunk.id, c]));
  if (spec.nodes.length === 0 && chunkById.size === 0) {
    const { width, height } = EMPTY_LEVEL_SIZE;
    return (
      `${open} data-w="${width}" data-h="${height}" style="width:${width}px;height:${height}px"${hidden}>` +
      `${spec.emptyLinks?.length ? emptyFlowLinks(spec.emptyLinks) : '<p class="empty-state">여기는 보여줄 항목이 없어요.</p>'}</section>`
    );
  }
  const nodeById = new Map(spec.nodes.map((n) => [n.id, n]));
  const labelOf = (id: string): string => {
    const node = nodeById.get(id);
    return node ? nodeName(node) : (chunkById.get(id)?.title ?? id);
  };
  const layout: LayoutResult = {
    ...spec.layout,
    nodes: [...spec.layout.nodes].sort(byId),
    edges: [...spec.layout.edges].sort(byId),
  };
  const edges = [...spec.edges].sort(byId);
  const canvas = routeCanvas(
    layout,
    edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      width: edgeWidth(e.count),
      ...(e.backward ? { backward: true } : {}),
    })),
  );
  const frameOf = new Map<string, string>();
  for (const f of layout.frames ?? []) if (f.label === undefined) frameOf.set(f.id, f.id);
  const frameRects = (layout.frames ?? [])
    .map(
      (f) =>
        `<rect class="frame" data-frame-id="${escapeHtml(f.id)}" x="${round2(f.x + CANVAS_PAD_X)}" y="${round2(f.y + CANVAS_PAD_TOP)}" ` +
        `width="${f.width}" height="${f.height}" rx="14"/>` +
        (f.label !== undefined
          ? `<text class="frame-label" x="${round2(f.x + CANVAS_PAD_X + FRAME_LABEL_INSET)}" y="${round2(f.y + CANVAS_PAD_TOP + FRAME_LABEL_BASELINE)}">` +
            `<title>${escapeHtml(f.label)}</title>${escapeHtml(frameLabelText(f.label, f.width))}</text>`
          : ''),
    )
    .join('');
  const { width, height } = canvas;
  const outsideIds = new Set([...(spec.outside?.from ?? []), ...(spec.outside?.to ?? [])]);
  const laneRects = layout.lanes
    .map(
      (l) =>
        `<rect class="${OUTSIDE_LANES.has(l.id) && outsideIds.size > 0 ? 'lane outside' : 'lane'}" x="${round2(l.x + CANVAS_PAD_X)}" y="${LANE_INSET_Y}" width="${l.width}" ` +
        `height="${round2(height - LANE_INSET_Y * 2)}" rx="14"/>`,
    )
    .join('');
  const hiddenOf = (laneId: string): number =>
    laneId === 'outside_from'
      ? (spec.outside?.hiddenFrom ?? 0)
      : laneId === 'outside_to'
        ? (spec.outside?.hiddenTo ?? 0)
        : 0;
  const laneTitles = layout.lanes
    .map((l) => {
      const more = hiddenOf(l.id);
      const aria = laneAria(l.title, l.count) + (more > 0 ? `, 밖에 ${more}개 더` : '');
      return (
        `<div class="lane-title" data-lane-id="${escapeHtml(l.id)}" role="button" tabindex="0" aria-label="${escapeHtml(aria)}" ` +
        `style="left:${round2(l.x + CANVAS_PAD_X)}px;top:${LANE_INSET_Y + 10}px;width:${l.width}px">` +
        `${escapeHtml(l.title)}<span class="n">${l.count}</span>` +
        (more > 0
          ? `<span class="more" data-n="${more}" title="연결이 적은 바깥 카드 ${more}개는 접어 뒀어요">+${more}</span>`
          : '') +
        `</div>`
      );
    })
    .join('');
  const { regionRects, regionTitles } = renderBands(layout, width);
  const links = edges
    .map((e) => {
      const route = canvas.edges.get(e.id);
      return route ? renderLink(e, route, labelOf, crossesAccount(nodeById, e)) : '';
    })
    .join('');
  const boxes = new Map(layout.nodes.map((n) => [n.id, n]));
  const cards = spec.nodes
    .map((n) => {
      const box = boxes.get(n.id);
      if (!box) return '';
      const target = spec.enter[n.id];
      return renderCard(
        n,
        box,
        target !== undefined && target !== spec.levelId,
        n.id === spec.focusId,
        spec.services[n.id],
        layout.regions?.bandOf[n.id],
        {
          host: n.kind === 'micro_app' && spec.microHosts.has(n.id),
          ...(outsideIds.has(n.id) ? { outside: true } : {}),
          ...(spec.big === true ? { look: outsideIds.has(n.id) ? 'pill' : 'lg' } : {}),
          ...(spec.big === true && spec.inner?.[n.id] !== undefined
            ? { inner: spec.inner[n.id]! }
            : {}),
          ...(frameOf.has(n.id) || frameOf.has(n.parent ?? '')
            ? { frame: frameOf.get(n.id) ?? frameOf.get(n.parent!)! }
            : {}),
          ...(spec.reader !== undefined ? { reader: spec.reader } : {}),
        },
        spec.flows?.[n.id] ?? 0,
        productNames(layout, n.id),
        layout.regions?.productsOf[n.id] ?? [],
        spec.docCover?.[n.id],
      );
    })
    .join('');
  const chunkCards = [...chunkById.values()]
    .map((c) => {
      const box = boxes.get(c.chunk.id);
      return box ? renderChunkCard(c, box) : '';
    })
    .join('');
  // 포커스 화면이 띠 이름을 다시 달 때, +N 드롭다운이 제품 이름을 띄울 때 읽는다
  const regionNames = layout.regions
    ? ` data-regions="${escapeHtml(JSON.stringify(layout.regions.groups.map((r) => r.name)))}"`
    : '';
  const strip =
    spec.viewStrip?.length || spec.infraCard !== undefined
      ? renderViewStrip(spec.viewStrip ?? [], spec.infraCard)
      : undefined;
  // 카드 줄은 섹션 위 여백에 있으므로 화면 맞추기가 그 높이와 폭까지 넣어 재게 크기를 늘려 적는다
  const size = strip
    ? `data-w="${Math.max(width, strip.width)}" data-h="${height + STRIP_H}"${regionNames} style="width:${width}px;height:${height}px;margin-top:${STRIP_H}px"`
    : `data-w="${width}" data-h="${height}"${regionNames} style="width:${width}px;height:${height}px"`;
  return (
    `${open} ${size}${hidden}>` +
    `<svg class="links" id="${spec.svgId}" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}" role="group" aria-label="${escapeHtml(`${spec.title} 연결`)}">` +
    `<g class="lanes">${laneRects}</g><g class="regions">${regionRects}</g>` +
    `${frameRects !== '' ? `<g class="frames">${frameRects}</g>` : ''}<g class="edges">${links}</g></svg>` +
    `${laneTitles}${regionTitles}${cards}${chunkCards}${strip?.html ?? ''}</section>`
  );
}

const FLOW_PAD = 24;

function pathD(points: readonly { x: number; y: number }[]): string {
  return points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${round2(p.x + FLOW_PAD)} ${round2(p.y + FLOW_PAD)}`)
    .join(' ');
}

const BACK_CORNER = 12;

/** 되돌아가는 선은 모서리를 둥글린다. 앞으로 가는 직각 선들 사이에서 뒤로 가는 선이 모양만으로 갈린다 */
function roundedPathD(points: readonly { x: number; y: number }[]): string {
  const at = (p: { x: number; y: number }): string =>
    `${round2(p.x + FLOW_PAD)} ${round2(p.y + FLOW_PAD)}`;
  let d = `M${at(points[0]!)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i - 1]!;
    const c = points[i]!;
    const n = points[i + 1]!;
    const r = Math.min(
      BACK_CORNER,
      Math.hypot(c.x - p.x, c.y - p.y) / 2,
      Math.hypot(n.x - c.x, n.y - c.y) / 2,
    );
    const toward = (q: { x: number; y: number }) => {
      const len = Math.hypot(q.x - c.x, q.y - c.y) || 1;
      return { x: c.x + ((q.x - c.x) / len) * r, y: c.y + ((q.y - c.y) / len) * r };
    };
    d += ` L${at(toward(p))} Q${at(c)} ${at(toward(n))}`;
  }
  return `${d} L${at(points[points.length - 1]!)}`;
}

/**
 * 흐름 레벨 하나. 행위자마다 가로줄을 깔고 단계 카드를 왼쪽에서 오른쪽으로 놓는다.
 * 카드는 노드 카드와 같은 .node라 강조와 검색, 질문 이동을 그대로 탄다. data-node-id 자리에 단계 id가 들어간다
 */
function renderFlowSection(
  level: FlowLevel,
  flow: ArchitectureFlow,
  questionCount: ReadonlyMap<string, number>,
  drawableNodes: ReadonlySet<string>,
  captureOf: ReadonlyMap<string, { image: string; label: string }>,
  mask: (text: string) => string,
): string {
  const { layout } = level;
  const width = round2(layout.width + FLOW_PAD * 2);
  const height = round2(layout.height + FLOW_PAD * 2);
  const stepById = new Map(flow.steps.map((st) => [st.id, st]));
  const actorById = new Map(flow.actors.map((a) => [a.id, a]));
  // 상태 값은 키라서 공유본 사본에서도 원문이다. 찍는 자리에서 가린다
  const stateText = (state: string): string => flow.stateLabels?.[state] ?? mask(state);
  // 이름이 붙은 상태는 코드 값이 아니라서 고정폭 글꼴을 안 쓴다
  const named = (state: string): string =>
    flow.stateLabels?.[state] !== undefined ? ' named' : '';
  const lanes = layout.lanes
    .map(
      (l, i) =>
        `<rect class="flane${i % 2 === 1 ? ' alt' : ''}" x="${FLOW_PAD}" y="${round2(l.y + FLOW_PAD)}" width="${layout.width}" height="${l.height}" rx="12"/>`,
    )
    .join('');
  // 구간 경계는 행위자 줄 위에 세로 점선으로 긋는다. 첫 구간 왼쪽은 머리 칸과 맞닿아 따로 안 긋는다
  const laneTop = layout.lanes[0]?.y ?? 0;
  const laneBottom = layout.lanes.reduce((n, l) => Math.max(n, l.y + l.height), 0);
  const dividers = layout.stages
    .slice(1)
    .map(
      (st) =>
        `<line class="fstage-line${st.side ? ' side' : ''}" x1="${round2(st.x + FLOW_PAD)}" x2="${round2(st.x + FLOW_PAD)}" ` +
        `y1="${round2(laneTop + FLOW_PAD)}" y2="${round2(laneBottom + FLOW_PAD)}"/>`,
    )
    .join('');
  const stageHeads = layout.stages
    .map(
      (st) =>
        `<div class="fstage${st.side ? ' side' : named(st.label)}" style="left:${round2(st.x + FLOW_PAD + 8)}px;top:${FLOW_PAD + layout.stageTop}px;width:${round2(st.width - 16)}px" ` +
        `title="${escapeHtml(st.side ? st.label : stateText(st.label))}"><span>${escapeHtml(st.side ? st.label : stateText(st.label))}</span></div>`,
    )
    .join('');
  const actorIcon = (kind: FlowActor['kind']): string =>
    iconUse(kind === 'person' ? 'u-person' : kind === 'agent' ? 'i-agent' : 'u-system');
  // 행위자가 한 명이면 머리 칸이 없다. 누가 하는 흐름인지는 맨 위 띠의 칩 하나로 알린다
  const solo = layout.headWidth === 0 ? layout.lanes[0] : undefined;
  const heads =
    solo !== undefined
      ? `<div class="flane-actor a-${solo.actor.kind}" style="left:${FLOW_PAD + 4}px;top:${FLOW_PAD}px">` +
        `${actorIcon(solo.actor.kind)}<span>${escapeHtml(solo.actor.label)}</span></div>`
      : layout.lanes
          .map(
            (l) =>
              `<div class="flane-title a-${l.actor.kind}" style="left:${FLOW_PAD + 12}px;top:${round2(l.y + FLOW_PAD + 12)}px">` +
              `${actorIcon(l.actor.kind)}<span>${escapeHtml(l.actor.label)}</span></div>`,
          )
          .join('');
  const labelOf = (id: string): string => stepById.get(id)?.label ?? id;
  const links = layout.transitions
    .map((r) => {
      const t = flow.transitions.find((x) => x.id === r.id)!;
      const dash = t.lineStyle === 'dashed' ? ` stroke-dasharray="${DASHED_PATTERN}"` : '';
      const d = r.back ? roundedPathD(r.points) : pathD(r.points);
      const tip = r.tip.map((p) => `${round2(p.x + FLOW_PAD)},${round2(p.y + FLOW_PAD)}`).join(' ');
      const actorNames = (t.actors ?? []).map((id) => actorById.get(id)?.label ?? id);
      const who = actorNames.join(', ');
      // 선 위에는 괄호 앞 이름만 싣는다. "고객 (앱, QR, 알림톡 웹)"을 다 쓰면 선 글자가 카드 폭을 넘는다
      const whoShort = actorNames.map((n) => n.replace(/\s*\([^)]*\)\s*$/, '')).join(', ');
      // 누른 것이나 조건이 있으면 선에는 그 둘을 찍고 label은 서랍의 메모로만 보인다
      const rich = t.trigger !== undefined || t.condition !== undefined;
      const richParts = [
        ...(t.condition !== undefined ? [`${FLOW_TEXT.condition} ${t.condition}`] : []),
        ...(t.trigger !== undefined ? [`${FLOW_TEXT.trigger} ${t.trigger}`] : []),
      ];
      const name =
        `${FLOW_TEXT[r.path]}${r.back ? `, ${FLOW_TEXT.back}` : ''}: ${labelOf(r.from)} → ${labelOf(r.to)}` +
        (rich ? ` (${richParts.join(', ')})` : t.label !== undefined ? ` (${t.label})` : '') +
        (who !== '' ? `, 누가 ${who}` : '');
      const richText =
        (t.condition !== undefined
          ? `<tspan class="t-cond">${escapeHtml(t.condition)}${t.trigger !== undefined ? ' ' : ''}</tspan>`
          : '') + (t.trigger !== undefined ? escapeHtml(t.trigger) : '');
      const text = r.labelAt
        ? rich
          ? `<text class="t-label${r.labelAnchor === 'start' ? ' at-start' : ''}" x="${round2(r.labelAt.x + FLOW_PAD)}" y="${round2(r.labelAt.y + FLOW_PAD - 5)}">` +
            (r.back ? '<tspan class="t-back">↩ </tspan>' : '') +
            richText +
            (whoShort !== '' ? `<tspan class="t-who"> · ${escapeHtml(whoShort)}</tspan>` : '') +
            `</text>`
          : `<text class="t-label${r.labelAnchor === 'start' ? ' at-start' : ''}" x="${round2(r.labelAt.x + FLOW_PAD)}" y="${round2(r.labelAt.y + FLOW_PAD - 5)}">` +
            (r.back ? '<tspan class="t-back">↩ </tspan>' : '') +
            (t.label !== undefined ? escapeHtml(t.label) : '') +
            (whoShort !== ''
              ? `<tspan class="t-who">${t.label !== undefined ? ' · ' : ''}${escapeHtml(whoShort)}</tspan>`
              : '') +
            `</text>`
        : '';
      return (
        `<g class="link flow-t p-${r.path}${r.back ? ' back' : ''}" data-from="${escapeHtml(r.from)}" data-to="${escapeHtml(r.to)}" ` +
        `data-transition-id="${escapeHtml(r.id)}" tabindex="0" role="button" aria-label="${escapeHtml(name)}">` +
        `<title>${escapeHtml(name)}</title><path class="hit" d="${d}" stroke-width="12"/>` +
        `<path class="edge" d="${d}" stroke-width="2"${dash}/><polygon class="tip" points="${tip}"/>${text}</g>`
      );
    })
    .join('');
  // 선 레이어보다 먼저 놓아 전이 선이 썸네일 위로 지나가게 한다. 선이 가려지면 있는 연결이 없는 것처럼 읽힌다
  const thumbs = layout.steps
    .map((b) => {
      if (b.thumb === undefined) return '';
      const cap = (stepById.get(b.id)!.refs ?? [])
        .map((r) => captureOf.get(r))
        .find((c) => c !== undefined);
      if (cap === undefined) return '';
      return (
        `<div class="flow-thumb" data-step-id="${escapeHtml(b.id)}" ` +
        `style="left:${round2(b.x + FLOW_PAD)}px;top:${round2(b.thumb.y + FLOW_PAD)}px;width:${b.width}px;height:${b.thumb.height}px">` +
        `<img src="${escapeHtml(cap.image)}" alt="${escapeHtml(`${cap.label} 화면 캡처`)}" loading="lazy" draggable="false"></div>`
      );
    })
    .join('');
  const cards = layout.steps
    .map((b) => {
      const st = stepById.get(b.id)!;
      const actor = actorById.get(st.actor);
      const refs = (st.refs ?? []).filter((id) => drawableNodes.has(id));
      const qs = questionCount.get(st.id) ?? 0;
      const dashed = st.evidence.every((ev) => ev.type !== 'code' && ev.type !== 'spec');
      const decision = b.shape === 'diamond';
      const cls = ['node', 'flow-step', `p-${b.path}`];
      if (decision) cls.push('decision');
      if (dashed) cls.push('doc-only');
      const aria =
        `${st.label}, ${decision ? FLOW_TEXT.decision : FLOW_TEXT.step}, ${actor?.label ?? st.actor}` +
        (st.state !== undefined ? `, 상태 ${stateText(st.state)}` : '') +
        (st.terminal ? `, ${FLOW_TEXT.end}` : '') +
        (dashed ? ', 문서로만 확인' : '');
      return (
        `<div class="${cls.join(' ')}" data-node-id="${escapeHtml(st.id)}" role="button" tabindex="0" ` +
        `aria-label="${escapeHtml(aria)}" title="${escapeHtml(st.description ?? st.label)}" ` +
        `style="left:${round2(b.x + FLOW_PAD)}px;top:${round2(b.y + FLOW_PAD)}px;width:${b.width}px;height:${b.height}px">` +
        (decision
          ? `<svg class="dshape" viewBox="0 0 ${b.width} ${b.height}" preserveAspectRatio="none" aria-hidden="true">` +
            `<polygon points="${b.width / 2},1 ${b.width - 1},${b.height / 2} ${b.width / 2},${b.height - 1} 1,${b.height / 2}"/></svg>`
          : '') +
        `<span class="nm"><span class="t">${escapeHtml(st.label)}</span></span>` +
        `<span class="l2">` +
        (st.state !== undefined
          ? `<span class="st${named(st.state)}" title="${escapeHtml(mask(st.state))}">${escapeHtml(stateText(st.state))}</span>`
          : '') +
        (st.terminal ? `<span class="end" title="${FLOW_TEXT.end}">끝</span>` : '') +
        (refs.length > 0
          ? `<span class="refs" title="이어진 화면과 API">${iconUse('u-link')}${refs.length}</span>`
          : '') +
        (qs > 0
          ? `<span class="qb" title="확인할 질문">${iconUse('u-question')}${qs}</span>`
          : '') +
        `</span></div>`
      );
    })
    .join('');
  return (
    `<section class="level flow-level" data-level-id="${escapeHtml(level.id)}" data-flow-id="${escapeHtml(level.flowId)}" ` +
    `aria-label="${escapeHtml(solo !== undefined ? `${flow.title}, 행위자 ${solo.actor.label}` : flow.title)}" data-w="${width}" data-h="${height}" style="width:${width}px;height:${height}px" hidden>` +
    thumbs +
    `<svg class="links" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ` +
    `role="group" aria-label="${escapeHtml(`${flow.title} 전이`)}"><g class="lanes">${lanes}${dividers}</g><g class="edges">${links}</g></svg>` +
    `${stageHeads}${heads}${cards}</section>`
  );
}

/** 투영 레벨 id 앞머리. 흐름 레벨의 flow:처럼 지도 레벨 id와 안 겹치게 한다 */
const VIEW_LEVEL_PREFIX = 'view:';

/** 서랍이 메시지를 누를 때 쓰는 데이터. 그린 메시지만 싣고 걸린 질문 문장을 붙인다 */
function messagePayload(
  views: readonly { projection: ArchitectureProjection }[],
  drawn: ReadonlySet<string>,
  questions: readonly UnresolvedQuestion[],
  edges: readonly ArchitectureEdge[],
): Record<string, unknown> {
  const edgeById = new Map(edges.map((e) => [e.id, e]));
  const out: Record<string, unknown> = {};
  for (const { projection } of views) {
    const blockLabel = new Map(
      (projection.blocks ?? []).map((b) => [b.id, `${SEQUENCE_BLOCK_TEXT[b.kind]} [${b.label}]`]),
    );
    for (const m of projection.messages) {
      if (!drawn.has(m.id)) continue;
      const asked = questions.filter((q) => q.subject.messageId === m.id).map((q) => q.question);
      out[m.id] = {
        id: m.id,
        view: projection.title,
        from: m.from,
        to: m.to,
        label: m.label,
        lineStyle: m.lineStyle,
        evidence: [
          ...m.evidence,
          ...(m.edge !== undefined ? (edgeById.get(m.edge)?.evidence ?? []) : []),
        ],
        ...(projection.shape === 'dataflow' ? { shape: 'dataflow' } : {}),
        ...(m.edge !== undefined ? { edge: m.edge } : {}),
        ...(m.reply ? { reply: true } : {}),
        ...(m.block !== undefined ? { block: blockLabel.get(m.block) } : {}),
        ...(m.branch !== undefined ? { branch: m.branch } : {}),
        ...(asked.length > 0 ? { questions: asked } : {}),
      };
    }
  }
  return out;
}

const SEQUENCE_BLOCK_TEXT: Record<SequenceBlockKind, string> = {
  alt: '분기',
  opt: '조건',
  loop: '반복',
  par: '동시',
};
const ARROW = 8;

/** 투영 그림의 카드. 지도 카드를 그대로 써서 누르면 같은 서랍이 열린다 */
function viewCards(
  boxes: readonly { id: string; x: number; y: number; width: number; height: number }[],
  nodeById: ReadonlyMap<string, ArchitectureNode>,
  services: Record<string, ServiceFacts>,
  whereOf: (id: string) => string | undefined = () => undefined,
): string {
  return boxes
    .map((b) =>
      renderCard(
        nodeById.get(b.id)!,
        {
          id: b.id,
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
        } as LayoutResult['nodes'][number],
        false,
        false,
        services[b.id],
        undefined,
        { host: false },
        0,
        [],
        [],
        undefined,
        whereOf(b.id),
      ),
    )
    .join('');
}

/**
 * 순서도 머리 카드 둘째 줄에 적을 자리. 레포가 여럿인 그림에서만 쓴다.
 * MCP 도구는 레포보다 어느 서버의 도구인지가 궁금한 자리라 서버 이름을 적는다
 */
function whereFn(ir: ArchitectureIr): (id: string) => string | undefined {
  if (ir.repos.length < 2) return () => undefined;
  const repoName = new Map(ir.repos.map((r) => [r.id, r.name]));
  const nodes = new Map(ir.nodes.map((n) => [n.id, n]));
  return (id) => {
    const n = nodes.get(id);
    if (!n) return undefined;
    if (n.kind === 'endpoint' && n.mcpServer !== undefined) return `${n.mcpServer} MCP`;
    return repoName.get(n.repo);
  };
}

const VIEW_SVG_LABEL: Record<ArchitectureProjection['shape'], string> = {
  sequence: '메시지',
  dataflow: '데이터 이동',
  compare: '견주기',
  lifecycle: '상태 전이',
  blueprint: '단계별 층',
  er: '외래 키',
};

/** 투영 레벨 하나. 맨 위에 답하는 질문을 적고 그 아래 모양별 선과 카드를 얹는다 */
function viewSection(
  levelId: string,
  projection: ArchitectureProjection,
  width: number,
  height: number,
  under: string,
  links: string,
  cards: string,
): string {
  return (
    `<section class="level view-level" data-level-id="${escapeHtml(levelId)}" aria-label="${escapeHtml(projection.title)}" ` +
    `data-w="${width}" data-h="${height}" style="width:${width}px;height:${height}px" hidden>` +
    `<p class="view-q" style="left:${CANVAS_PAD_X}px">${escapeHtml(projection.question)}</p>` +
    `<svg class="links" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ` +
    `role="group" aria-label="${escapeHtml(`${projection.title} ${VIEW_SVG_LABEL[projection.shape]}`)}"><g class="lanes">${under}</g><g class="edges">${links}</g></svg>` +
    `${cards}</section>`
  );
}

/** 질문 하나에 답하는 sequence 그림. 머리 카드는 지도 카드를 그대로 써서 누르면 같은 서랍이 열린다 */
function renderSequenceSection(
  levelId: string,
  projection: ArchitectureProjection,
  layout: SequenceLayout,
  nodeById: ReadonlyMap<string, ArchitectureNode>,
  services: Record<string, ServiceFacts>,
  whereOf: (id: string) => string | undefined,
): string {
  const px = (x: number): number => round2(x + CANVAS_PAD_X);
  const py = (y: number): number => round2(y + CANVAS_PAD_TOP);
  const width = round2(layout.width + CANVAS_PAD_X * 2);
  const height = round2(layout.height + CANVAS_PAD_TOP);
  const messageById = new Map(projection.messages.map((m) => [m.id, m]));
  const nameOf = (id: string): string => {
    const n = nodeById.get(id);
    return n ? nodeName(n) : id;
  };
  const lifelines = layout.lifelines
    .map(
      (l) =>
        `<line class="lifeline" x1="${px(l.x)}" x2="${px(l.x)}" y1="${py(l.y1)}" y2="${py(l.y2)}"/>`,
    )
    .join('');
  const blocks = layout.blocks
    .map((b) => {
      const tag = SEQUENCE_BLOCK_TEXT[b.kind];
      const tagW = textUnits(tag) * 7 + 16;
      const branches = b.branches
        .map(
          (br) =>
            `<line class="b-branch" x1="${px(b.x)}" x2="${px(b.x + b.width)}" y1="${py(br.y)}" y2="${py(br.y)}"/>` +
            (br.label !== ''
              ? `<text class="b-label" x="${px(b.x + 10)}" y="${py(br.y + 16)}">[${escapeHtml(br.label)}]</text>`
              : ''),
        )
        .join('');
      return (
        `<g class="seq-block b-${b.kind}"><rect x="${px(b.x)}" y="${py(b.y)}" width="${b.width}" height="${b.height}" rx="6"/>` +
        `<path class="b-tab" d="M${px(b.x)} ${py(b.y + 20)}H${px(b.x + tagW)}L${px(b.x + tagW + 8)} ${py(b.y + 12)}V${py(b.y)}"/>` +
        `<text class="b-kind" x="${px(b.x + 8)}" y="${py(b.y + 14)}">${tag}</text>` +
        `<text class="b-label" x="${px(b.x + tagW + 16)}" y="${py(b.y + 14)}">[${escapeHtml(b.label)}]</text>` +
        `${branches}</g>`
      );
    })
    .join('');
  const links = layout.messages
    .map((box) => {
      const m = messageById.get(box.id)!;
      const dash = m.lineStyle === 'dashed' ? ` stroke-dasharray="${DASHED_PATTERN}"` : '';
      const y = py(box.y);
      let d: string;
      let tip: [string, string, string];
      let labelX: number;
      let anchor = 'middle';
      if (box.self) {
        const x = px(box.x1);
        const yb = round2(y + 10);
        d = `M${x} ${round2(y - 10)}H${round2(x + 36)}V${yb}H${x}`;
        tip = [
          `${x},${yb}`,
          `${round2(x + ARROW)},${round2(yb - ARROW / 2)}`,
          `${round2(x + ARROW)},${round2(yb + ARROW / 2)}`,
        ];
        labelX = round2(x + 44);
        anchor = 'start';
      } else {
        const x1 = px(box.x1);
        const x2 = px(box.x2);
        const back = round2(x2 - (x2 > x1 ? 1 : -1) * ARROW);
        d = `M${x1} ${y}H${x2}`;
        tip = [
          `${x2},${y}`,
          `${back},${round2(y - ARROW / 2)}`,
          `${back},${round2(y + ARROW / 2)}`,
        ];
        labelX = round2((x1 + x2) / 2);
      }
      const name =
        `${box.n}. ${nameOf(m.from)} → ${nameOf(m.to)}: ${m.label}` +
        (m.reply ? ', 응답' : '') +
        (m.lineStyle === 'dashed' ? ', 문서로만 확인' : '');
      // 응답은 열린 화살촉으로 그린다. 요청과 응답이 같은 두 줄 사이를 오갈 때 방향만으로는 구분이 안 된다
      const head = m.reply
        ? `<polyline class="tip open" points="${tip[1]} ${tip[0]} ${tip[2]}"/>`
        : `<polygon class="tip" points="${tip.join(' ')}"/>`;
      return (
        `<g class="link seq-m${m.reply ? ' reply' : ''}" data-from="${escapeHtml(m.from)}" data-to="${escapeHtml(m.to)}" ` +
        `data-message-id="${escapeHtml(m.id)}" tabindex="0" role="button" aria-label="${escapeHtml(name)}">` +
        `<title>${escapeHtml(name)}</title><path class="hit" d="${d}" stroke-width="12"/>` +
        `<path class="edge" d="${d}" stroke-width="1.6"${dash}/>${head}` +
        `<text class="m-label" x="${labelX}" y="${round2(y - 7)}" text-anchor="${anchor}"><tspan class="m-n">${box.n}.</tspan> ${escapeHtml(m.label)}</text></g>`
      );
    })
    .join('');
  return viewSection(
    levelId,
    projection,
    width,
    height,
    `${lifelines}${blocks}`,
    links,
    stickyHeadBar(layout.heads, width) + viewCards(layout.heads, nodeById, services, whereOf),
  );
}

const STICKY_PAD = 10;

/** 머리 카드 뒤에 까는 띠. 아래로 내려가 머리 카드가 화면 위에 붙을 때 그 밑을 지나는 선을 가린다 */
function stickyHeadBar(heads: readonly { height: number }[], width: number): string {
  const h = heads.reduce((m, b) => Math.max(m, b.height), 0);
  return `<div class="seq-sticky" style="top:${CANVAS_PAD_TOP - STICKY_PAD}px;width:${width}px;height:${h + STICKY_PAD * 2}px"></div>`;
}

interface SequenceAlts {
  sections: string;
  /** 따라가기 보기의 단계 목록. 페이지 오른쪽 고정 목록에 들어간다 */
  steps: string;
}

/** 순서도 메시지의 읽기 이름. 순서도 보기와 같은 꼴이다 */
function sequenceMessageName(
  n: number,
  m: ProjectionMessage,
  nameOf: (id: string) => string,
): string {
  return (
    `${n}. ${nameOf(m.from)} → ${nameOf(m.to)}: ${m.label}` +
    (m.reply ? ', 응답' : '') +
    (m.lineStyle === 'dashed' ? ', 문서로만 확인' : '')
  );
}

/**
 * 순서도 옆에 두는 두 보기, 단계별 카드와 따라가기. 순서도 섹션은 그대로 두고 형제 섹션으로 붙인다.
 * data-level-id가 없어 레벨 목록에 안 잡히고 보기 단추로만 바뀐다
 */
function renderSequenceAlts(
  levelId: string,
  projection: ArchitectureProjection,
  layout: SequenceLayout,
  drawn: ReadonlySet<string>,
  nodeById: ReadonlyMap<string, ArchitectureNode>,
  services: Record<string, ServiceFacts>,
  whereOf: (id: string) => string | undefined,
  edges: readonly ArchitectureEdge[],
): SequenceAlts | undefined {
  const nameOf = (id: string): string => {
    const n = nodeById.get(id);
    return n ? nodeName(n) : id;
  };
  const order = layout.heads.map((h) => h.id);
  const phases = resolveSequencePhases(projection, drawn, order, nameOf);
  if (phases.length === 0) return undefined;
  const messages = projection.messages.filter((m) => drawn.has(m.id));
  const numberById = new Map(layout.messages.map((b) => [b.id, b.n]));
  const numberOf = (id: string): number => numberById.get(id) ?? 0;
  const blockText = new Map(
    (projection.blocks ?? []).map((b) => [b.id, `${SEQUENCE_BLOCK_TEXT[b.kind]} [${b.label}]`]),
  );
  const of = escapeHtml(levelId);
  const cards = renderPhaseCards(of, projection, phases, numberOf, nodeById, nameOf);
  const walk = renderWalk(
    of,
    projection,
    phases,
    messages,
    layout,
    nodeById,
    services,
    whereOf,
    edges,
    numberOf,
  );
  const phaseOf = new Map(phases.flatMap((ph) => ph.messageIds.map((id) => [id, ph])));
  const messageById = new Map(messages.map((m) => [m.id, m]));
  const steps = phases
    .map((ph) => {
      const items = ph.messageIds
        .map((id) => {
          const m = messageById.get(id)!;
          const say = `${m.reply ? '↩ ' : ''}${m.label}`;
          const block =
            m.block !== undefined
              ? `${blockText.get(m.block) ?? ''}${m.branch !== undefined ? `, ${m.branch}` : ''}`
              : '';
          return (
            `<li><button type="button" data-n="${numberOf(id)}" data-phase="${escapeHtml(phaseOf.get(id)!.label)}" ` +
            `data-say="${escapeHtml(say)}" data-block="${escapeHtml(block)}">${numberOf(id)}. ${escapeHtml(say)}</button></li>`
          );
        })
        .join('');
      return `<li class="ss-phase"><h4>${escapeHtml(ph.label)}</h4><ol>${items}</ol></li>`;
    })
    .join('');
  return {
    sections: `${cards}\n${walk}`,
    steps: `<ol class="ss-list" data-seq-of="${of}" hidden>${steps}</ol>`,
  };
}

function seqAltSection(
  levelIdAttr: string,
  mode: 'cards' | 'walk',
  name: string,
  projection: ArchitectureProjection,
  width: number,
  height: number,
  body: string,
): string {
  return (
    `<section class="level view-level seq-alt seq-${mode}" data-seq-of="${levelIdAttr}" data-seq-mode="${mode}" ` +
    `aria-label="${escapeHtml(`${projection.title} ${name}`)}" data-w="${width}" data-h="${height}" ` +
    `style="width:${width}px;height:${height}px" hidden>` +
    `<p class="view-q" style="left:${CANVAS_PAD_X}px">${escapeHtml(projection.question)}</p>${body}</section>`
  );
}

const SEQ_ALT_BOTTOM = 32;
const MINI_ARROW = 6;

/** 단계별 카드. 카드마다 그 구간 참여자만 가진 작은 순서도를 그리고 카드 사이에 화살표를 둔다 */
function renderPhaseCards(
  levelIdAttr: string,
  projection: ArchitectureProjection,
  phases: readonly SequencePhase[],
  numberOf: (id: string) => number,
  nodeById: ReadonlyMap<string, ArchitectureNode>,
  nameOf: (id: string) => string,
): string {
  const board = computePhaseBoard(phases, projection, numberOf);
  const px = (x: number): number => round2(x + CANVAS_PAD_X);
  const py = (y: number): number => round2(y + CANVAS_PAD_TOP);
  const width = round2(board.width + CANVAS_PAD_X * 2);
  const height = round2(board.height + CANVAS_PAD_TOP + SEQ_ALT_BOTTOM);
  const phaseById = new Map(phases.map((ph) => [ph.id, ph]));
  const messageById = new Map(projection.messages.map((m) => [m.id, m]));
  const cards = board.cards
    .map((card) => {
      const ph = phaseById.get(card.phaseId)!;
      const title = `${card.index}. ${ph.label}`;
      return (
        `<div class="seq-phase" role="group" aria-label="${escapeHtml(title)}" ` +
        `style="left:${px(card.x)}px;top:${py(card.y)}px;width:${card.width}px;height:${card.height}px">` +
        `<h3 title="${escapeHtml(title)}">${escapeHtml(title)}</h3><p class="sp-meta">${phaseMetaText(ph)}</p>` +
        miniSequenceSvg(card, projection, messageById, nodeById, nameOf) +
        `</div>`
      );
    })
    .join('');
  const arrows = board.arrows
    .map(
      (a) =>
        `<span class="sp-arrow" aria-hidden="true" style="left:${round2(px(a.x) - 18)}px;top:${round2(py(a.y) - 14)}px">→</span>`,
    )
    .join('');
  return seqAltSection(
    levelIdAttr,
    'cards',
    '단계별 카드',
    projection,
    width,
    height,
    cards + arrows,
  );
}

function miniSequenceSvg(
  card: PhaseCardLayout,
  projection: ArchitectureProjection,
  messageById: ReadonlyMap<string, ProjectionMessage>,
  nodeById: ReadonlyMap<string, ArchitectureNode>,
  nameOf: (id: string) => string,
): string {
  const s = card.svg;
  const blocks = s.blocks
    .map((b) => {
      const tag = SEQUENCE_BLOCK_TEXT[b.kind];
      const tagW = textUnits(tag) * 6 + 12;
      const room = Math.max(0, Math.floor((b.width - tagW - 20) / 6) - 2);
      const branches = b.branches
        .map(
          (br) =>
            `<line class="b-branch" x1="${b.x}" x2="${round2(b.x + b.width)}" y1="${br.y}" y2="${br.y}"/>` +
            (br.label !== ''
              ? `<text class="b-label" x="${b.x + 8}" y="${round2(br.y + 11)}">[${escapeHtml(clipText(br.label, room))}]</text>`
              : ''),
        )
        .join('');
      return (
        `<g class="seq-block b-${b.kind}"><rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="6"/>` +
        `<path class="b-tab" d="M${b.x} ${round2(b.y + 14)}H${b.x + tagW}L${b.x + tagW + 6} ${round2(b.y + 8)}V${b.y}"/>` +
        `<text class="b-kind" x="${b.x + 6}" y="${round2(b.y + 11)}">${tag}</text>` +
        `<text class="b-label" x="${b.x + tagW + 12}" y="${round2(b.y + 11)}"><title>[${escapeHtml(b.label)}]</title>[${escapeHtml(clipText(b.label, room))}]</text>` +
        `${branches}</g>`
      );
    })
    .join('');
  const heads = s.heads
    .map((h) => {
      const n = nodeById.get(h.id);
      const name = nameOf(h.id);
      return (
        `<line class="sp-life" x1="${h.cx}" x2="${h.cx}" y1="${s.lifeline.y1}" y2="${s.lifeline.y2}"/>` +
        `<g class="sp-head${n ? ` k-${displayKindOf(n)}` : ''}"><title>${escapeHtml(name)}</title>` +
        `<rect x="${h.x}" y="${h.y}" width="${h.width}" height="${h.height}" rx="7"/>` +
        `<text x="${h.cx}" y="${round2(h.y + h.height / 2 + 4)}" text-anchor="middle">${escapeHtml(clipText(name, 17))}</text></g>`
      );
    })
    .join('');
  const links = s.messages
    .map((box) => {
      const m = messageById.get(box.id)!;
      const dash = m.lineStyle === 'dashed' ? ` stroke-dasharray="${DASHED_PATTERN}"` : '';
      const y = box.y;
      let d: string;
      let tip: [string, string, string];
      let labelX: number;
      let labelY: number;
      if (box.self) {
        const x = box.x1;
        const yb = round2(y + 4);
        d = `M${x} ${round2(y - 6)}H${round2(x + 18)}V${yb}H${round2(x + 2)}`;
        tip = [
          `${round2(x + 2)},${yb}`,
          `${round2(x + 2 + MINI_ARROW)},${round2(yb - MINI_ARROW / 2)}`,
          `${round2(x + 2 + MINI_ARROW)},${round2(yb + MINI_ARROW / 2)}`,
        ];
        labelX = round2(x + 24);
        labelY = round2(y + 2);
      } else {
        const back = round2(box.x2 - (box.x2 > box.x1 ? 1 : -1) * MINI_ARROW);
        d = `M${box.x1} ${y}H${box.x2}`;
        tip = [
          `${box.x2},${y}`,
          `${back},${round2(y - MINI_ARROW / 2)}`,
          `${back},${round2(y + MINI_ARROW / 2)}`,
        ];
        labelX = round2(Math.min(box.x1, box.x2) + 6);
        labelY = round2(y - 4);
      }
      const name = sequenceMessageName(box.n, m, nameOf);
      const head = m.reply
        ? `<polyline class="tip open" points="${tip[1]} ${tip[0]} ${tip[2]}"/>`
        : `<polygon class="tip" points="${tip.join(' ')}"/>`;
      return (
        `<g class="link seq-m${m.reply ? ' reply' : ''}" data-from="${escapeHtml(m.from)}" data-to="${escapeHtml(m.to)}" ` +
        `data-message-id="${escapeHtml(m.id)}" tabindex="0" role="button" aria-label="${escapeHtml(name)}">` +
        `<title>${escapeHtml(name)}</title><path class="hit" d="${d}" stroke-width="10"/>` +
        `<path class="edge" d="${d}" stroke-width="1.2"${dash}/>${head}` +
        `<text class="m-label" x="${labelX}" y="${labelY}"><tspan class="m-n">${box.n}.</tspan> ${escapeHtml(clipText(m.label, box.labelUnits))}</text></g>`
      );
    })
    .join('');
  return (
    `<svg class="sp-seq" xmlns="http://www.w3.org/2000/svg" width="${s.width}" height="${s.height}" viewBox="0 0 ${s.width} ${s.height}" ` +
    `role="group" aria-label="${escapeHtml(`${projection.title} 메시지`)}">${blocks}${heads}${links}</svg>`
  );
}

/** 따라가기. 순서도 참여자만으로 만든 작은 지도 위에 단계마다 화살표 하나를 켠다. 어느 화살표를 켤지는 클라이언트가 정한다 */
function renderWalk(
  levelIdAttr: string,
  projection: ArchitectureProjection,
  phases: readonly SequencePhase[],
  messages: readonly ProjectionMessage[],
  layout: SequenceLayout,
  nodeById: ReadonlyMap<string, ArchitectureNode>,
  services: Record<string, ServiceFacts>,
  whereOf: (id: string) => string | undefined,
  edges: readonly ArchitectureEdge[],
  numberOf: (messageId: string) => number,
): string {
  const sizes = new Map(layout.heads.map((h) => [h.id, { width: h.width, height: h.height }]));
  const depths = sequenceCallDepths(messages, layout.heads[0]?.id);
  const walk = computeWalkLayout(
    phases,
    messages,
    depths,
    (id) => sizes.get(id)!,
    new Map(edges.map((e) => [e.id, e])),
    numberOf,
  );
  const width = round2(walk.width + CANVAS_PAD_X * 2);
  const height = round2(walk.height + CANVAS_PAD_TOP + SEQ_ALT_BOTTOM);
  const tipId = escapeHtml(`walk-tip-${projection.id}`);
  const bands = walk.bands
    .map((b) => `<text class="w-band" x="${b.x}" y="${b.y}">${escapeHtml(b.label)}</text>`)
    .join('');
  const lines = walk.edges.map((e) => `<path class="w-edge" d="${e.d}"/>`).join('');
  const steps = walk.steps
    .map(
      (st) =>
        `<path class="w-step" data-n="${st.n}" data-from="${escapeHtml(st.from)}" data-to="${escapeHtml(st.to)}" ` +
        `data-message-id="${escapeHtml(st.messageId)}" d="${st.d}" marker-end="url(#${tipId})"/>`,
    )
    .join('');
  const svg =
    `<svg class="links" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ` +
    `role="group" aria-label="${escapeHtml(`${projection.title} 따라가기 지도`)}">` +
    `<defs><marker id="${tipId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
    `<path class="w-tip" d="M0 0L10 5L0 10z"/></marker></defs>` +
    `<g transform="translate(${CANVAS_PAD_X} ${CANVAS_PAD_TOP})"><g class="w-bands">${bands}</g><g class="w-edges">${lines}</g>` +
    `<g class="w-steps">${steps}</g></g></svg>`;
  const cards = viewCards(walk.nodes, nodeById, services, whereOf);
  return seqAltSection(levelIdAttr, 'walk', '따라가기', projection, width, height, svg + cards);
}

/** 순서도 보기 전환 단추와 따라가기 자막. 순서도가 있는 그림에만 싣고 순서도 레벨에서만 보인다 */
function renderSequenceUi(stepLists: readonly string[]): string {
  const mode = (id: string, text: string, on: boolean): string =>
    `<button type="button" class="btn" data-seq-mode="${id}" aria-pressed="${on}">${text}</button>`;
  return (
    `<div id="seq-bar" class="seq-bar" hidden>` +
    `<div class="seq-modes" role="group" aria-label="순서도 보기">` +
    mode('seq', '순서도', true) +
    mode('cards', '단계별 카드', false) +
    mode('walk', '따라가기', false) +
    `</div>` +
    `<div class="seq-cap" hidden><span class="sw-say" aria-live="polite"><span class="sw-n"></span><span class="sw-p"></span>` +
    `<span class="sw-t"></span><span class="sw-b" hidden></span></span>` +
    `<span class="sw-ctl"><button type="button" class="btn icon sw-prev" aria-label="이전 단계" title="이전 단계 (←)">◀</button>` +
    `<button type="button" class="btn sw-play" aria-pressed="false">재생</button>` +
    `<button type="button" class="btn icon sw-next" aria-label="다음 단계" title="다음 단계 (→)">▶</button></span></div>` +
    `</div>\n` +
    `<nav id="seq-steps" class="seq-steps" aria-label="단계 목록" hidden>${stepLists.join('')}</nav>`
  );
}

/** 데이터가 어디서 어디로 옮겨 가는지. 선 라벨이 옮겨 가는 데이터 이름이다 */
function renderDataflowSection(
  levelId: string,
  projection: ArchitectureProjection,
  layout: DataflowLayout,
  nodeById: ReadonlyMap<string, ArchitectureNode>,
  services: Record<string, ServiceFacts>,
): string {
  const px = (x: number): number => round2(x + CANVAS_PAD_X);
  const py = (y: number): number => round2(y + CANVAS_PAD_TOP);
  const shift = (d: string): string =>
    d.replace(
      /(-?[\d.]+) (-?[\d.]+)/g,
      (_, x: string, y: string) => `${px(Number(x))} ${py(Number(y))}`,
    );
  const shiftPt = (p: string): string => {
    const [x, y] = p.split(',');
    return `${px(Number(x))},${py(Number(y))}`;
  };
  const width = round2(layout.width + CANVAS_PAD_X * 2);
  const height = round2(layout.height + CANVAS_PAD_TOP);
  const messageById = new Map(projection.messages.map((m) => [m.id, m]));
  const nameOf = (id: string): string => {
    const n = nodeById.get(id);
    return n ? nodeName(n) : id;
  };
  const links = layout.edges
    .map((e) => {
      const m = messageById.get(e.id)!;
      const dash = m.lineStyle === 'dashed' ? ` stroke-dasharray="${DASHED_PATTERN}"` : '';
      const d = shift(e.d);
      const name =
        `${nameOf(m.from)} → ${nameOf(m.to)}: ${m.label}` +
        (m.lineStyle === 'dashed' ? ', 문서로만 확인' : '');
      return (
        `<g class="link seq-m df-m" data-from="${escapeHtml(m.from)}" data-to="${escapeHtml(m.to)}" ` +
        `data-message-id="${escapeHtml(m.id)}" tabindex="0" role="button" aria-label="${escapeHtml(name)}">` +
        `<title>${escapeHtml(name)}</title><path class="hit" d="${d}" stroke-width="12"/>` +
        `<path class="edge" d="${d}" stroke-width="1.6"${dash}/><polygon class="tip" points="${e.tip.map(shiftPt).join(' ')}"/>` +
        `<text class="m-label" x="${px(e.labelX)}" y="${py(e.labelY)}" text-anchor="middle">${escapeHtml(m.label)}</text></g>`
      );
    })
    .join('');
  return viewSection(
    levelId,
    projection,
    width,
    height,
    '',
    links,
    viewCards(layout.cards, nodeById, services),
  );
}

/** 두 묶음 견주기. 왼쪽에만, 둘 다, 오른쪽에만 세 열로 세운다 */
function renderCompareSection(
  levelId: string,
  projection: ArchitectureProjection,
  layout: CompareLayout,
  nodeById: ReadonlyMap<string, ArchitectureNode>,
  services: Record<string, ServiceFacts>,
): string {
  const px = (x: number): number => round2(x + CANVAS_PAD_X);
  const py = (y: number): number => round2(y + CANVAS_PAD_TOP);
  const width = round2(layout.width + CANVAS_PAD_X * 2);
  const height = round2(layout.height + CANVAS_PAD_TOP);
  const columns = layout.columns
    .map(
      (c) =>
        `<g class="cmp-col cmp-${c.key}"><rect x="${px(c.x)}" y="${py(0)}" width="${c.width}" height="${c.height}" rx="10"/>` +
        `<text class="cmp-head" x="${px(c.x + 16)}" y="${py(25)}">${escapeHtml(c.title)}<tspan class="cmp-n" dx="8">${c.count}</tspan></text>` +
        (c.count === 0
          ? `<text class="cmp-empty" x="${px(c.x + c.width / 2)}" y="${py(66)}" text-anchor="middle">없음</text>`
          : '') +
        '</g>',
    )
    .join('');
  return viewSection(
    levelId,
    projection,
    width,
    height,
    columns,
    '',
    viewCards(layout.cards, nodeById, services),
  );
}

const OUTCOME_TEXT: Record<FlowStepOutcome | 'end', string> = {
  done: '완료',
  cancel: '취소',
  fail: '실패',
  end: '끝',
};

/**
 * 상태 흐름. 진행 단계, 대기와 복구, 끝 상태 띠를 위에서부터 쌓는다.
 * 카드와 선은 흐름 레벨과 같은 .flow-step과 .flow-t라 누르면 대표 단계와 대표 전이의 서랍이 그대로 열린다.
 * 좌표는 원본 흐름으로 낸 layout을 쓰고 글자만 text 모델에서 꺼낸다. 공유본에서 가린 글자 폭에 따라 그림이 움직이지 않게 하려고다
 */
function renderLifecycleSection(
  levelId: string,
  projection: ArchitectureProjection,
  flow: ArchitectureFlow,
  text: LifecycleModel,
  layout: LifecycleLayout,
  questionCount: ReadonlyMap<string, number>,
  mask: (text: string) => string,
): string {
  const ox = CANVAS_PAD_X;
  const oy = CANVAS_PAD_TOP;
  const width = round2(layout.width + ox * 2);
  const height = round2(layout.height + oy + 24);
  const shift = (pts: readonly { x: number; y: number }[]) =>
    pts.map((p) => ({ x: p.x + ox - FLOW_PAD, y: p.y + oy - FLOW_PAD }));
  // 상태 값은 stateOf와 레이아웃의 키라 사본에서도 원문이다. 찍는 자리에서만 가린다
  const stateText = (state: string): string => flow.stateLabels?.[state] ?? mask(state);
  const stepLabel = new Map(flow.steps.map((st) => [st.id, st.label]));
  const stateOf = new Map(text.states.map((st) => [st.state, st]));
  const bands = layout.bands
    .map(
      (b) =>
        `<g class="lc-band lc-${b.band}"><rect x="${round2(ox)}" y="${round2(b.y + oy)}" width="${layout.width}" height="${b.height}" rx="12"/>` +
        `<text class="lc-band-t" x="${round2(ox + 14)}" y="${round2(b.y + oy + 22)}">${LIFECYCLE_BAND_TEXT[b.band]}<tspan class="lc-band-n" dx="8">${b.count}</tspan></text></g>`,
    )
    .join('');
  const links = layout.routes
    .map((r, i) => {
      const t = text.transitions[i]!;
      const from = stateOf.get(t.from)!;
      const to = stateOf.get(t.to)!;
      const dash = t.lineStyle === 'dashed' ? ` stroke-dasharray="${DASHED_PATTERN}"` : '';
      const pts = shift(r.points);
      const d = r.back ? roundedPathD(pts) : pathD(pts);
      const tip = r.tip.map((p) => `${round2(p.x + ox)},${round2(p.y + oy)}`).join(' ');
      const name =
        `${FLOW_TEXT.transition}${r.back ? `, ${FLOW_TEXT.back}` : ''}: ${stateText(from.state)} → ${stateText(to.state)}` +
        ` (${t.label})`;
      return (
        `<g class="link flow-t p-${t.path}${r.back ? ' back' : ''}" data-from="${escapeHtml(r.from)}" data-to="${escapeHtml(r.to)}" ` +
        `data-transition-id="${escapeHtml(r.id)}" tabindex="0" role="button" aria-label="${escapeHtml(name)}">` +
        `<title>${escapeHtml(name)}</title><path class="hit" d="${d}" stroke-width="12"/>` +
        `<path class="edge" d="${d}" stroke-width="2"${dash}/><polygon class="tip" points="${tip}"/>` +
        `<text class="t-label${r.labelAnchor === 'start' ? ' at-start' : ''}${t.borrowed ? ' lc-borrowed' : ''}" x="${round2(r.labelAt.x + ox)}" y="${round2(r.labelAt.y + oy)}">` +
        (r.back ? '<tspan class="t-back">↩ </tspan>' : '') +
        `${escapeHtml(t.label)}</text></g>`
      );
    })
    .join('');
  const cards = layout.boxes
    .map((b) => {
      const st = stateOf.get(b.state)!;
      const outcome = st.terminal ? (st.outcome ?? 'end') : undefined;
      const qs = st.steps.reduce((n, id) => n + (questionCount.get(id) ?? 0), 0);
      const cls = ['node', 'flow-step', 'lc-state', `lc-${st.band}`];
      if (st.band === 'recovery') cls.push('p-side');
      if (outcome !== undefined) cls.push(`o-${outcome}`);
      if (st.docOnly) cls.push('doc-only');
      const steps = st.steps.map((id) => stepLabel.get(id) ?? id);
      const stepsText = steps.length > 1 ? `${steps[0]!} 외 ${steps.length - 1}` : steps[0]!;
      const aria =
        `${stateText(st.state)}, 상태, ${LIFECYCLE_BAND_TEXT[st.band]}` +
        (outcome !== undefined ? `, ${OUTCOME_TEXT[outcome]}` : '') +
        `, 단계 ${steps.join(', ')}` +
        (st.docOnly ? ', 문서로만 확인' : '');
      return (
        `<div class="${cls.join(' ')}" data-node-id="${escapeHtml(st.rep)}" role="button" tabindex="0" ` +
        `aria-label="${escapeHtml(aria)}" title="${escapeHtml(steps.join(', '))}" ` +
        `style="left:${round2(b.x + ox)}px;top:${round2(b.y + oy)}px;width:${b.width}px;height:${b.height}px">` +
        `<span class="nm"><span class="t">${escapeHtml(stateText(st.state))}</span></span>` +
        `<span class="l2">` +
        (outcome !== undefined ? `<span class="end lc-out">${OUTCOME_TEXT[outcome]}</span>` : '') +
        (flow.stateLabels?.[st.state] !== undefined
          ? `<span class="st" title="${escapeHtml(mask(st.state))}">${escapeHtml(mask(st.state))}</span>`
          : '') +
        `<span class="lc-steps">${escapeHtml(stepsText)}</span>` +
        (qs > 0
          ? `<span class="qb" title="확인할 질문">${iconUse('u-question')}${qs}</span>`
          : '') +
        `</span></div>`
      );
    })
    .join('');
  return viewSection(levelId, projection, width, height, bands, links, cards);
}

/**
 * 서비스 블루프린트. 단계 열과 층 행으로 된 격자이고 선은 긋지 않는다. 열 순서가 곧 순서다.
 * 가시선은 라벨 글자와 굵은 선으로 긋고 층 이름도 글자로 적어 색을 못 봐도 위아래가 읽힌다.
 * 좌표는 원본으로 낸 모델에서 나오고 글자는 그린 쪽(공유본이면 가린 사본) 흐름과 노드에서 꺼낸다
 */
function renderBlueprintSection(
  levelId: string,
  projection: ArchitectureProjection,
  flow: ArchitectureFlow,
  model: BlueprintModel,
  layout: BlueprintLayout,
  nodeById: ReadonlyMap<string, ArchitectureNode>,
  questionCount: ReadonlyMap<string, number>,
  mask: (text: string) => string,
): string {
  const ox = CANVAS_PAD_X;
  const oy = CANVAS_PAD_TOP;
  const width = round2(layout.width + ox * 2);
  const height = round2(layout.height + oy + 24);
  const stepById = new Map(flow.steps.map((st) => [st.id, st]));
  const actorById = new Map(flow.actors.map((a) => [a.id, a]));
  const itemName = (type: 'step' | 'node', id: string): string => {
    if (type === 'step') return stepById.get(id)?.label ?? id;
    const n = nodeById.get(id);
    return n ? nodeName(n) : id;
  };
  const bands = layout.rows
    .map(
      (r) =>
        `<g class="bp-row bp-${r.row}" data-layer="${r.row}"><rect x="${round2(ox)}" y="${round2(r.y + oy)}" width="${layout.width}" height="${r.height}" rx="10"/></g>`,
    )
    .join('');
  const top = layout.rows[0]!.y;
  const bottom = layout.rows[layout.rows.length - 1]!;
  const guides = layout.stages
    .slice(1)
    .map((st) => {
      const x = round2(st.x + ox - 6);
      return `<line class="bp-col-line" x1="${x}" x2="${x}" y1="${round2(top + oy)}" y2="${round2(bottom.y + bottom.height + oy)}"/>`;
    })
    .join('');
  const lines = layout.lines
    .map((l) => {
      const y = round2(l.y + oy);
      const line = `<line class="bp-line bp-${l.role}" data-role="${l.role}" x1="${round2(ox)}" x2="${round2(ox + layout.width)}" y1="${y}" y2="${y}"/>`;
      if (l.role !== 'visibility') return line;
      return (
        `<g class="bp-vis">${line}` +
        `<text class="bp-vis-t" x="${round2(ox + 12)}" y="${round2(y + 4)}">${BLUEPRINT_VISIBILITY_TEXT}</text>` +
        `<text class="bp-vis-n" x="${round2(ox + layout.width - 12)}" y="${round2(y + 4)}" text-anchor="end">${BLUEPRINT_VISIBILITY_NOTE}</text></g>`
      );
    })
    .join('');
  const customer = model.customer !== undefined ? actorById.get(model.customer) : undefined;
  const rowLabels = layout.rows
    .map(
      (r) =>
        `<div class="bp-row-t" style="left:${round2(ox + 12)}px;top:${round2(r.y + oy + 14)}px;width:${BLUEPRINT_HEAD_W - 24}px">` +
        `<b>${BLUEPRINT_ROW_TEXT[r.row]}</b>` +
        (r.row === 'customer' && customer !== undefined
          ? `<span>${escapeHtml(customer.label)}</span>`
          : '') +
        `</div>`,
    )
    .join('');
  const stages = layout.stages
    .map((st, i) => {
      const title = mask(blueprintStageTitle(flow, model.columns[i]!));
      return (
        `<div class="bp-stage" style="left:${round2(st.x + ox)}px;top:${round2(st.y + oy)}px;width:${st.width}px;height:${st.height}px" title="${escapeHtml(title)}">` +
        `<span class="bp-stage-n">${i + 1}</span><span class="bp-stage-t">${escapeHtml(title)}</span></div>`
      );
    })
    .join('');
  const cells = layout.cells
    .map((c) => {
      const rowText = BLUEPRINT_ROW_TEXT[c.row];
      const at = `data-bp-row="${c.row}" data-bp-col="${c.column}"`;
      if (c.cards.length === 0) {
        return (
          `<div class="bp-empty" ${at} title="근거 있는 연결이 없어요" ` +
          `style="left:${round2(c.x + ox + 10)}px;top:${round2(c.y + oy + 14)}px;width:${round2(c.width - 20)}px">${BLUEPRINT_EMPTY_TEXT}</div>`
        );
      }
      const pos = (b: { x: number; y: number; width: number; height: number }): string =>
        `style="left:${round2(b.x + ox)}px;top:${round2(b.y + oy)}px;width:${b.width}px;height:${b.height}px"`;
      const cards = c.cards
        .map((b) => {
          const it = b.item;
          if (it.type === 'step') {
            const st = stepById.get(it.id);
            const label = st?.label ?? it.id;
            const actor = st !== undefined ? actorById.get(st.actor) : undefined;
            const qs = questionCount.get(it.id) ?? 0;
            const cls = ['node', 'flow-step', 'bp-card', 'bp-step'];
            if (it.docOnly) cls.push('doc-only');
            const aria =
              `${label}, ${rowText}, ${actor?.label ?? st?.actor ?? ''}` +
              (it.docOnly ? ', 문서로만 확인' : '');
            return (
              `<div class="${cls.join(' ')}" data-node-id="${escapeHtml(it.id)}" ${at} role="button" tabindex="0" ` +
              `aria-label="${escapeHtml(aria)}" title="${escapeHtml(label)}" ${pos(b)}>` +
              `<span class="nm"><span class="t">${escapeHtml(label)}</span></span>` +
              `<span class="l2"><span class="bp-who">${escapeHtml(actor?.label ?? '')}</span>` +
              (qs > 0
                ? `<span class="qb" title="확인할 질문">${iconUse('u-question')}${qs}</span>`
                : '') +
              `</span></div>`
            );
          }
          const n = nodeById.get(it.id)!;
          const dk = displayKindOf(n);
          const name = nodeName(n);
          const guess = isGuess(n);
          const engine = datastoreEngine(n);
          const kindText = chipTextOverride(n) ?? NODE_KIND_TEXT[dk];
          const cls = ['node', `k-${dk}`, 'bp-card'];
          if (it.docOnly) cls.push('doc-only');
          const aria =
            `${name}, ${kindText}, ${rowText}` +
            (guess ? `, ${INFERRED_BADGE} 이름` : '') +
            (it.docOnly ? ', 문서로만 확인' : '');
          const tooltip = n.displayName === undefined ? n.label : `${n.displayName}\n${n.label}`;
          return (
            `<div class="${cls.join(' ')}" data-node-id="${escapeHtml(it.id)}" ${at} role="button" tabindex="0" ` +
            `aria-label="${escapeHtml(aria)}" title="${escapeHtml(tooltip)}" ${pos(b)}>` +
            `<span class="kc">${engine !== undefined ? iconUse(`e-${engine}`, `brand b-${engine}`) : iconUse(`i-${dk}`)}${escapeHtml(chipTextOverride(n) ?? NODE_KIND_SHORT[dk])}</span>` +
            `<span class="nm"><span class="t">${escapeHtml(name)}</span>${guess ? `<span class="guess">${INFERRED_BADGE}</span>` : ''}</span>` +
            (n.displayName !== undefined ? `<span class="tc">${escapeHtml(n.label)}</span>` : '') +
            `</div>`
          );
        })
        .join('');
      const more =
        c.moreAt !== undefined
          ? (() => {
              const names = c.hidden.map((it) => itemName(it.type, it.id));
              return (
                `<div class="bp-more" ${at} title="${escapeHtml(names.join('\n'))}" aria-label="${escapeHtml(`그 밖에 ${names.length}개: ${names.join(', ')}`)}" ` +
                `style="left:${round2(c.moreAt.x + ox)}px;top:${round2(c.moreAt.y + oy)}px">+${names.length}</div>`
              );
            })()
          : '';
      return cards + more;
    })
    .join('');
  return viewSection(
    levelId,
    projection,
    width,
    height,
    bands + guides + lines,
    '',
    stages + rowLabels + cells,
  );
}

/**
 * 테이블 관계 그림. 테이블 상자에 컬럼 행을 세우고 외래 키 선은 컬럼 행에서 대상 컬럼 행으로 긋는다.
 * 근거가 코드나 스펙이면 실선, 문서 같은 약한 근거면 점선이고 근거가 없으면 긋지 않고 행 배지와 질문으로만 남긴다.
 * 좌표는 원본에서 낸 모델로 정하고 글자는 그린 쪽(공유본이면 가린 사본) 노드의 같은 자리 컬럼에서 꺼낸다
 */
const ER_ARIA_COLUMNS = 6;

function renderErSection(
  levelId: string,
  projection: ArchitectureProjection,
  model: ErModel,
  layout: ErLayout,
  nodeById: ReadonlyMap<string, ArchitectureNode>,
  questions: readonly UnresolvedQuestion[],
): string {
  const ox = CANVAS_PAD_X;
  const oy = CANVAS_PAD_TOP;
  const width = round2(layout.width + ox * 2);
  const height = round2(layout.height + oy + 24);
  const name = (id: string): string => {
    const n = nodeById.get(id);
    return n ? nodeName(n) : id;
  };
  const columnsOf = (id: string) => nodeById.get(id)?.columns ?? [];
  const colName = (id: string, index: number | undefined): string | undefined =>
    index !== undefined ? columnsOf(id)[index]?.name : undefined;
  const linkById = new Map(model.links.map((l) => [l.id, l]));
  const links = layout.routes
    .map((r) => {
      const l = linkById.get(r.id)!;
      const from = `${name(l.from)}.${colName(l.from, l.fromIndex) ?? ''}`;
      const toCol = colName(l.to, l.toIndex);
      const to = toCol !== undefined ? `${name(l.to)}.${toCol}` : name(l.to);
      const onDelete =
        l.onDelete !== undefined ? columnsOf(l.from)[l.fromIndex]?.references?.onDelete : undefined;
      const aria =
        `외래 키 ${from} → ${to}` +
        (onDelete !== undefined ? `, ON DELETE ${onDelete}` : '') +
        (l.lineStyle === 'dashed' ? ', 문서로만 확인' : '');
      const d = roundedPathD(
        r.points.map((p) => ({ x: p.x + ox - FLOW_PAD, y: p.y + oy - FLOW_PAD })),
      );
      const dash = l.lineStyle === 'dashed' ? ` stroke-dasharray="${DASHED_PATTERN}"` : '';
      const tip = r.tip.map((p) => `${round2(p.x + ox)},${round2(p.y + oy)}`).join(' ');
      const label =
        r.label !== undefined && onDelete !== undefined
          ? `<text class="er-od" x="${round2(r.label.x + ox)}" y="${round2(r.label.y + oy)}" text-anchor="${r.label.anchor}">ON DELETE ${escapeHtml(onDelete)}</text>`
          : '';
      return (
        `<g class="link er-fk${l.lineStyle === 'dashed' ? ' doc-only' : ''}" data-from="${escapeHtml(l.from)}" data-to="${escapeHtml(l.to)}" ` +
        `data-fk-id="${escapeHtml(l.id)}" data-line="${l.lineStyle}" tabindex="0" role="img" aria-label="${escapeHtml(aria)}">` +
        `<title>${escapeHtml(aria)}</title><path class="hit" d="${d}" stroke-width="12"/>` +
        `<path class="edge" d="${d}" stroke-width="1.6"${dash}/><polygon class="tip" points="${tip}"/>${label}</g>`
      );
    })
    .join('');
  const drawnTables = new Set(model.tables.map((t) => t.id));
  const boxById = new Map(layout.tables.map((b) => [b.id, b]));
  const refTarget = (ref: NonNullable<NodeColumn['references']>): string =>
    `${name(ref.table)}${ref.column !== undefined ? `.${ref.column}` : ''}`;
  // 카드가 button이라 안쪽 행은 스크린리더에 안 읽힌다. 컬럼 요약을 이름에 싣는다
  const columnAria = (cols: readonly NodeColumn[]): string => {
    const shown = cols.slice(0, ER_ARIA_COLUMNS).map((c) => {
      const tags: string[] = [];
      if (c.pk === true) tags.push('PK');
      if (c.references !== undefined)
        tags.push(`${isUnconfirmedFk(c) ? 'FK?' : 'FK'}→${refTarget(c.references)}`);
      if (c.unique === true) tags.push('UQ');
      if (c.nullable === true) tags.push('NULL');
      return tags.length > 0 ? `${c.name}(${tags.join(' ')})` : c.name;
    });
    const rest = cols.length - shown.length;
    return shown.join(', ') + (rest > 0 ? ` 외 ${rest}개` : '');
  };
  const cards = model.tables
    .map((t) => {
      const n = nodeById.get(t.id)!;
      const b = boxById.get(t.id)!;
      const tname = nodeName(n);
      const cols = n.columns ?? [];
      const qs = questions.filter((q) => q.subject.nodeId === t.id).length;
      const rows = t.rows
        .map((row, i) => {
          const cls = ['er-row'];
          if (i % 2 === 1) cls.push('even');
          if (row.type === 'fold') {
            const names = row.indexes.map((k) => cols[k]?.name ?? '');
            return (
              `<span class="${cls.join(' ')} er-fold" title="${escapeHtml(names.join('\n'))}">` +
              `${escapeHtml(erFoldText(names.length))}</span>`
            );
          }
          const c = cols[row.index]!;
          const ref = c.references;
          const badges: { text: string; title: string }[] = [];
          if (c.pk === true) badges.push({ text: 'PK', title: '기본 키' });
          if (ref !== undefined) {
            const target = refTarget(ref);
            if (isUnconfirmedFk(c))
              badges.push({ text: 'FK?', title: `${target}를 가리킨다는 근거를 못 찾은 외래 키` });
            else
              badges.push({
                text: 'FK',
                title: drawnTables.has(ref.table) ? `→ ${target}` : `→ ${target} (이 그림 밖)`,
              });
          }
          if (c.unique === true) badges.push({ text: 'UQ', title: '유일' });
          if (c.nullable === true) badges.push({ text: 'NULL', title: '비어 있을 수 있음' });
          const rowTitle = [c.name, c.type, ...badges.map((x) => x.title)]
            .filter((x): x is string => x !== undefined)
            .join('\n');
          return (
            `<span class="${cls.join(' ')}" data-column="${escapeHtml(c.name)}" title="${escapeHtml(rowTitle)}">` +
            `<span class="er-n">${escapeHtml(c.name)}</span>` +
            badges
              .map(
                (x) =>
                  `<span class="er-b${x.text === 'FK?' ? ' unconfirmed' : ''}">${x.text}</span>`,
              )
              .join('') +
            `<span class="er-ty">${c.type !== undefined ? escapeHtml(c.type) : ''}</span></span>`
          );
        })
        .join('');
      const aria =
        `${tname}, 테이블, 컬럼 ${t.total}개` +
        (cols.length > 0 ? `: ${columnAria(cols)}` : '') +
        (qs > 0 ? `, 확인할 질문 ${qs}개` : '');
      const tooltip = n.displayName === undefined ? n.label : `${n.displayName}\n${n.label}`;
      return (
        `<div class="node k-db_table er-table" data-node-id="${escapeHtml(t.id)}" role="button" tabindex="0" ` +
        `aria-label="${escapeHtml(aria)}" title="${escapeHtml(tooltip)}" ` +
        `style="left:${round2(b.x + ox)}px;top:${round2(b.y + oy)}px;width:${b.width}px;height:${b.height}px">` +
        `<span class="er-head"><span class="kc">${iconUse('i-db_table')}${escapeHtml(NODE_KIND_SHORT.db_table)}</span>` +
        `<span class="nm"><span class="t">${escapeHtml(tname)}</span>${isGuess(n) ? `<span class="guess">${INFERRED_BADGE}</span>` : ''}</span>` +
        (qs > 0
          ? `<span class="qb" title="확인할 질문">${iconUse('u-question')}${qs}</span>`
          : '') +
        `</span>` +
        (rows !== '' ? rows : `<span class="er-row er-fold">컬럼을 못 찾았어요</span>`) +
        `</div>`
      );
    })
    .join('');
  return viewSection(levelId, projection, width, height, '', links, cards);
}

const INFRA_VENDOR_NAME: Record<CloudProvider, string> = {
  aws: 'AWS',
  gcp: 'Google Cloud',
  azure: 'Azure',
};
// 출처 한 줄이 캔버스 아래에 들어갈 자리
const INFRA_CREDIT_H = 28;

/** 공식 아이콘을 하나라도 받은 벤더. 출처 줄에 이 벤더만 적는다 */
function officialVendors(infra: InfraLayout, icons: IconSet | undefined): CloudProvider[] {
  const used = new Set<CloudProvider>();
  for (const key of infra.iconKeys) {
    if (icons?.icons[key]?.source === 'official')
      used.add(key.slice(0, key.indexOf(':')) as CloudProvider);
  }
  return (['aws', 'gcp', 'azure'] as const).filter((v) => used.has(v));
}

/** 인프라 레벨의 공식 아이콘 수. html 루트 data-icons와 render 응답 iconStats가 같은 수를 쓴다 */
export function infraIconCounts(
  infra: InfraLayout,
  icons: IconSet | undefined,
): { official: number; fallback: number } {
  const official = infra.iconKeys.filter((k) => icons?.icons[k]?.source === 'official').length;
  return { official, fallback: infra.iconKeys.length - official };
}

function infraCardOf(
  level: DrillLevel,
  nodeById: ReadonlyMap<string, ArchitectureNode>,
): InfraCard {
  const infra = level.infra!;
  const vendors = (['aws', 'gcp', 'azure'] as const).filter(
    (v) => infra.boxes.some((b) => b.vendor === v) || infra.tiles.some((t) => t.vendor === v),
  );
  return {
    level: level.id,
    title: level.title,
    vendors:
      vendors.length > 0 ? vendors.map((v) => INFRA_VENDOR_NAME[v]).join(', ') : '클라우드 미지정',
    nodes: level.nodeIds.filter((id) => nodeById.has(id)).length,
    edges: infra.edges.length,
  };
}

/**
 * 인프라 레벨. 벤더 박스를 겹겹이 두르고 그 안에 아이콘 타일을 세운 뒤 직각 선으로 잇는다(stack-diagram 꼴).
 * 타일은 `.node`, 선은 `.link`라 서랍과 검색, 강조가 다른 레벨과 같이 돈다. 박스 라벨도 IR 노드면 `.node`라 누르면 서랍이 열린다
 */
function renderInfraSection(
  level: DrillLevel,
  nodeById: ReadonlyMap<string, ArchitectureNode>,
  icons: IconSet | undefined,
  maskText: (text: string) => string,
): string {
  const infra = level.infra!;
  const name = (id: string): string => {
    const n = nodeById.get(id);
    return n ? nodeName(n) : id;
  };
  const official = (key: string | undefined): string | undefined => {
    const hit = key !== undefined ? icons?.icons[key] : undefined;
    return hit?.source === 'official' ? hit.dataUri : undefined;
  };
  const boxName = new Map(
    infra.boxes.map(
      (b) => [b.id, b.nodeId !== undefined ? name(b.nodeId) : maskText(b.label)] as const,
    ),
  );
  const boxes = infra.boxes
    .map((b) => {
      const uri = official(b.iconKey);
      const cloud = b.cls.endsWith(' cloud');
      const img = uri !== undefined ? `<img src="${uri}" alt="">` : cloud ? iconUse('u-cloud') : '';
      const label = b.nodeId !== undefined ? name(b.nodeId) : maskText(b.label);
      const n = b.nodeId !== undefined ? nodeById.get(b.nodeId) : undefined;
      const head =
        n !== undefined
          ? `<span class="g-label node k-${displayKindOf(n)}" data-node-id="${escapeHtml(n.id)}" role="button" tabindex="0" ` +
            `aria-label="${escapeHtml(`${label}, ${NODE_KIND_TEXT[displayKindOf(n)]}`)}" title="${escapeHtml(n.displayName === undefined ? n.label : `${n.displayName}\n${n.label}`)}">`
          : `<span class="g-label">`;
      return (
        `<div class="group ${b.cls}${img === '' ? ' noimg' : ''}" data-box-id="${escapeHtml(maskText(b.id))}" ` +
        `style="left:${b.x}px;top:${b.y}px;width:${b.width}px;height:${b.height}px">` +
        `${head}${img}<span>${escapeHtml(label)}</span></span></div>`
      );
    })
    .join('');
  const links = infra.edges
    .map((e) => {
      const kindText = EDGE_KIND_TEXT[e.kind];
      const aria = `${kindText}: ${name(e.from)} → ${name(e.to)}`;
      const cls = `edge ${e.aws ? 'aws' : 'n'}${e.lineStyle === 'dashed' ? ' dash' : ''}`;
      const { x, y, anchor } = e.labelAt;
      return (
        `<g class="link e-${e.kind}" data-from="${escapeHtml(e.from)}" data-to="${escapeHtml(e.to)}" data-link-id="${escapeHtml(e.id)}" ` +
        `tabindex="0" role="button" aria-label="${escapeHtml(aria)}"><title>${escapeHtml(aria)}</title>` +
        `<path class="hit" d="${e.d}" stroke-width="12"/>` +
        `<path class="${cls}" data-edge-id="${escapeHtml(e.id)}" d="${e.d}" marker-end="url(#${e.aws ? 'ia-open' : 'ia-ar'})"/>` +
        `<text class="el" x="${round2(x)}" y="${round2(y)}" text-anchor="${anchor}">${escapeHtml(kindText)}</text></g>`
      );
    })
    .join('');
  const tiles = infra.tiles
    .map((t) => {
      const n = nodeById.get(t.id);
      if (n === undefined) return '';
      const dk = displayKindOf(n);
      const uri = official(t.iconKey);
      const engine = datastoreEngine(n);
      const glyph =
        uri !== undefined
          ? `<img src="${uri}" alt="">`
          : engine !== undefined
            ? iconUse(`e-${engine}`, `brand b-${engine}`)
            : iconUse(`i-${dk}`);
      // AWS 서비스 아이콘은 자기 배경 사각형을 품고 있어 흰 타일 없이 그린다
      const bare = uri !== undefined && t.vendor === 'aws';
      const short = chipTextOverride(n) ?? NODE_KIND_SHORT[dk];
      const role = n.engine !== undefined ? `${short} ${n.engine}` : short;
      const label = nodeName(n);
      const home = t.boxId !== undefined ? boxName.get(t.boxId) : undefined;
      const aria =
        `${label}, ${chipTextOverride(n) ?? NODE_KIND_TEXT[dk]}${isGuess(n) ? `, ${INFERRED_BADGE} 이름` : ''}` +
        (home !== undefined ? `, ${home} 안` : '');
      const tooltip = n.displayName === undefined ? n.label : `${n.displayName}\n${n.label}`;
      return (
        `<div class="node inode k-${dk}" data-node-id="${escapeHtml(n.id)}" role="button" tabindex="0" ` +
        `aria-label="${escapeHtml(aria)}" title="${escapeHtml(tooltip)}" style="left:${t.x}px;top:${t.y}px">` +
        `<span class="tile${bare ? ' bare' : ''}">${glyph}</span>` +
        `<span class="name"><span>${escapeHtml(label)}</span></span>` +
        `<span class="role"><span>${escapeHtml(role)}</span></span></div>`
      );
    })
    .join('');
  const credited = officialVendors(infra, icons);
  const width = infra.width;
  const height = infra.height + (credited.length > 0 ? INFRA_CREDIT_H : 0);
  const credit =
    credited.length > 0
      ? `<p class="infra-credit" style="left:${INFRA_CANVAS_LEFT}px;top:${infra.height}px">` +
        `아이콘: ${credited.map((v) => ICON_CREDITS[v]).join(', ')}. 상표는 각 소유자의 것이에요.</p>`
      : '';
  return (
    `<section class="level infra-level" data-level-id="${escapeHtml(level.id)}" aria-label="${escapeHtml(level.title)}" ` +
    `data-w="${width}" data-h="${height}" style="width:${width}px;height:${height}px" hidden>` +
    boxes +
    `<svg class="links" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ` +
    `role="group" aria-label="${escapeHtml(`${level.title} 연결`)}"><defs>` +
    `<marker id="ia-ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">` +
    `<path d="M0 0 L10 5 L0 10 z" fill="context-stroke"/></marker>` +
    `<marker id="ia-open" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">` +
    `<path d="M1 1 L9 5 L1 9" fill="none" stroke="context-stroke" stroke-width="1.5"/></marker></defs>` +
    `<g class="edges">${links}</g></svg>${tiles}${credit}</section>`
  );
}

/** 흐름 단계와 전이마다 열린 질문 수. 카드 배지에 쓴다. 전이 질문은 출발 단계에 센다 */
function flowQuestionCount(
  questions: readonly UnresolvedQuestion[],
  flows: readonly ArchitectureFlow[],
): Map<string, number> {
  const fromOf = new Map(flows.flatMap((f) => f.transitions.map((t) => [t.id, t.from] as const)));
  const out = new Map<string, number>();
  for (const q of questions) {
    const at =
      q.subject.stepId ??
      (q.subject.transitionId !== undefined ? fromOf.get(q.subject.transitionId) : undefined);
    if (at !== undefined) out.set(at, (out.get(at) ?? 0) + 1);
  }
  return out;
}

/** 클라이언트가 서랍과 흐름 버튼에 쓰는 흐름 데이터. 그린 단계와 전이만 싣는다 */
function flowPayload(
  levels: readonly FlowLevel[],
  flows: readonly ArchitectureFlow[],
  questions: readonly UnresolvedQuestion[],
  mask: (text: string) => string,
) {
  const byId = new Map(flows.map((f) => [f.id, f]));
  // 패널에서 그 단계나 전이에 걸린 질문을 바로 보여주려고 문장만 붙인다. 배지 숫자만으로는 무엇을 물어야 하는지 모른다
  const asked = new Map<string, string[]>();
  const ask = (key: string, text: string): void => {
    asked.set(key, [...(asked.get(key) ?? []), text]);
  };
  for (const q of questions) {
    if (q.subject.stepId !== undefined) ask(`s:${q.subject.stepId}`, q.question);
    else if (q.subject.transitionId !== undefined) ask(`t:${q.subject.transitionId}`, q.question);
  }
  const withQuestions = <T extends { id: string }>(prefix: string, item: T) => {
    const list = asked.get(`${prefix}:${item.id}`);
    return list ? { ...item, questions: list } : item;
  };
  return levels.map((l) => {
    const f = byId.get(l.flowId)!;
    const drawnSteps = new Set(l.layout.steps.map((b) => b.id));
    const pathOf = new Map(l.layout.steps.map((b) => [b.id, b.path]));
    const drawnTransitions = new Set(l.layout.transitions.map((r) => r.id));
    return {
      level: l.id,
      id: f.id,
      ...(f.service !== undefined ? { service: f.service } : {}),
      title: f.title,
      ...(f.description !== undefined ? { description: f.description } : {}),
      // 패널은 상태 값을 글자로만 쓰므로 키와 값을 같은 규칙으로 가려도 이름 찾기가 맞물린다
      ...(f.stateLabels !== undefined
        ? {
            stateLabels: Object.fromEntries(
              Object.entries(f.stateLabels).map(([k, v]) => [mask(k), v]),
            ),
          }
        : {}),
      actors: f.actors,
      steps: f.steps
        .filter((st) => drawnSteps.has(st.id))
        .map((st) =>
          withQuestions('s', {
            ...st,
            ...(st.state !== undefined ? { state: mask(st.state) } : {}),
            path: pathOf.get(st.id)!,
          }),
        ),
      transitions: f.transitions
        .filter((t) => drawnTransitions.has(t.id))
        .map((t) => withQuestions('t', t)),
    };
  });
}

function renderLegend(
  nodes: ArchitectureNode[],
  edges: ArchitectureEdge[],
  drill: boolean,
  generatedAt: string,
  nodeCount: number,
  edgeCount: number,
  hasFlows = false,
  hasDecisions = false,
): string {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const line = (extra: string): string =>
    `<svg width="36" height="12" aria-hidden="true"><line x1="3" y1="6" x2="33" y2="6" ${extra}/></svg>`;
  const kinds = [...new Set(nodes.map(displayKindOf))]
    .sort(compareStr)
    .map(
      (k) =>
        `<li><span class="swatch k-${k}">${iconUse(`i-${k}`)}</span><span class="kc k-${k}">${escapeHtml(NODE_KIND_SHORT[k])}</span>${escapeHtml(NODE_KIND_TEXT[k])}</li>`,
    )
    .join('');
  return (
    `<div id="legend" class="pop" role="dialog" aria-label="범례" tabindex="-1" hidden>` +
    `<h3>선</h3><ul class="legend-lines">` +
    `<li>${line('stroke-width="2"')}실선: 코드나 스펙으로 확인한 연결</li>` +
    `<li>${line(`stroke-width="2" stroke-dasharray="${DASHED_PATTERN}"`)}점선: 문서나 사람 말, 실제 조회로만 확인한 연결</li>` +
    (edges.some((e) => crossesAccount(nodeById, e))
      ? `<li>${line('stroke-width="2" class="x-account-line"')}색 선: 클라우드 계정을 넘는 연결</li>`
      : '') +
    (drill
      ? `<li>${line('stroke-width="6"')}굵은 선: 여러 연결을 묶은 선이에요. 올리면 묶인 수가 보여요</li>`
      : '') +
    (hasFlows
      ? `<li>${line('stroke-width="2" class="side-line"')}주황 선: 흐름에서 정상 흐름을 벗어나는 옆 흐름</li>` +
        `<li><span class="swatch-step"></span>점선 테두리 카드: 기획 문서로만 확인한 흐름 단계</li>`
      : '') +
    (hasDecisions
      ? `<li><span class="swatch-decision"></span>마름모: 조건에 따라 길이 갈리는 갈림길</li>`
      : '') +
    `</ul>` +
    (kinds ? `<h3>항목</h3><ul class="legend-kinds">${kinds}</ul>` : '') +
    `<p class="foot">만든 시각 ${escapeHtml(generatedAt)}<br>항목 ${nodeCount}개, 연결 ${edgeCount}개</p></div>`
  );
}

function renderQuestions(
  questions: UnresolvedQuestion[],
  nodeById: Map<string, ArchitectureNode>,
  allEdges: ArchitectureEdge[],
  flows: readonly ArchitectureFlow[],
  drawnSteps: ReadonlySet<string>,
  messages: readonly ProjectionMessage[] = [],
): string {
  const edgeById = new Map(allEdges.map((e) => [e.id, e]));
  const messageById = new Map(messages.map((m) => [m.id, m]));
  const stepById = new Map(flows.flatMap((f) => f.steps.map((st) => [st.id, st] as const)));
  const transitionById = new Map(
    flows.flatMap((f) => f.transitions.map((t) => [t.id, t] as const)),
  );
  const stepName = (id: string): string => stepById.get(id)?.label ?? id;
  const nameOr = (id: string): string => {
    const node = nodeById.get(id);
    return node ? nodeName(node) : id;
  };
  const items = questions
    .map((q) => {
      let subject: string | undefined;
      let target: string | undefined;
      const { nodeId, edgeId, stepId, transitionId, messageId } = q.subject;
      // 전이 질문은 출발 단계로 데려간다. 선은 카드처럼 고를 자리가 없어서다
      if (stepId !== undefined) {
        subject = stepName(stepId);
        if (drawnSteps.has(stepId)) target = stepId;
      } else if (transitionId !== undefined) {
        const t = transitionById.get(transitionId);
        if (t) {
          subject = `${stepName(t.from)} → ${stepName(t.to)}`;
          target = drawnSteps.has(t.from) ? t.from : drawnSteps.has(t.to) ? t.to : undefined;
        } else {
          subject = transitionId;
        }
      } else if (nodeId !== undefined) {
        subject = nameOr(nodeId);
        if (nodeById.has(nodeId)) target = nodeId;
      } else if (edgeId !== undefined) {
        const edge = edgeById.get(edgeId);
        if (edge) {
          subject = `${nameOr(edge.from)} → ${nameOr(edge.to)}`;
          target = nodeById.has(edge.from)
            ? edge.from
            : nodeById.has(edge.to)
              ? edge.to
              : undefined;
        } else {
          subject = edgeId;
        }
      } else if (messageId !== undefined) {
        const m = messageById.get(messageId);
        subject = m ? `${nameOr(m.from)} → ${nameOr(m.to)}: ${m.label}` : messageId;
      }
      const attr = target !== undefined ? ` data-node-id="${escapeHtml(target)}"` : ' disabled';
      return (
        `<li><button type="button" class="q"${attr}>` +
        (subject !== undefined ? `<span class="q-subj">${escapeHtml(subject)}</span>` : '') +
        `<span class="q-text">${escapeHtml(q.question)}</span></button></li>`
      );
    })
    .join('');
  const body =
    questions.length > 0
      ? `<ul class="q-list">${items}</ul>`
      : '<p class="empty">지금은 확인할 질문이 없어요.</p>';
  return (
    `<div id="questions" class="pop" role="dialog" aria-label="확인할 질문" tabindex="-1" hidden>` +
    `<h3>확인할 질문 ${questions.length}개</h3>${body}</div>`
  );
}

/** 그림에 나오는 환경. 둘 이상일 때만 고르는 버튼을 단다 */
function environmentsOf(nodes: readonly ArchitectureNode[]): string[] {
  const envs = new Set<string>();
  for (const n of nodes) if (n.environment !== undefined) envs.add(n.environment);
  return [...envs].sort((a, b) => compareEnvironment(a, b));
}

// 처음엔 prod만 켠다. 장애나 배포 경로를 볼 때 사람이 먼저 찾는 게 prod라서다. prod가 없으면 맨 앞 환경을 켠다
function renderEnvPicker(envs: readonly string[]): string {
  if (envs.length < 2) return '';
  const on = envs.includes('prod') ? 'prod' : envs[0]!;
  const buttons = envs
    .map(
      (e) =>
        `<button type="button" class="btn" data-env="${escapeHtml(e)}" aria-pressed="${e === on}">${escapeHtml(e)}</button>`,
    )
    .join('');
  return `<div id="env-picker" class="seg env-picker" role="group" aria-label="보일 환경" title="보일 환경 고르기">${buttons}</div>`;
}

function renderBar(
  title: string,
  drill: boolean,
  generatedAt: string,
  nodeCount: number,
  edgeCount: number,
  questionCount: number,
  envs: readonly string[],
  hasFlows: boolean,
  hasViews = false,
  docCoverage?: { covered: number; total: number },
): string {
  const qClass = questionCount > 0 ? 'n warn' : 'n';
  return (
    `<header class="bar">` +
    `<h1>${escapeHtml(title)}</h1>` +
    `<nav id="crumbs" class="crumbs" aria-label="위치"${drill ? '' : ' hidden'}><span class="here" aria-current="page">전체</span></nav>` +
    `<span id="focus-chip" class="focus-chip" hidden>${iconUse('u-focus')}<span>포커스:</span><b id="focus-name"></b>` +
    `<button type="button" id="focus-clear" aria-label="포커스 해제" title="포커스 해제 (Esc)">${iconUse('u-close')}</button></span>` +
    `<div class="spacer"></div>` +
    `<button type="button" class="btn" id="focus-btn" hidden title="고른 항목과 이어진 것만 보기 (F)">${iconUse('u-focus')}<span class="label">포커스</span></button>` +
    (hasFlows
      ? `<button type="button" class="btn" id="flow-btn" hidden aria-haspopup="dialog" aria-expanded="false" aria-controls="flow-pop" ` +
        `title="이 서비스를 쓰는 사람 쪽 흐름 보기">${iconUse('u-flow')}<span class="label">흐름</span></button>`
      : '') +
    (hasViews
      ? `<button type="button" class="btn" id="views-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="views" ` +
        `title="질문 하나에 답하는 그림 보기">${iconUse('u-flow')}<span class="label">질문별 그림</span></button>`
      : '') +
    renderEnvPicker(envs) +
    `<label class="search">${iconUse('u-search')}<input id="search" type="search" placeholder="이름으로 찾기" aria-label="이름으로 찾기" autocomplete="off" spellcheck="false"` +
    (drill
      ? ` title="이름으로 찾기 (/ 또는 ⌘K)" role="combobox" aria-expanded="false" aria-controls="search-list" aria-autocomplete="list"`
      : '') +
    `><span id="search-count" class="count" aria-live="polite"></span></label>` +
    // 드릴다운은 모든 레벨에서 찾는다. 목록은 툴바 아래에 띄우고 자리는 스크립트가 검색창에 맞춘다
    (drill
      ? '<ul id="search-list" class="search-list" role="listbox" aria-label="모든 레벨에서 찾은 카드" hidden></ul>'
      : '') +
    `<div class="seg" role="group" aria-label="크기">` +
    `<button type="button" class="btn icon" id="zoom-out" aria-label="작게 보기" title="작게 보기 (-)">${iconUse('u-minus')}</button>` +
    `<span id="zoom-level" class="zoom-level" aria-live="polite">100%</span>` +
    `<button type="button" class="btn icon" id="zoom-in" aria-label="크게 보기" title="크게 보기 (+)">${iconUse('u-plus')}</button></div>` +
    `<button type="button" class="btn" id="zoom-fit" title="화면에 맞추기 (0)">${iconUse('u-fit')}<span class="label">맞춤</span></button>` +
    `<button type="button" class="btn" id="legend-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="legend">${iconUse('u-legend')}<span class="label">범례</span></button>` +
    `<button type="button" class="btn" id="q-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="questions">${iconUse('u-question')}<span class="label">확인할 질문</span><span class="${qClass}">${questionCount}</span></button>` +
    `<details class="theme-pop"><summary class="btn">테마</summary>${themeSwitchHtml()}</details>` +
    `<span class="meta" title="만든 시각 ${escapeHtml(generatedAt)}"><span>항목 ${nodeCount}</span><span>연결 ${edgeCount}</span>` +
    (docCoverage !== undefined
      ? `<span title="문서가 붙은 서비스, 앱, 모듈, 기능, 화면">문서 있음 ${docCoverage.covered}/${docCoverage.total}</span>`
      : '') +
    `</span>` +
    `</header>`
  );
}

const clientScripts = new Map<string, string>();

/** 칩 글자와 설명, 레인 제목은 IR이 쓰는 팩 것만 싣는다. 팩을 더해도 그 팩을 안 쓰는 그림의 바이트가 그대로다 */
function clientScriptFor(
  vocab: Vocabulary,
  rootFlows: boolean,
  views: boolean,
  mixedBundles: boolean,
  sequences: boolean,
  flowBranches: boolean,
  captures: boolean,
  infra = false,
): string {
  const key = `${vocab.packIds.join(',')}|${rootFlows}|${views}|${mixedBundles}|${sequences}|${flowBranches}|${captures}|${infra}`;
  const hit = clientScripts.get(key);
  if (hit !== undefined) return hit;
  const pick = <T>(table: Record<string, T>, keys: Iterable<string>): Record<string, T> =>
    Object.fromEntries([...keys].map((k) => [k, table[k]!]));
  const script = renderClientScript({
    kindShort: pick(NODE_KIND_SHORT, Object.keys(vocab.looks)),
    hostShort: MICRO_HOST_SHORT,
    kindText: {
      ...pick(NODE_KIND_TEXT, Object.keys(vocab.looks)),
      ...pick(EDGE_KIND_TEXT, [...Object.keys(vocab.edgeKinds), 'contains']),
    },
    kindAbout: {
      ...pick(NODE_KIND_ABOUT, Object.keys(vocab.looks)),
      ...pick(EDGE_KIND_ABOUT, [...Object.keys(vocab.edgeKinds), 'contains']),
    },
    evidenceText: EVIDENCE_TYPE_TEXT,
    // 바깥 맥락 레인은 팩과 무관하게 service와 server 레벨에 선다. 포커스 화면이 제목을 찾을 수 있게 늘 싣는다
    laneTitles: pick(
      LANE_TITLES,
      new Set([...Object.keys(vocab.lanes), ...OUTSIDE_LANES]),
    ) as typeof LANE_TITLES,
    laneAbout: pick(LANE_ABOUT, Object.keys(vocab.lanes)),
    stageLaneAbout: STAGE_LANE_ABOUT,
    inferredBadge: INFERRED_BADGE,
    platformChip: PLATFORM_CHIP_TEXT,
    platformName: PLATFORM_NAME,
    webHostingChip: WEB_HOSTING_CHIP_TEXT,
    webHostingName: WEB_HOSTING_NAME,
    backwardKinds: [...FLAT_BACKWARD_EDGE_KINDS]
      .filter((k) => k in vocab.edgeKinds)
      .sort(compareStr),
    components: 'component' in vocab.nodeKinds,
    rootFlows,
    views,
    mixedBundles,
    sequences,
    ...(flowBranches ? { flowBranches } : {}),
    ...(captures ? { captures } : {}),
    ...(infra ? { infra } : {}),
    docs: vocab.packIds.includes('knowledge'),
  });
  clientScripts.set(key, script);
  return script;
}

/** 그림 단추가 여는 목록. 링크라서 주소 해시로 바로 그 레벨로 간다 */
function renderViewsPop(views: { level: string; projection: ArchitectureProjection }[]): string {
  const items = views
    .map(
      (v) =>
        `<li><a href="#/level/${encodeURIComponent(v.level)}"><b>${escapeHtml(v.projection.title)}</b>` +
        `<span>${escapeHtml(v.projection.question)}</span></a></li>`,
    )
    .join('');
  return `<div id="views" class="pop" role="dialog" aria-label="질문별 그림" tabindex="-1" hidden><h3>질문별 그림</h3><ul class="flow-list view-list">${items}</ul></div>`;
}

interface PageSpec {
  ir: ArchitectureIr;
  payload: ReturnType<typeof buildPayload> & Record<string, unknown>;
  sections: string;
  drill: boolean;
  /** 그린 흐름. 공유본이면 가린 사본이다 */
  flows?: { flows: ArchitectureFlow[]; drawnSteps: Set<string> };
  /** 그린 투영. 있을 때만 그림 단추와 메시지 서랍 코드를 싣는다 */
  views?: { level: string; projection: ArchitectureProjection }[];
  /** 근거가 섞인 묶음 선이 있으면 true. 그때만 그 표시 코드를 싣는다 */
  mixedBundles?: boolean;
  /** 순서도마다 따라가기 단계 목록. 있을 때만 보기 전환 단추와 그 코드를 싣는다 */
  sequences?: string[];
  /** 상태 흐름 그림이 있으면 true. 그때만 그 스타일을 싣는다 */
  lifecycles?: boolean;
  /** 서비스 블루프린트가 있으면 true. 그때만 그 스타일을 싣는다 */
  blueprints?: boolean;
  /** 테이블 관계 그림이 있으면 true. 그때만 그 스타일을 싣는다 */
  ers?: boolean;
  /** 라벨 단 묶음 테두리가 있으면 true. 그때만 그 스타일을 싣는다 */
  frameLabels?: boolean;
  /** 인프라 레벨이 있을 때 그 아이콘 수. 있을 때만 인프라 스타일과 코드를 싣는다 */
  infra?: { official: number; fallback: number };
  /** CSP 정책을 고른다. 공유본은 통신을 막는다 */
  audience: ArchitectureAudience;
}

function renderPage({
  audience,
  ir,
  payload,
  sections,
  drill,
  flows,
  views,
  mixedBundles = false,
  sequences = [],
  lifecycles = false,
  blueprints = false,
  ers = false,
  frameLabels = false,
  infra,
}: PageSpec): string {
  const title = viewTitle(ir);
  const vocab = irVocabulary(ir);
  const nodeById = new Map(payload.nodes.map((n) => [n.id, n]));
  const hasFlows = flows !== undefined && flows.flows.length > 0;
  const hasViews = views !== undefined && views.length > 0;
  const hasSequences = sequences.length > 0;
  const drawnFlows = flows?.flows ?? [];
  const hasDecisions = drawnFlows.some((f) =>
    f.steps.some((st) => st.kind === 'decision' && flows!.drawnSteps.has(st.id)),
  );
  // 누른 것과 조건, 갈림길, 행위자 한 명 띠는 그 흐름이 있을 때만 CSS와 코드를 싣는다. 예전 흐름 그림의 바이트를 지키려고서다
  const flowBranches =
    hasDecisions ||
    drawnFlows.some((f) =>
      f.transitions.some(
        (t) =>
          (t.trigger !== undefined || t.condition !== undefined) &&
          flows!.drawnSteps.has(t.from) &&
          flows!.drawnSteps.has(t.to),
      ),
    );
  const soloActor = drawnFlows.some((f) => f.actors.length === 1);
  const hasCaptures = ir.nodes.some((n) => n.capture !== undefined);
  const styleBody = `${renderCss(vocab)}${drill ? `\n${DRILL_CSS}` : ''}${hasViews ? `\n${VIEW_CSS}` : ''}${hasSequences ? `\n${SEQ_VIEW_CSS}` : ''}${vocab.packIds.includes('knowledge') ? `\n${DOC_CSS}` : ''}${hasCaptures ? `\n${CAPTURE_CSS}` : ''}${flowBranches || soloActor ? `\n${FLOW_BRANCH_CSS}` : ''}${lifecycles ? `\n${LIFECYCLE_CSS}` : ''}${blueprints ? `\n${BLUEPRINT_CSS}` : ''}${ers ? `\n${ER_CSS}` : ''}${frameLabels ? `\n${FRAME_LABEL_CSS}` : ''}${infra !== undefined ? `${hasViews ? '' : `\n${VIEW_STRIP_CSS}`}\n${INFRA_CSS}` : ''}${audience === 'private' ? `\n${LIVE_FORM_CSS}` : ''}`;
  // 라이브 Ask 스크립트는 본인용에만 싣는다. 공유본에는 글자 하나 들어가지 않고 CSP도 connect-src 'none' 그대로다
  const liveScript = audience === 'private' ? renderLiveScript() : null;
  const clientScript = clientScriptFor(
    vocab,
    hasFlows && flows.flows.some((f) => f.service === undefined),
    hasViews,
    mixedBundles,
    hasSequences,
    flowBranches,
    hasCaptures,
    infra !== undefined,
  );
  return [
    '<!doctype html>',
    infra !== undefined
      ? `<html lang="ko" data-icons="official:${infra.official} fallback:${infra.fallback}">`
      : '<html lang="ko">',
    '<head>',
    '<meta charset="utf-8">',
    cspMeta(audience, {
      scripts: [THEME_BOOT_SCRIPT, clientScript, ...(liveScript ? [liveScript] : [])],
      styles: [styleBody],
    }),
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<script>${THEME_BOOT_SCRIPT}</script>`,
    `<style>${styleBody}</style>`,
    '</head>',
    '<body>',
    renderIconSprite(vocab, infra !== undefined ? { infra: true } : {}),
    renderBar(
      title,
      drill,
      ir.generatedAt,
      payload.nodes.length,
      payload.edges.length,
      payload.unresolved.length,
      environmentsOf(payload.nodes),
      hasFlows,
      hasViews,
      docCoverageOf(payload.nodes, payload.docOverlay),
    ),
    '<div class="main">',
    // 그림 칸. 개요를 열면 옆 칸만큼 좁아진다. 드릴다운이면 위에 단계 머리를 두고 스크립트가 글자를 채운다
    '<div class="canvas-col">',
    drill
      ? '<header id="level-head" class="level-head">' +
        '<span class="lh-kind"></span><h2 class="lh-title" aria-live="polite"></h2><p class="lh-sum" hidden></p></header>'
      : '',
    '<div id="stage" class="stage" aria-label="구조도">',
    '<div id="viewport" class="viewport">',
    sections,
    '<section id="pair" class="level pair" aria-live="polite" hidden></section>',
    '<section id="focus" class="level focus-view" aria-live="polite" hidden></section>',
    '</div>',
    '</div>',
    '</div>',
    `<p id="hint" class="hint"><span>${drill ? HINT_DRILL : HINT_FLAT}</span>` +
      `<button type="button" id="hint-close" aria-label="안내 닫기">${iconUse('u-close')}</button></p>` +
      (hasSequences ? `\n${renderSequenceUi(sequences)}` : ''),
    '<details id="sheet" class="sheet" hidden><summary id="sheet-title">세부 연결</summary><div id="sheet-body" class="scroll"></div></details>',
    // 개요는 스크립트가 레벨마다 채운다. 넓은 화면에서는 그림 옆 칸, 좁은 화면에서는 접어 둔 아래 시트다
    '<details id="overview" class="overview"><summary>개요</summary><div id="overview-body" class="ov-body"></div></details>',
    '<aside id="drawer" class="drawer" role="dialog" aria-modal="false" aria-labelledby="drawer-title" aria-hidden="true" inert>' +
      `<button type="button" id="drawer-close" class="btn icon dr-close" aria-label="닫기">${iconUse('u-close')}</button>` +
      '<div id="panel" class="panel" aria-live="polite"></div></aside>',
    '</div>',
    renderLegend(
      payload.nodes,
      payload.edges,
      drill,
      ir.generatedAt,
      payload.nodes.length,
      payload.edges.length,
      hasFlows,
      hasDecisions,
    ),
    renderQuestions(
      payload.unresolved,
      nodeById,
      ir.edges,
      flows?.flows ?? [],
      flows?.drawnSteps ?? new Set(),
      views?.flatMap((v) => v.projection.messages),
    ),
    (hasFlows
      ? '<div id="flow-pop" class="pop" role="dialog" aria-label="흐름 고르기" tabindex="-1" hidden><h3>흐름</h3><ul class="flow-list"></ul></div>'
      : '') + (hasViews ? `\n${renderViewsPop(views)}` : ''),
    `<script id="ir" type="application/json">${embedJson(stableStringify(payload))}</script>`,
    `<script>${clientScript}</script>`,
    ...(liveScript ? [`<script>${liveScript}</script>`] : []),
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/**
 * 검증된 IR과 서버 레이아웃으로 외부 의존 없는 단일 HTML을 만든다.
 * 같은 입력이면 같은 바이트가 나온다. shared면 private 근거를 가린 사본으로 그린다.
 */
export function renderArchitectureHtml(
  validated: ValidatedIr,
  layout: LayoutResult,
  opts: RenderArchitectureHtmlOptions,
): string {
  const shared = opts.audience === 'shared';
  const ir = shared ? redactForSharing(validated.ir) : validated.ir;
  const payload = buildPayload(ir, validated, shared);
  const section = renderLevelSection({
    levelId: ROOT_LEVEL_ID,
    svgId: 'canvas',
    title: viewTitle(ir),
    nodes: payload.nodes,
    edges: payload.edges.map(asCanvasEdge),
    layout: shared ? maskLayoutText(layout) : layout,
    enter: {},
    hidden: false,
    services: payload.services,
    microHosts: new Set(payload.microHosts ?? []),
    ...docCoverSpec(payload.nodes, payload.docOverlay),
    ...(opts.reader !== undefined ? { reader: opts.reader } : {}),
  });
  return renderPage({ audience: opts.audience, ir, payload, sections: section, drill: false });
}

/**
 * 전체 검색 색인. 노드 id → 그 카드가 놓인 레벨 id 목록이다. 카드가 안에 선 레벨을 먼저 두고
 * 바깥 맥락으로만 선 레벨은 뒤에 둔다. 검색 결과를 고르면 클라이언트가 첫 레벨로 간다
 */
function nodeLevelIndex(
  levels: readonly DrillLevel[],
  nodeById: ReadonlyMap<string, ArchitectureNode>,
): Record<string, string[]> {
  const inside = new Map<string, string[]>();
  const outside = new Map<string, string[]>();
  for (const l of levels) {
    const out = new Set([...(l.outside?.from ?? []), ...(l.outside?.to ?? [])]);
    for (const id of l.nodeIds) {
      if (!nodeById.has(id)) continue;
      const into = out.has(id) ? outside : inside;
      const list = into.get(id);
      if (list === undefined) into.set(id, [l.id]);
      else list.push(l.id);
    }
  }
  const index: Record<string, string[]> = {};
  for (const id of [...new Set([...inside.keys(), ...outside.keys()])].sort(compareStr)) {
    index[id] = [...(inside.get(id) ?? []), ...(outside.get(id) ?? [])];
  }
  return index;
}

/** 덩어리 대표 카드 이름 줄. 글자 폭을 넘기 전까지 이름을 잇고 남은 장수는 "외 N개"로 적는다 */
function chunkDesc(chunk: DrillChunk, nodeById: ReadonlyMap<string, ArchitectureNode>): string {
  const picked: string[] = [];
  for (const id of chunk.topIds) {
    const node = nodeById.get(id);
    if (node === undefined) continue;
    const next = [...picked, nodeName(node)].join(', ');
    if (picked.length > 0 && textUnits(next) > CHUNK_DESC_MAX_UNITS) break;
    picked.push(nodeName(node));
  }
  const rest = chunk.memberIds.length - picked.length;
  if (picked.length === 0) return `카드 ${chunk.memberIds.length}개`;
  return rest > 0 ? `${picked.join(', ')} 외 ${rest}개` : picked.join(', ');
}

/**
 * 드릴다운 HTML. 레벨마다 미리 그린 캔버스를 한 파일에 넣고 하나만 보이게 한다.
 * 같은 입력이면 같은 바이트가 나온다. shared면 private 근거를 가린 사본으로 그린다.
 */
export function renderDrilldownHtml(
  validated: ValidatedIr,
  drilldownIn: Drilldown,
  opts: RenderArchitectureHtmlOptions,
): string {
  const shared = opts.audience === 'shared';
  const ir = shared ? redactForSharing(validated.ir) : validated.ir;
  const maskText = shared ? maskSharedText : (text: string): string => text;
  // 공유본은 캡처를 싣지 않으니 썸네일 자리도 비운다. 자리만 남기면 빈 칸이 어디 있는지 드러난다
  const drilldown: Drilldown = shared
    ? {
        ...drilldownIn,
        flows: drilldownIn.flows.map((l) =>
          l.layout.steps.some((b) => b.thumb !== undefined)
            ? {
                ...l,
                layout: computeFlowLayout(
                  l.flow,
                  validated.drawableStepIds,
                  validated.drawableTransitionIds,
                ),
              }
            : l,
        ),
      }
    : drilldownIn;
  const captureOf = new Map(
    ir.nodes.flatMap((n) =>
      n.capture !== undefined
        ? [[n.id, { image: n.capture.image, label: nodeName(n) }] as const]
        : [],
    ),
  );
  const base = buildPayload(ir, validated, shared);
  const docCover = docCoverSpec(base.nodes, base.docOverlay);
  const nodeById = new Map(base.nodes.map((n) => [n.id, n]));
  // 레벨 제목은 원본 이름으로 지었으므로 공유본에서는 노드 이름과 같이 가린다
  const masked = drilldown.levels.map((l) =>
    shared
      ? {
          ...l,
          title: maskSharedText(l.title),
          ...(l.summary !== undefined ? { summary: maskSharedText(l.summary) } : {}),
          ...(l.chunks !== undefined
            ? { chunks: l.chunks.map((c) => ({ ...c, title: maskSharedText(c.title) })) }
            : {}),
          layout: maskLayoutText(l.layout),
        }
      : l,
  );
  // 레인 레벨 요약은 덩어리 카드 설명과 같은 대표 이름 줄이다. 이름은 이미 가린 노드에서 꺼낸다
  const chunkCards: ChunkCard[] = (masked.find((l) => l.id === ROOT_LEVEL_ID)?.chunks ?? []).map(
    (chunk) => ({ chunk, title: chunk.title, desc: chunkDesc(chunk, nodeById) }),
  );
  const descOfLane = new Map(chunkCards.map((c) => [c.chunk.level, c.desc]));
  const levels = masked.map((l) => {
    const desc = descOfLane.get(l.id);
    return l.kind === 'lane' && l.summary === undefined && desc !== undefined
      ? { ...l, summary: desc }
      : l;
  });
  const inner = innerCounts(drilldown.levels, drilldown.enter);
  const payload = {
    ...base,
    levels: levels.map((l) => ({
      id: l.id,
      kind: l.kind,
      ...(l.focusId !== undefined ? { focusId: l.focusId } : {}),
      title: l.title,
      ...(l.summary !== undefined ? { summary: l.summary } : {}),
      trail: l.trail,
      edges: l.edges,
      ...(l.chunks !== undefined
        ? {
            chunks: l.chunks.map((c) => ({
              id: c.id,
              level: c.level,
              title: c.title,
              order: c.order,
              count: c.memberIds.length,
            })),
          }
        : {}),
      ...(l.flatEdges !== undefined ? { flatEdges: l.flatEdges } : {}),
    })),
    enter: drilldown.enter,
    nodeLevels: nodeLevelIndex(levels, nodeById),
    // 공유본이면 ir이 가린 사본이라 일러두기도 가린 글자로 실린다
    ...(ir.note !== undefined && ir.note.trim() !== '' ? { note: ir.note } : {}),
  };
  // 좌표는 원본으로 냈고 글자만 공유본에서 가린다. 단계 id는 가리지 않아 그대로 맞물린다
  const flowById = new Map((ir.flows ?? []).map((f) => [f.id, f]));
  const flowLevels = drilldown.flows.map((l) => ({ level: l, flow: flowById.get(l.flowId)! }));
  const drawnFlows = flowLevels.map((x) => x.flow);
  const drawnSteps = new Set(drilldown.flows.flatMap((l) => l.layout.steps.map((b) => b.id)));
  const questionCount = flowQuestionCount(base.unresolved, drawnFlows);
  const drawableNodes = new Set(base.nodes.map((n) => n.id));
  const flowCount = flowCountByService(drilldown.flows);
  if (flowLevels.length > 0) {
    Object.assign(payload, {
      levels: [
        ...payload.levels,
        ...flowLevels.map(({ level, flow }) => ({
          id: level.id,
          kind: 'flow',
          title: flow.title,
          trail: level.trail,
          edges: [],
        })),
      ],
      flows: flowPayload(drilldown.flows, drawnFlows, base.unresolved, maskText),
    });
  }
  const drawnMessages = validated.drawableMessageIds ?? new Set<string>();
  const drawnViews = validated.drawableProjectionIds ?? new Set<string>();
  const whereOf = whereFn(ir);
  const views = (ir.projections ?? [])
    .filter((p) => drawnViews.has(p.id))
    .map((projection) => ({ level: `${VIEW_LEVEL_PREFIX}${projection.id}`, projection }));
  if (views.length > 0) {
    Object.assign(payload, {
      levels: [
        ...(payload as { levels: unknown[] }).levels,
        ...views.map((v) => ({
          id: v.level,
          kind: 'view',
          title: v.projection.title,
          trail: [ROOT_LEVEL_ID, v.level],
          edges: [],
        })),
      ],
      messages: messagePayload(views, drawnMessages, base.unresolved, ir.edges),
    });
  }
  const sequenceSteps: string[] = [];
  // 좌표는 원본 흐름으로 내고 글자는 그린 쪽(공유본이면 가린 사본) 흐름에서 꺼낸다
  const sourceFlows = new Map((validated.ir.flows ?? []).map((f) => [f.id, f]));
  const lifecycleOf = (p: ArchitectureProjection) => {
    if (p.shape !== 'lifecycle' || p.flow === undefined) return undefined;
    const source = sourceFlows.get(p.flow);
    const drawnFlow = flowById.get(p.flow);
    if (source === undefined || drawnFlow === undefined) return undefined;
    const model = deriveLifecycle(
      source,
      validated.drawableStepIds,
      validated.drawableTransitionIds,
    );
    const text = shared
      ? deriveLifecycle(drawnFlow, validated.drawableStepIds, validated.drawableTransitionIds)
      : model;
    return { model, text, flow: drawnFlow };
  };
  // 칸은 원본 지도로 채우고 글자는 그린 쪽 흐름과 노드에서 꺼낸다. 노드 id는 공유본에서도 그대로라 맞물린다
  const blueprintOf = (p: ArchitectureProjection) => {
    if (p.shape !== 'blueprint' || p.flow === undefined) return undefined;
    const source = sourceFlows.get(p.flow);
    const drawnFlow = flowById.get(p.flow);
    if (source === undefined || drawnFlow === undefined) return undefined;
    const model = deriveBlueprint(source, {
      nodes: validated.ir.nodes,
      edges: validated.ir.edges,
      drawableNodeIds: validated.drawableNodeIds,
      drawableEdgeIds: validated.drawableEdgeIds,
      drawableStepIds: validated.drawableStepIds,
      drawableTransitionIds: validated.drawableTransitionIds,
    });
    return { model, flow: drawnFlow };
  };
  // 테이블과 선 좌표는 원본 노드로 내고 글자는 그린 쪽 노드의 같은 자리 컬럼에서 꺼낸다
  const erOf = (p: ArchitectureProjection) => {
    if (p.shape !== 'er') return undefined;
    const model = deriveEr(p, {
      nodes: validated.ir.nodes,
      drawableNodeIds: validated.drawableNodeIds,
    });
    return model.tables.length > 0 ? model : undefined;
  };
  const rootFlowLinks = flowLevels
    .filter(({ flow }) => flow.service === undefined)
    .map(({ level, flow }) => ({ level: level.id, title: flow.title }))
    .concat(views.map((v) => ({ level: v.level, title: v.projection.title })));
  const infraLevel = levels.find((l) => l.kind === 'infra' && l.infra !== undefined);
  const sections = levels
    .map((l, i) =>
      l.id === INFRA_LEVEL_ID && l.infra !== undefined
        ? renderInfraSection(l, nodeById, opts.icons, maskText)
        : renderLevelSection({
            levelId: l.id,
            svgId: `canvas-${i}`,
            title: l.title,
            nodes: l.nodeIds
              .map((id) => nodeById.get(id))
              .filter((n): n is ArchitectureNode => !!n),
            edges: l.edges,
            layout: l.layout,
            enter: drilldown.enter,
            big: true,
            inner,
            ...(l.id === ROOT_LEVEL_ID && chunkCards.length > 0 ? { chunks: chunkCards } : {}),
            ...(l.outside !== undefined ? { outside: l.outside } : {}),
            ...(l.focusId !== undefined ? { focusId: l.focusId } : {}),
            ...(opts.reader !== undefined ? { reader: opts.reader } : {}),
            hidden: l.id !== ROOT_LEVEL_ID,
            services: base.services,
            microHosts: new Set(base.microHosts ?? []),
            ...docCover,
            flows: flowCount,
            ...(l.id === ROOT_LEVEL_ID &&
            l.nodeIds.length === 0 &&
            chunkCards.length === 0 &&
            rootFlowLinks.length > 0
              ? { emptyLinks: rootFlowLinks }
              : {}),
            ...(l.id === ROOT_LEVEL_ID && infraLevel !== undefined
              ? { infraCard: infraCardOf(infraLevel, nodeById) }
              : {}),
            ...(l.id === ROOT_LEVEL_ID && views.length > 0
              ? {
                  viewStrip: views.map((v) => {
                    const drawn = v.projection.messages.filter((m) => drawnMessages.has(m.id));
                    const life = lifecycleOf(v.projection);
                    const bp = blueprintOf(v.projection);
                    const er = erOf(v.projection);
                    return {
                      ...v,
                      steps: drawn.length,
                      actors:
                        v.projection.participants?.length ??
                        new Set(drawn.flatMap((m) => [m.from, m.to])).size,
                      ...(life !== undefined
                        ? {
                            summary: `상태 ${life.model.states.length}, 전이 ${life.model.transitions.length}`,
                          }
                        : {}),
                      ...(bp !== undefined
                        ? {
                            summary: `단계 ${bp.model.columns.length}, 빈 칸 ${
                              bp.model.columns
                                .flatMap((c) => Object.values(c.cells))
                                .filter((items) => items.length === 0).length
                            }`,
                          }
                        : {}),
                      ...(er !== undefined
                        ? { summary: `테이블 ${er.tables.length}, 외래 키 ${er.links.length}` }
                        : {}),
                    };
                  }),
                }
              : {}),
          }),
    )
    .concat(
      flowLevels.map(({ level, flow }) =>
        renderFlowSection(level, flow, questionCount, drawableNodes, captureOf, maskText),
      ),
    )
    .concat(
      views.map((v) => {
        const p = v.projection;
        const life = lifecycleOf(p);
        if (life !== undefined) {
          const layout = computeLifecycleLayout(life.model);
          return renderLifecycleSection(
            v.level,
            p,
            life.flow,
            life.text,
            layout,
            questionCount,
            maskText,
          );
        }
        const bp = blueprintOf(p);
        if (bp !== undefined) {
          const layout = computeBlueprintLayout(bp.model);
          return renderBlueprintSection(
            v.level,
            p,
            bp.flow,
            bp.model,
            layout,
            nodeById,
            questionCount,
            maskText,
          );
        }
        const er = erOf(p);
        if (er !== undefined) {
          return renderErSection(v.level, p, er, computeErLayout(er), nodeById, base.unresolved);
        }
        if (p.shape === 'dataflow') {
          const layout = computeDataflowLayout(p, drawnMessages, nodeById);
          return renderDataflowSection(v.level, p, layout, nodeById, base.services);
        }
        if (p.shape === 'compare') {
          const layout = computeCompareLayout(p, drawableNodes, nodeById);
          return renderCompareSection(v.level, p, layout, nodeById, base.services);
        }
        const layout = computeSequenceLayout(p, drawnMessages, nodeById, whereOf);
        const section = renderSequenceSection(v.level, p, layout, nodeById, base.services, whereOf);
        const alts = renderSequenceAlts(
          v.level,
          p,
          layout,
          drawnMessages,
          nodeById,
          base.services,
          whereOf,
          ir.edges,
        );
        if (!alts) return section;
        sequenceSteps.push(alts.steps);
        return `${section}\n${alts.sections}`;
      }),
    )
    .join('\n');
  return renderPage({
    audience: opts.audience,
    ir,
    payload,
    sections,
    drill: true,
    ...(flowLevels.length > 0 ? { flows: { flows: drawnFlows, drawnSteps } } : {}),
    ...(views.length > 0 ? { views } : {}),
    mixedBundles: levels.some((l) => l.edges.some((e) => e.inferred !== undefined)),
    ...(sequenceSteps.length > 0 ? { sequences: sequenceSteps } : {}),
    ...(views.some((v) => v.projection.shape === 'lifecycle') ? { lifecycles: true } : {}),
    ...(views.some((v) => v.projection.shape === 'blueprint') ? { blueprints: true } : {}),
    ...(views.some((v) => v.projection.shape === 'er') ? { ers: true } : {}),
    ...(levels.some((l) => l.layout.frames?.some((f) => f.label !== undefined))
      ? { frameLabels: true }
      : {}),
    ...(infraLevel !== undefined ? { infra: infraIconCounts(infraLevel.infra!, opts.icons) } : {}),
  });
}
