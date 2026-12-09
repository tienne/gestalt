/**
 * 개발자 온보딩 투어 데이터. 파일 고르기와 hot spot, 파급 링은 code-graph가 센 값을 apps 층이 옮겨 담고
 * 설명 글은 세션 모델이 써서 나중에 덧붙인다. 설명이 하나도 없어도 목록과 순서, 구조 그림이 다 들어 있다.
 */
import { findStaleDocs, type ChangedFile } from './doc-stale.js';
import type { ScannedDoc } from './doc-scan.js';
import type { LayerJudgement } from './layer-evidence.js';
import { EVIDENCED_LAYERS, type EvidencedLayer } from './stack-catalog.js';
import type { StackEvidence } from './stack-match.js';
import { STACK_CATALOG_BY_ID } from './stack-catalog.js';
import { lintTourCopy, type TourCopyWarningCode } from './tour-copy-lint.js';
import type { TourSketch, TourSketchNode } from './tour-sketch.js';
import type { ArchitectureEdge, ArchitectureIr, ArchitectureNode, Evidence } from './types.js';
import type { RenderClass } from './packs/types.js';

export const TOUR_SCHEMA_VERSION = 2;

/** 투어 한 페이지의 섹션. 이 순서대로 그린다 */
export const TOUR_SECTIONS = [
  { id: 'overview', title: '개요' },
  { id: 'structure', title: '구조' },
  { id: 'tools', title: '도구' },
  { id: 'hotspots', title: '조심할 곳' },
  { id: 'files', title: '파일' },
] as const;
export type TourSectionId = (typeof TOUR_SECTIONS)[number]['id'];

export type TourStopRole = 'entry' | 'hub' | 'step' | 'risk';
export type TourHotSpotKind = 'hub' | 'large' | 'cycle' | 'untested';

/** code-graph blast_radius의 ring 값과 그 값으로 그린 SVG */
export interface TourRing {
  changedCount: number;
  impactedCount: number;
  totalCount: number;
  ratio: number;
  directCount: number;
  twoHopCount: number;
  fartherCount: number;
  depthExhausted: boolean;
  svg: string;
}

export interface TourStop {
  /** 레포 기준 상대 경로 */
  path: string;
  role: TourStopRole;
  hotSpotKinds: TourHotSpotKind[];
  fanIn: number;
  fanOut: number;
  /** 가장 가까운 진입점에서 몇 단계인지. 닿지 않으면 없다 */
  hops?: number;
  lines?: number;
  /** 파일 앞부분. 서랍에 보인다 */
  code: string;
  /** code가 파일 전체가 아니면 true */
  codeTruncated: boolean;
  /** 이 파일에 걸린 hot spot 사실 문장 */
  facts: string[];
  ring?: TourRing;
  /** 기준 커밋 뒤에 바뀌었으면 true. markChangedStops가 붙인다 */
  changed?: boolean;
  /** 세션 모델이 쓴 하는 일. 없어도 된다 */
  description?: string;
}

export interface TourHotSpotItem {
  kind: TourHotSpotKind;
  /** 레포 기준 상대 경로 */
  files: string[];
  value: number;
  sentence: string;
}

export interface TourTool {
  toolId: string;
  evidence: StackEvidence[];
}

export interface TourScenarioStep {
  /** 구조 그림 상자 id */
  from: string;
  to: string;
  label: string;
}

export interface TourScenario {
  id: string;
  title: string;
  question?: string;
  /** sketch는 구조 그림 선을 따라 코드가 만든 시나리오, session은 세션 모델이 쓴 시나리오다 */
  source: 'sketch' | 'session';
  steps: TourScenarioStep[];
}

/** 파일 섹션 트리맵의 파일 하나. 줄 수를 센 코드 파일 전부다 */
export interface TourTreemapFile {
  /** 레포 기준 상대 경로 */
  path: string;
  lines: number;
  /** 레이어 판정(layer-evidence)이 이 파일을 증거로 든 레이어. 없으면 레이어 없음으로 칠한다 */
  layer?: EvidencedLayer;
}

export interface TourData {
  schemaVersion: typeof TOUR_SCHEMA_VERSION;
  repoName: string;
  /** 투어를 만든 커밋. git 레포가 아니면 없다 */
  baseCommit?: string;
  generatedAt: string;
  entrySource: 'given' | 'name' | 'no-importer' | 'none';
  counts: { codeFiles: number; testFiles: number; reachable: number };
  layers: LayerJudgement;
  sketch: TourSketch;
  tools: TourTool[];
  hotSpots: { sentences: string[]; items: TourHotSpotItem[] };
  /** 진입점, 허브, step, 위험한 곳 순서 */
  stops: TourStop[];
  scenarios: TourScenario[];
  /** 파일 섹션 트리맵. 경로 순서다 */
  treemap: TourTreemapFile[];
  /** 세션 모델이 쓴 개요. 없으면 개요 섹션은 숫자 사실만 보인다 */
  overview?: string;
}

/**
 * 트리맵에 실을 파일. 레이어는 구조 그림 레이어 상자와 같은 규칙으로 고른다(그 레이어를 import로 보여 준 파일).
 * 한 파일이 두 레이어의 증거면 EVIDENCED_LAYERS 순서에서 앞선 레이어 하나만 붙인다
 */
export function treemapFiles(
  files: ReadonlyArray<{ path: string; lines: number }>,
  layers: LayerJudgement,
): TourTreemapFile[] {
  const layerOf = new Map<string, EvidencedLayer>();
  for (const layer of EVIDENCED_LAYERS) {
    for (const e of layers.evidence[layer]) {
      if (e.evidenceType === 'import' && !layerOf.has(e.evidenceSource))
        layerOf.set(e.evidenceSource, layer);
    }
  }
  return [...files]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f) => {
      const layer = layerOf.get(f.path);
      return { path: f.path, lines: f.lines, ...(layer !== undefined ? { layer } : {}) };
    });
}

/** 세션 모델이 두 번째 호출로 넘기는 설명. 모든 칸이 선택이다 */
export interface TourDescriptions {
  overview?: string;
  /** 레포 기준 경로 → 하는 일 */
  stops?: Record<string, string>;
  /** 구조 그림 상자 id → 설명 */
  sketch?: Record<string, string>;
  scenarios?: Array<{ id?: string; title: string; question?: string; steps: TourScenarioStep[] }>;
}

export interface TourDescriptionWarning {
  code:
    | 'UNKNOWN_STOP'
    | 'UNKNOWN_SKETCH_NODE'
    | 'BAD_SCENARIO_STEP'
    | 'EMPTY_SCENARIO'
    | TourCopyWarningCode;
  message: string;
}

/** 구조 그림 선을 따라가는 기본 시나리오. 설명이 없어도 따라가기가 돈다 */
export function sketchScenario(sketch: TourSketch): TourScenario {
  const name = new Map(sketch.nodes.map((n) => [n.id, n.displayName]));
  return {
    id: 'structure',
    title: '구조 따라가기',
    question: '처음 보는 사람은 이 코드를 어떤 순서로 따라가면 되나요?',
    source: 'sketch',
    steps: sketch.edges.map((e) => ({
      from: e.from,
      to: e.to,
      label: `${name.get(e.from) ?? e.from} → ${name.get(e.to) ?? e.to}`,
    })),
  };
}

/**
 * 세션 모델 설명을 투어 데이터에 붙인다. 모르는 경로나 상자 id는 버리고 경고로 돌려준다.
 * 파일 목록과 순서, 구조 그림 모양은 바꾸지 않는다
 */
export function applyTourDescriptions(
  data: TourData,
  desc: TourDescriptions,
): { data: TourData; warnings: TourDescriptionWarning[] } {
  const warnings: TourDescriptionWarning[] = [];
  const stopPaths = new Set(data.stops.map((s) => s.path));
  const nodeIds = new Set(data.sketch.nodes.map((n) => n.id));
  const clean = (s: string | undefined): string | undefined => {
    const t = s?.trim();
    return t ? t : undefined;
  };

  for (const path of Object.keys(desc.stops ?? {}).sort()) {
    if (!stopPaths.has(path))
      warnings.push({
        code: 'UNKNOWN_STOP',
        message: `투어에 없는 파일이라 설명을 버렸다: ${path}`,
      });
  }
  for (const id of Object.keys(desc.sketch ?? {}).sort()) {
    if (!nodeIds.has(id))
      warnings.push({
        code: 'UNKNOWN_SKETCH_NODE',
        message: `구조 그림에 없는 상자라 설명을 버렸다: ${id}`,
      });
  }

  const scenarios: TourScenario[] = data.scenarios.filter((s) => s.source === 'sketch');
  const usedIds = new Set(scenarios.map((s) => s.id));
  (desc.scenarios ?? []).forEach((sc, i) => {
    const steps = sc.steps.filter((st) => {
      const ok = nodeIds.has(st.from) && nodeIds.has(st.to) && st.label.trim() !== '';
      if (!ok)
        warnings.push({
          code: 'BAD_SCENARIO_STEP',
          message: `시나리오 ${sc.title}의 단계 ${st.from} → ${st.to}는 구조 그림에 없는 상자를 가리키거나 이름이 비어 버렸다`,
        });
      return ok;
    });
    if (steps.length === 0) {
      warnings.push({
        code: 'EMPTY_SCENARIO',
        message: `시나리오 ${sc.title}에 남은 단계가 없어 버렸다`,
      });
      return;
    }
    // 시나리오 id는 순서도 투영 id가 되므로 투영 id 규칙(소문자, 숫자, 하이픈)에 맞춘다
    let id =
      (sc.id ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '')
        .replace(/^-+/, '') || `scenario-${i + 1}`;
    while (usedIds.has(id)) id = `${id}-${i + 1}`;
    usedIds.add(id);
    const question = clean(sc.question);
    scenarios.push({
      id,
      title: clean(sc.title) ?? id,
      ...(question !== undefined ? { question } : {}),
      source: 'session',
      steps: steps.map((st) => ({ ...st, label: st.label.trim() })),
    });
  });

  warnings.push(...lintTourCopy(desc));
  const overview = clean(desc.overview) ?? data.overview;
  return {
    data: {
      ...data,
      ...(overview !== undefined ? { overview } : {}),
      stops: data.stops.map((s) => {
        const d = clean(desc.stops?.[s.path]);
        return d !== undefined ? { ...s, description: d } : s;
      }),
      sketch: {
        ...data.sketch,
        nodes: data.sketch.nodes.map((n) => {
          const d = clean(desc.sketch?.[n.id]);
          return d !== undefined ? { ...n, description: d } : n;
        }),
      },
      scenarios,
    },
    warnings,
  };
}

const TOUR_REPO = 'tour';

/**
 * 기준 커밋 뒤 바뀐 파일로 투어 파일에 바뀜 표시를 붙인다. 판정은 doc-stale의 findStaleDocs를 그대로 쓴다.
 * 투어 파일 하나를 자기 경로를 가리키는 문서 하나로 보고 그 문서가 손볼 대상인지를 묻는다
 */
export function markChangedStops(data: TourData, changedPaths: readonly string[]): TourData {
  const docs: ScannedDoc[] = data.stops.map((s) => ({
    repoId: TOUR_REPO,
    path: s.path,
    sections: [],
    gaps: [],
    evidenceMix: {},
    codeRefs: [{ repo: TOUR_REPO, path: s.path, pinned: 'none', line: 1 }],
    routes: [],
    screens: [],
    mdLinks: [],
  }));
  const changed: ChangedFile[] = changedPaths.map((path) => ({ repo: TOUR_REPO, path }));
  const stale = new Set(findStaleDocs(docs, changed).map((d) => d.doc.slice(TOUR_REPO.length + 1)));
  return { ...data, stops: data.stops.map((s) => ({ ...s, changed: stale.has(s.path) })) };
}

/** 레이어 이름. 투어 개요와 구조 섹션에 쓴다 */
export const TOUR_LAYER_NAMES: Record<EvidencedLayer, string> = { ui: '화면', server: '서버' };

/** 투어 IR의 레포 id. 근거 위치가 `tour:<경로>:<줄>` 꼴이 된다 */
export const TOUR_IR_REPO = TOUR_REPO;
const SCENARIO_QUESTION = '이 시나리오에서 무엇이 어떤 순서로 지나가나요?';

function renderClassOf(n: TourSketchNode): RenderClass {
  if (n.kind === 'person') return 'actor';
  if (n.kind === 'tool')
    return STACK_CATALOG_BY_ID.get(n.tool ?? '')?.category === 'db' ? 'store' : 'external';
  if (n.layer === 'ui') return 'client';
  if (n.layer === 'server') return 'gateway';
  return 'service';
}

/**
 * 구조 그림과 시나리오를 아키텍처 IR로 옮긴다. 시나리오마다 순서도 투영 하나를 두어
 * 아키텍처 드릴다운 HTML의 walk 모드를 그대로 돌릴 수 있게 한다.
 * 상자 근거는 그 상자에 실은 파일이고 파일이 없는 사람과 외부 도구 상자는 매니페스트를 근거로 든다
 */
export function tourArchitectureIr(data: TourData): ArchitectureIr {
  const code = (path: string, line = 1): Evidence => ({
    type: 'code',
    location: `${TOUR_REPO}:${path}:${line}`,
    visibility: 'public',
  });
  const toolSource = new Map(
    data.tools.map((t) => [t.toolId, t.evidence.find((e) => e.dev !== true)?.source]),
  );
  const byId = new Map(data.sketch.nodes.map((n) => [n.id, n]));
  const evidenceOf = (n: TourSketchNode): Evidence[] => {
    if (n.files.length > 0) return n.files.map((f) => code(f));
    if (n.kind === 'person') {
      // 근거 없는 상자는 그림에서 빠진다. 사람 상자는 처음 잇는 상자의 근거를 빌려 따라가기 첫 단계를 남긴다
      const first = byId.get(data.sketch.edges.find((e) => e.from === n.id)?.to ?? '');
      return first !== undefined && first.kind !== 'person' ? evidenceOf(first).slice(0, 1) : [];
    }
    const src = n.tool !== undefined ? toolSource.get(n.tool) : undefined;
    return src !== undefined ? [code(src)] : [];
  };
  const nodes: ArchitectureNode[] = data.sketch.nodes.map((n) => ({
    id: n.id,
    kind: 'component',
    label: n.label,
    displayName: n.displayName,
    repo: TOUR_REPO,
    evidence: evidenceOf(n),
    renderClass: renderClassOf(n),
    displayKind: n.label,
    ...(n.description !== undefined ? { description: n.description } : { description: n.does }),
  }));
  const edgeId = (from: string, to: string): string => `e:${from}>${to}`;
  const edges: ArchitectureEdge[] = data.sketch.edges.map((e) => {
    // 선의 근거는 받는 쪽 상자의 근거다. 없으면 보내는 쪽 근거를 쓴다
    const to = byId.get(e.to);
    const from = byId.get(e.from);
    const evidence = [
      ...(to !== undefined ? evidenceOf(to) : []),
      ...(from !== undefined ? evidenceOf(from) : []),
    ].slice(0, 1);
    return {
      id: edgeId(e.from, e.to),
      from: e.from,
      to: e.to,
      kind: 'connects',
      evidence,
      lineStyle: evidence.length > 0 ? 'solid' : 'dashed',
    };
  });
  const edgeIds = new Set(edges.map((e) => e.id));
  const projections = data.scenarios.map((sc) => {
    const participants = [...new Set(sc.steps.flatMap((s) => [s.from, s.to]))];
    return {
      id: sc.id,
      shape: 'sequence' as const,
      title: sc.title,
      question: sc.question ?? SCENARIO_QUESTION,
      participants,
      messages: sc.steps.map((s, i) => {
        const edge = edgeIds.has(edgeId(s.from, s.to)) ? edgeId(s.from, s.to) : undefined;
        return {
          id: `${sc.id}-m${i + 1}`,
          from: s.from,
          to: s.to,
          label: s.label,
          ...(edge !== undefined ? { edge } : {}),
          evidence: [],
          lineStyle: edge !== undefined ? ('solid' as const) : ('dashed' as const),
        };
      }),
    };
  });
  return {
    schemaVersion: '1.0.0',
    view: 'screen-chain',
    packs: ['generic'],
    repos: [{ id: TOUR_REPO, name: data.repoName, root: '.' }],
    nodes,
    edges,
    unresolved: [],
    sourcesUsed: [],
    generatedAt: data.generatedAt,
    summary:
      data.overview ??
      `${data.repoName}의 구조 그림이에요. 시나리오를 고르면 상자 사이를 차례로 따라가요.`,
    ...(projections.length > 0 ? { projections } : {}),
  };
}
