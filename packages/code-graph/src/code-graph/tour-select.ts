/**
 * 개발자 온보딩 투어에 실을 파일을 고른다. 진입점에서 import를 따라가 허브 위주로 고르고
 * 진입점, 허브, 위험한 곳 순서로 늘어놓는다. 허브와 위험한 곳은 computeHotSpots 결과를 그대로 쓴다.
 * 진입점 이름 규칙은 Bento(MIT)의 atlas-core.cjs ENTRY를 옮겼다.
 */
import { comparePaths, fileImportEdges } from './file-imports.js';
import { repoRelativePath, type HotSpotKind, type HotSpotReport } from './hot-spots.js';
import type { CodeGraphEdge, CodeGraphNode } from './types.js';
import { NodeKind } from './types.js';

/** 투어에 싣는 파일 수 하한. 코드 파일이 이보다 적으면 있는 만큼만 싣는다 */
export const TOUR_MIN_FILES = 7;
/** 투어에 싣는 파일 수 상한 */
export const TOUR_MAX_FILES = 10;
/** 투어 첫머리에 두는 진입점 수 상한 */
export const TOUR_ENTRY_LIMIT = 3;
/** 위험한 곳이 있으면 허브를 고를 때 남겨 두는 자리 */
const RISK_RESERVE = 2;
/** 진입점 후보가 이름 규칙에 하나도 안 걸려 fan-in 0 파일로 찾을 때 도달 범위를 재 보는 후보 수 */
const FALLBACK_ENTRY_CANDIDATES = 50;

/**
 * 처음 열어 볼 파일 이름. 레포 기준 상대 경로 전체가 맞아야 한다.
 * 웹 앱 첫 화면, 서버 시작 파일, 언어별 main을 담았다
 */
const ENTRY_PATH =
  /^(?:src\/(?:main|index|app)\.[cm]?[jt]sx?|src\/app\/(?:page|layout)\.[jt]sx?|app\/(?:page|layout)\.[jt]sx?|pages\/(?:index|_app)\.[jt]sx?|src\/pages\/(?:index|_app)\.[jt]sx?|main\.py|app\.py|manage\.py|bot\.py|server\.[cm]?[jt]s|index\.[cm]?[jt]s|main\.go|cmd\/[^/]+\/main\.go|src\/main\.rs|src\/lib\.rs|src\/App\.(?:vue|svelte|[jt]sx?)|electron\/main\.[cm]?[jt]s|src\/routes\/\+page\.svelte|src\/[\w-]+\/__main__\.py|[\w-]+\/__main__\.py)$/;

/**
 * 투어에서 맡은 자리. step은 허브도 위험한 곳도 아니지만 진입점에서 이어져 자주 쓰이는 파일이고
 * 진입점과 허브, 위험한 곳만으로 하한을 못 채울 때만 들어간다
 */
export type TourFileRole = 'entry' | 'hub' | 'step' | 'risk';

/** 진입점을 어떻게 찾았는지. given은 부르는 쪽이 매니페스트에서 읽어 넘긴 경로다 */
export type TourEntrySource = 'given' | 'name' | 'no-importer';

export interface TourFile {
  /** 절대 경로 */
  filePath: string;
  role: TourFileRole;
  /** 이 파일이 든 hot spot 종류. 순환이면 묶음의 모든 파일에 붙는다. 허브, 큰 파일, 순환, 테스트 없음 순서다 */
  hotSpotKinds: HotSpotKind[];
  /** 이 파일을 import하는 테스트 아닌 파일 수 */
  fanIn: number;
  /** 이 파일이 import하는 파일 수 */
  fanOut: number;
  /** 가장 가까운 고른 진입점에서 import를 따라 몇 단계인지. 닿지 않으면 undefined */
  hops?: number;
}

export interface TourSelection {
  /** 진입점, 허브, step, 위험한 곳 순서 */
  files: TourFile[];
  /** 고른 진입점. files 앞쪽과 같다 */
  entries: string[];
  entrySource: TourEntrySource | 'none';
  /** 고른 진입점에서 import로 닿는 코드 파일 수. 진입점도 센다 */
  reachableCount: number;
  codeFileCount: number;
  /** 테스트 아닌 코드 파일 전부와 fan-in. 경로 순서다. 구조 그림이 폴더 크기를 셀 때 쓴다 */
  codeFiles: Array<{ filePath: string; fanIn: number }>;
}

export interface TourSelectOptions {
  /** 진입점 이름 규칙을 볼 때 쓰는 레포 루트. 없으면 경로를 그대로 본다 */
  repoRoot?: string;
  /** package.json main이나 bin처럼 부르는 쪽이 아는 진입점. 절대 경로다. 그래프에 없는 경로는 버린다 */
  entryFiles?: readonly string[];
  minFiles?: number;
  maxFiles?: number;
}

const KIND_ORDER: readonly HotSpotKind[] = ['hub', 'large', 'cycle', 'untested'];

/**
 * 투어 파일을 고른다. 같은 노드, 엣지, hot spot 결과면 고른 파일과 순서가 늘 같다.
 *
 * 1. 진입점을 TOUR_ENTRY_LIMIT개까지 고른다. 부르는 쪽이 준 경로, 이름 규칙, import하는 파일이 없는 파일 순서로 찾고
 *    같은 단계 안에서는 import로 닿는 파일이 많은 순이다
 * 2. hot spot 허브를 진입점에서 닿는 것부터 fan-in 순으로 싣는다. 위험한 곳이 있으면 자리를 둘 남긴다
 * 3. 위험한 곳(순환, 큰 파일, 테스트 없음)을 진입점에서 닿는 것부터 싣는다
 * 4. 하한에 모자라면 남은 허브와 위험한 곳, 그다음 진입점에서 닿는 파일을 fan-in 순으로 채운다
 */
export function selectTourFiles(
  nodes: readonly CodeGraphNode[],
  edges: readonly CodeGraphEdge[],
  hotSpots: HotSpotReport,
  opts: TourSelectOptions = {},
): TourSelection {
  const maxFiles = Math.max(1, opts.maxFiles ?? TOUR_MAX_FILES);
  const minFiles = Math.min(maxFiles, opts.minFiles ?? TOUR_MIN_FILES);

  const isTest = new Map<string, boolean>();
  for (const node of nodes) {
    if (node.kind === NodeKind.File) isTest.set(node.filePath, node.isTest);
  }
  const codeFiles = [...isTest.keys()].filter((f) => isTest.get(f) === false).sort(comparePaths);
  const isCode = new Set(codeFiles);

  // 테스트 아닌 파일끼리의 import. 허브 판정처럼 import type도 센다
  const out = new Map<string, Set<string>>();
  const importers = new Map<string, Set<string>>();
  for (const { from, to } of fileImportEdges(edges)) {
    if (from === to || !isCode.has(from) || !isCode.has(to)) continue;
    addTo(out, from, to);
    addTo(importers, to, from);
  }
  const fanIn = (f: string): number => importers.get(f)?.size ?? 0;
  const fanOut = (f: string): number => out.get(f)?.size ?? 0;
  // 진입점 후보마다 BFS를 다시 도니 노드별 정렬 결과를 한 번만 만든다
  const sortedCache = new Map<string, string[]>();
  const sortedTargets = (f: string): string[] => {
    let list = sortedCache.get(f);
    if (!list) {
      list = [...(out.get(f) ?? [])].sort(comparePaths);
      sortedCache.set(f, list);
    }
    return list;
  };

  const reachFrom = (starts: readonly string[]): Map<string, number> => {
    const hops = new Map<string, number>();
    const queue: string[] = [];
    for (const s of starts) {
      if (!hops.has(s)) {
        hops.set(s, 0);
        queue.push(s);
      }
    }
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i]!;
      const next = hops.get(at)! + 1;
      for (const to of sortedTargets(at)) {
        if (hops.has(to)) continue;
        hops.set(to, next);
        queue.push(to);
      }
    }
    return hops;
  };

  const { entries, entrySource } = pickEntries(codeFiles, opts, fanIn, fanOut, reachFrom);
  const hops = reachFrom(entries);

  const kindsByFile = new Map<string, Set<HotSpotKind>>();
  for (const spot of [
    ...hotSpots.hubs,
    ...hotSpots.largeFiles,
    ...hotSpots.cycles,
    ...hotSpots.untested,
  ]) {
    for (const f of spot.files) {
      let set = kindsByFile.get(f);
      if (!set) {
        set = new Set();
        kindsByFile.set(f, set);
      }
      set.add(spot.kind);
    }
  }

  // 닿는 것을 먼저, 같은 쪽 안에서는 hot spot 목록 순서를 지킨다
  const reachableFirst = (list: readonly string[]): string[] => {
    const seen = new Set<string>();
    const uniq = list.filter((f) => isCode.has(f) && !seen.has(f) && seen.add(f));
    return [...uniq.filter((f) => hops.has(f)), ...uniq.filter((f) => !hops.has(f))];
  };
  const hubs = reachableFirst(hotSpots.hubs.map((h) => h.filePath));
  // 순환은 고리를 이룬 파일 중 진입점에서 가장 가까운 파일 하나로 대표한다
  const cycleReps = hotSpots.cycles.map(
    (c) =>
      [...c.files].sort(
        (a, b) => (hops.get(a) ?? Infinity) - (hops.get(b) ?? Infinity) || comparePaths(a, b),
      )[0]!,
  );
  const risks = reachableFirst([
    ...cycleReps,
    ...hotSpots.largeFiles.map((h) => h.filePath),
    ...hotSpots.untested.map((h) => h.filePath),
  ]);

  const chosen = new Map<string, TourFileRole>();
  const take = (f: string, role: TourFileRole): void => {
    if (chosen.size < maxFiles && !chosen.has(f)) chosen.set(f, role);
  };

  for (const f of entries) take(f, 'entry');
  const riskLeft = risks.filter((f) => !chosen.has(f)).length;
  const hubBudget = maxFiles - chosen.size - Math.min(RISK_RESERVE, riskLeft);
  for (const f of hubs) {
    if (chosen.size >= entries.length + hubBudget) break;
    take(f, 'hub');
  }
  for (const f of risks) take(f, 'risk');
  if (chosen.size < minFiles) for (const f of hubs) take(f, 'hub');
  if (chosen.size < minFiles) {
    const rest = codeFiles
      .filter((f) => !chosen.has(f))
      .sort(
        (a, b) =>
          Number(hops.has(b)) - Number(hops.has(a)) ||
          fanIn(b) - fanIn(a) ||
          (hops.get(a) ?? 0) - (hops.get(b) ?? 0) ||
          comparePaths(a, b),
      );
    for (const f of rest) {
      if (chosen.size >= minFiles) break;
      take(f, 'step');
    }
  }

  const ROLE_ORDER: Record<TourFileRole, number> = { entry: 0, hub: 1, step: 2, risk: 3 };
  // 맡은 자리 순으로 세우고 같은 자리 안에서는 고른 순서를 지킨다
  const files: TourFile[] = [...chosen.entries()]
    .map(([filePath, role], at) => ({ filePath, role, at }))
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.at - b.at)
    .map(({ filePath, role }) => {
      const kinds = kindsByFile.get(filePath);
      const hop = hops.get(filePath);
      return {
        filePath,
        role,
        hotSpotKinds: KIND_ORDER.filter((k) => kinds?.has(k) === true),
        fanIn: fanIn(filePath),
        fanOut: fanOut(filePath),
        ...(hop !== undefined ? { hops: hop } : {}),
      };
    });

  return {
    files,
    entries,
    entrySource,
    reachableCount: [...hops.keys()].filter((f) => isCode.has(f)).length,
    codeFileCount: codeFiles.length,
    codeFiles: codeFiles.map((filePath) => ({ filePath, fanIn: fanIn(filePath) })),
  };
}

function pickEntries(
  codeFiles: readonly string[],
  opts: TourSelectOptions,
  fanIn: (f: string) => number,
  fanOut: (f: string) => number,
  reachFrom: (starts: readonly string[]) => Map<string, number>,
): { entries: string[]; entrySource: TourEntrySource | 'none' } {
  const isCode = new Set(codeFiles);
  const byReach = (list: readonly string[]): string[] =>
    list
      .map((f) => ({ f, reach: reachFrom([f]).size }))
      .sort((a, b) => b.reach - a.reach || comparePaths(a.f, b.f))
      .map((x) => x.f);

  const given = [...new Set(opts.entryFiles ?? [])].filter((f) => isCode.has(f));
  if (given.length > 0) {
    return { entries: byReach(given).slice(0, TOUR_ENTRY_LIMIT), entrySource: 'given' };
  }
  const named = codeFiles.filter((f) => ENTRY_PATH.test(repoRelativePath(f, opts.repoRoot)));
  if (named.length > 0) {
    return { entries: byReach(named).slice(0, TOUR_ENTRY_LIMIT), entrySource: 'name' };
  }
  // 이름으로 못 찾으면 아무도 import하지 않으면서 다른 파일을 import하는 파일을 진입점으로 본다
  const roots = codeFiles
    .filter((f) => fanIn(f) === 0 && fanOut(f) > 0)
    .sort((a, b) => fanOut(b) - fanOut(a) || comparePaths(a, b))
    .slice(0, FALLBACK_ENTRY_CANDIDATES);
  if (roots.length > 0) {
    return { entries: byReach(roots).slice(0, TOUR_ENTRY_LIMIT), entrySource: 'no-importer' };
  }
  return { entries: [], entrySource: 'none' };
}

function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  let set = map.get(key);
  if (!set) {
    set = new Set();
    map.set(key, set);
  }
  set.add(value);
}
