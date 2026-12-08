/**
 * 개발자 온보딩 투어 데이터. 파일 고르기와 hot spot, 파급 링은 code-graph가 센 값을 apps 층이 옮겨 담고
 * 설명 글은 세션 모델이 써서 나중에 덧붙인다. 설명이 하나도 없어도 목록과 순서, 구조 그림이 다 들어 있다.
 */
import { findStaleDocs, type ChangedFile } from './doc-stale.js';
import type { ScannedDoc } from './doc-scan.js';
import type { LayerJudgement } from './layer-evidence.js';
import type { EvidencedLayer } from './stack-catalog.js';
import type { StackEvidence } from './stack-match.js';
import type { TourSketch } from './tour-sketch.js';

export const TOUR_SCHEMA_VERSION = 1;

/** 투어 한 페이지의 섹션. 이 순서대로 그린다 */
export const TOUR_SECTIONS = [
  { id: 'overview', title: '개요' },
  { id: 'structure', title: '구조' },
  { id: 'tools', title: '도구' },
  { id: 'hotspots', title: 'hot spot' },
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
  /** 세션 모델이 쓴 개요. 없으면 개요 섹션은 숫자 사실만 보인다 */
  overview?: string;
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
  code: 'UNKNOWN_STOP' | 'UNKNOWN_SKETCH_NODE' | 'BAD_SCENARIO_STEP' | 'EMPTY_SCENARIO';
  message: string;
}

/** 구조 그림 선을 따라가는 기본 시나리오. 설명이 없어도 따라가기가 돈다 */
export function sketchScenario(sketch: TourSketch): TourScenario {
  const name = new Map(sketch.nodes.map((n) => [n.id, n.displayName]));
  return {
    id: 'structure',
    title: '구조 따라가기',
    question: '처음 온 사람이 이 코드를 어떤 순서로 지나가나요?',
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
    let id = (sc.id ?? '').replace(/[^\w-]/g, '') || `scenario-${i + 1}`;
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
