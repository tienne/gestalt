import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { comparePaths, compareImportCycles, type ImportCycle } from './cycles.js';
import { CodeGraphStore } from './storage.js';
import type { CodeGraphEdge, CodeGraphNode } from './types.js';
import { EdgeKind, NodeKind } from './types.js';

/** fan-in 상위 몇 개를 허브 후보로 볼지 */
export const HUB_LIMIT = 10;
/** 허브로 치는 fan-in 하한. 작은 레포에서 import 두세 번 받은 파일이 허브로 잡히지 않게 한다 */
export const HUB_MIN_FAN_IN = 5;
/** 큰 파일로 치는 줄 수 하한 */
export const LARGE_FILE_LINES = 800;
/** 큰 파일과 테스트 없는 파일 목록의 길이 */
export const HOT_SPOT_LIST_LIMIT = 10;

export type HotSpotKind = 'hub' | 'large' | 'cycle' | 'untested';

export interface HotSpot {
  kind: HotSpotKind;
  /** 대표 파일. 순환이면 묶음의 첫 파일이다. 절대 경로 */
  filePath: string;
  /** 순환에 묶인 파일 전부. 다른 종류에서는 filePath 하나다 */
  files: string[];
  /** 판정에 쓴 값. 허브와 테스트 없음은 fan-in, 큰 파일은 줄 수, 순환은 묶인 파일 수 */
  value: number;
  sentence: string;
}

export interface HotSpotCounts {
  codeFiles: number;
  testFiles: number;
  cycles: number;
  cyclesIncludingTypeOnly: number;
  untestedFiles: number;
}

export interface HotSpotReport {
  hubs: HotSpot[];
  largeFiles: HotSpot[];
  cycles: HotSpot[];
  untested: HotSpot[];
  counts: HotSpotCounts;
  /** 네 판정의 사실 문장. 허브, 큰 파일, 순환, 테스트 없음 순서다 */
  sentences: string[];
}

export interface HotSpotOptions {
  /** 문장에 쓸 경로의 기준. 주면 레포 기준 상대 경로로 적는다 */
  repoRoot?: string;
  hubLimit?: number;
  hubMinFanIn?: number;
  largeFileLines?: number;
  listLimit?: number;
  /** 파일 줄 수. 못 읽으면 undefined. 기본은 디스크에서 읽는다 */
  lineCount?: (filePath: string) => number | undefined;
}

const FILE_PREFIX = 'file:';

/**
 * 그래프 노드와 엣지만으로 hot spot 네 가지(허브, 큰 파일, 순환 import, 테스트 없음)를 판정하고
 * 사실 문장을 만든다. 기준은 절대값과 상위 N이고 파일 수 대비 비율은 안 쓴다.
 * 정렬 열쇠 끝에 경로를 둬 같은 그래프면 결과와 문장이 글자 하나까지 같다. LLM을 부르지 않는다.
 */
export function computeHotSpots(
  nodes: readonly CodeGraphNode[],
  edges: readonly CodeGraphEdge[],
  opts: HotSpotOptions = {},
): HotSpotReport {
  const hubLimit = opts.hubLimit ?? HUB_LIMIT;
  const hubMinFanIn = opts.hubMinFanIn ?? HUB_MIN_FAN_IN;
  const largeFileLines = opts.largeFileLines ?? LARGE_FILE_LINES;
  const listLimit = opts.listLimit ?? HOT_SPOT_LIST_LIMIT;
  const lineCount = opts.lineCount ?? readLineCount;
  const show = (filePath: string): string => repoRelativePath(filePath, opts.repoRoot);

  const isTest = new Map<string, boolean>();
  for (const node of nodes) {
    if (node.kind !== NodeKind.File) continue;
    isTest.set(node.filePath, node.isTest);
  }
  const codeFiles = [...isTest.keys()].filter((f) => isTest.get(f) === false).sort(comparePaths);
  const testFileCount = isTest.size - codeFiles.length;

  // 파일마다 그 파일을 import하는 파일. 테스트와 나머지를 나눠 둔다
  const productImporters = new Map<string, Set<string>>();
  const testImporters = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (edge.kind !== EdgeKind.IMPORTS_FROM) continue;
    if (!edge.sourceId.startsWith(FILE_PREFIX) || !edge.targetId.startsWith(FILE_PREFIX)) continue;
    const from = edge.sourceId.slice(FILE_PREFIX.length);
    const to = edge.targetId.slice(FILE_PREFIX.length);
    if (from === to || !isTest.has(to)) continue;
    const bucket = isTest.get(from) === true ? testImporters : productImporters;
    let set = bucket.get(to);
    if (!set) {
      set = new Set();
      bucket.set(to, set);
    }
    set.add(from);
  }
  const fanIn = (filePath: string): number => productImporters.get(filePath)?.size ?? 0;

  const hubs: HotSpot[] = codeFiles
    .map((filePath) => ({ filePath, value: fanIn(filePath) }))
    .filter((f) => f.value >= hubMinFanIn)
    .sort((a, b) => b.value - a.value || comparePaths(a.filePath, b.filePath))
    .slice(0, hubLimit)
    .map(({ filePath, value }) => ({
      kind: 'hub',
      filePath,
      files: [filePath],
      value,
      sentence: `${show(filePath)}: 테스트가 아닌 파일 ${value}개가 이 파일을 import한다.`,
    }));

  const lines = new Map<string, number>();
  for (const filePath of codeFiles) {
    const count = lineCount(filePath);
    if (count !== undefined) lines.set(filePath, count);
  }
  const largeFiles: HotSpot[] = codeFiles
    .filter((filePath) => (lines.get(filePath) ?? 0) >= largeFileLines)
    .map((filePath) => ({ filePath, value: lines.get(filePath)! }))
    .sort((a, b) => b.value - a.value || comparePaths(a.filePath, b.filePath))
    .slice(0, listLimit)
    .map(({ filePath, value }) => ({
      kind: 'large',
      filePath,
      files: [filePath],
      value,
      sentence: `${show(filePath)}: 한 파일이 ${value}줄이다.`,
    }));

  const cycleReport = compareImportCycles(edges);
  const cycles: HotSpot[] = cycleReport.cycles.map((cycle: ImportCycle) => ({
    kind: 'cycle',
    filePath: cycle.files[0]!,
    files: cycle.files,
    value: cycle.files.length,
    sentence:
      cycle.files.length === 1
        ? `${show(cycle.files[0]!)}: 이 파일이 자기 자신을 import한다.`
        : `${cycle.files.map(show).join(', ')}: 파일 ${cycle.files.length}개가 값 import로 서로 이어져 고리를 이룬다.`,
  }));

  const untestedAll = codeFiles.filter((filePath) => !testImporters.has(filePath));
  const untested: HotSpot[] =
    testFileCount === 0
      ? []
      : untestedAll
          .map((filePath) => ({ filePath, value: fanIn(filePath) }))
          .filter((f) => f.value > 0)
          .sort(
            (a, b) =>
              b.value - a.value ||
              (lines.get(b.filePath) ?? 0) - (lines.get(a.filePath) ?? 0) ||
              comparePaths(a.filePath, b.filePath),
          )
          .slice(0, listLimit)
          .map(({ filePath, value }) => ({
            kind: 'untested',
            filePath,
            files: [filePath],
            value,
            sentence: `${show(filePath)}: 파일 ${value}개가 import하지만 이 파일을 직접 import하는 테스트가 없다.`,
          }));

  const counts: HotSpotCounts = {
    codeFiles: codeFiles.length,
    testFiles: testFileCount,
    cycles: cycleReport.cycles.length,
    cyclesIncludingTypeOnly: cycleReport.cyclesIncludingTypeOnly.length,
    untestedFiles: testFileCount === 0 ? codeFiles.length : untestedAll.length,
  };

  return {
    hubs,
    largeFiles,
    cycles,
    untested,
    counts,
    sentences: buildSentences(counts, hubs, largeFiles, hubMinFanIn, largeFileLines),
  };
}

/** 레포의 코드 그래프 DB를 열어 hot spot을 판정한다. DB가 없으면 undefined */
export function readHotSpots(
  repoRoot: string,
  opts: Omit<HotSpotOptions, 'repoRoot'> = {},
): HotSpotReport | undefined {
  const dbPath = join(repoRoot, '.gestalt', 'code-graph.db');
  if (!existsSync(dbPath)) return undefined;
  const store = new CodeGraphStore(dbPath);
  try {
    return computeHotSpots(store.getAllNodes(), store.getAllEdges(), { ...opts, repoRoot });
  } finally {
    store.close();
  }
}

function buildSentences(
  counts: HotSpotCounts,
  hubs: HotSpot[],
  largeFiles: HotSpot[],
  hubMinFanIn: number,
  largeFileLines: number,
): string[] {
  const hub =
    hubs.length > 0
      ? `허브 파일 ${hubs.length}개: 테스트가 아닌 파일 ${hubMinFanIn}개 이상이 import하는 파일 중 많은 순으로 골랐다. 가장 많은 파일은 ${hubs[0]!.value}개가 import한다.`
      : `허브 파일 없음: 테스트가 아닌 파일 ${hubMinFanIn}개 이상이 import하는 파일이 없다.`;
  const large =
    largeFiles.length > 0
      ? `큰 파일 ${largeFiles.length}개: ${largeFileLines}줄 이상인 코드 파일을 긴 순으로 골랐다. 가장 긴 파일은 ${largeFiles[0]!.value}줄이다.`
      : `큰 파일 없음: ${largeFileLines}줄 이상인 코드 파일이 없다.`;
  const typeOnlyDropped = counts.cyclesIncludingTypeOnly - counts.cycles;
  const cycle =
    `순환 import ${counts.cycles}개: 값 import로 닫히는 고리만 셌다.` +
    (typeOnlyDropped > 0 ? ` import type까지 넣으면 ${counts.cyclesIncludingTypeOnly}개다.` : '');
  const untested =
    counts.testFiles === 0
      ? `테스트 없음: 그래프에 테스트 파일이 하나도 없다.`
      : `테스트 없음: 코드 파일 ${counts.codeFiles}개 중 ${counts.untestedFiles}개는 그 파일을 직접 import하는 테스트 파일이 없다.`;
  return [hub, large, cycle, untested];
}

/** repoRoot 안의 절대 경로를 슬래시로 이은 상대 경로로 바꾼다. 밖이거나 repoRoot가 없으면 그대로 둔다 */
export function repoRelativePath(filePath: string, repoRoot: string | undefined): string {
  if (!repoRoot || !isAbsolute(filePath)) return filePath;
  const rel = relative(repoRoot, filePath);
  if (rel.startsWith('..') || isAbsolute(rel)) return filePath;
  return rel.split(sep).join('/');
}

function readLineCount(filePath: string): number | undefined {
  try {
    const text = readFileSync(filePath, 'utf-8');
    if (text.length === 0) return 0;
    const newlines = text.split('\n').length - 1;
    return text.endsWith('\n') ? newlines : newlines + 1;
  } catch {
    return undefined;
  }
}
