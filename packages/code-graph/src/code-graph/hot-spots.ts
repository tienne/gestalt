import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { compareFileImportCycles } from './cycles.js';
import { comparePaths, fileImportEdges } from './file-imports.js';
import type { CodeGraphEdge, CodeGraphNode } from './types.js';
import { NodeKind } from './types.js';

/** fan-in 상위 몇 개를 허브 후보로 볼지 */
export const HUB_LIMIT = 10;
/** 허브로 치는 fan-in 하한. 작은 레포에서 import 두세 번 받은 파일이 허브로 잡히지 않게 한다 */
export const HUB_MIN_FAN_IN = 5;
/** 큰 파일로 치는 줄 수 하한 */
export const LARGE_FILE_LINES = 800;
/** 큰 파일과 순환, 테스트 없는 파일 목록의 길이 */
export const HOT_SPOT_LIST_LIMIT = 10;
/** 순환 문장에 적는 경로 수. 넘으면 나머지는 개수로만 적는다 */
const CYCLE_PATHS_IN_SENTENCE = 5;

export type HotSpotKind = 'hub' | 'large' | 'cycle' | 'untested';

export interface HotSpot {
  kind: HotSpotKind;
  /** 대표 파일. 순환이면 묶음의 첫 파일이다. 절대 경로 */
  filePath: string;
  /** 순환에 묶인 파일 전부. 문장에는 앞 몇 개만 적어도 여기에는 다 싣는다. 다른 종류에서는 filePath 하나다 */
  files: string[];
  /** 판정에 쓴 값. 허브와 테스트 없음은 fan-in, 큰 파일은 줄 수, 순환은 묶인 파일 수 */
  value: number;
  sentence: string;
}

/**
 * 목록을 자르기 전의 수. 목록 길이보다 크면 목록이 잘린 것이다.
 * 테스트 파일이 0개면 untested 목록은 늘 비어 있고 untestedCount만 센다
 */
export interface HotSpotCounts {
  codeFileCount: number;
  testFileCount: number;
  hubCount: number;
  largeFileCount: number;
  /** 줄 수를 못 읽어 큰 파일 판정에서 뺀 코드 파일 수 */
  unreadableFileCount: number;
  cycleCount: number;
  cycleCountIncludingTypeOnly: number;
  /** 다른 파일이 import하는데 그 파일을 직접 import하는 테스트가 없는 코드 파일 수 */
  untestedCount: number;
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
  /** 파일 줄 수. 못 읽으면 undefined. 기본은 디스크에서 읽고 크기로 보아 하한에 못 미치는 파일은 안 읽는다 */
  lineCount?: (filePath: string) => number | undefined;
}

/**
 * 그래프 노드와 엣지만으로 hot spot 네 가지(허브, 큰 파일, 순환 import, 테스트 없음)를 판정하고
 * 사실 문장을 만든다. 기준은 절대값과 상위 N이고 파일 수 대비 비율은 안 쓴다.
 * 정렬 기준 끝에 경로를 둬 같은 그래프면 결과와 문장이 글자 하나까지 같다. LLM을 부르지 않는다.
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
  // 줄 수가 하한 이상이면 바이트도 그 이상이라 그보다 작은 파일은 읽지 않는다.
  // 주입한 lineCount는 디스크에 없는 경로를 받을 수 있어 크기를 보지 않는다
  const mayBeLarge = opts.lineCount ? (): boolean => true : sizeAtLeast(largeFileLines - 1);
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
  // import type 엣지도 센다. 타입만 가져다 써도 그 파일이 바뀌면 함께 봐야 해서다
  // 순환 판정 두 번(값 import만, import type 포함)까지 같은 목록을 쓴다
  const fileEdges = fileImportEdges(edges);
  for (const { from, to } of fileEdges) {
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

  const hubAll = codeFiles
    .map((filePath) => ({ filePath, value: fanIn(filePath) }))
    .filter((f) => f.value >= hubMinFanIn);
  const hubs: HotSpot[] = hubAll
    .sort((a, b) => b.value - a.value || comparePaths(a.filePath, b.filePath))
    .slice(0, hubLimit)
    .map(({ filePath, value }) => ({
      kind: 'hub',
      filePath,
      files: [filePath],
      value,
      sentence: `${show(filePath)}: 테스트가 아닌 파일 ${value}개가 이 파일을 import한다.`,
    }));

  const largeAll: { filePath: string; value: number }[] = [];
  let unreadableFileCount = 0;
  for (const filePath of codeFiles) {
    if (!mayBeLarge(filePath)) continue;
    const count = lineCount(filePath);
    if (count === undefined) unreadableFileCount++;
    else if (count >= largeFileLines) largeAll.push({ filePath, value: count });
  }
  const largeFiles: HotSpot[] = largeAll
    .sort((a, b) => b.value - a.value || comparePaths(a.filePath, b.filePath))
    .slice(0, listLimit)
    .map(({ filePath, value }) => ({
      kind: 'large',
      filePath,
      files: [filePath],
      value,
      sentence: `${show(filePath)}: 한 파일이 ${value}줄이다.`,
    }));

  const cycleReport = compareFileImportCycles(fileEdges);
  // 목록을 자를 때 큰 고리가 남도록 크기 순으로 다시 세운다
  const cycles: HotSpot[] = [...cycleReport.cycles]
    .sort((a, b) => b.files.length - a.files.length || comparePaths(a.files[0]!, b.files[0]!))
    .slice(0, listLimit)
    .map((cycle) => ({
      kind: 'cycle',
      filePath: cycle.files[0]!,
      files: cycle.files,
      value: cycle.files.length,
      sentence:
        cycle.files.length === 1
          ? `${show(cycle.files[0]!)}: 이 파일이 자기 자신을 import한다.`
          : `${cyclePaths(cycle.files.map(show))}: 파일 ${cycle.files.length}개가 값 import로 서로 이어져 고리를 이룬다.`,
    }));

  const untestedAll = codeFiles
    .filter((filePath) => !testImporters.has(filePath))
    .map((filePath) => ({ filePath, value: fanIn(filePath) }))
    .filter((f) => f.value > 0);
  const untested: HotSpot[] =
    testFileCount === 0
      ? []
      : untestedAll
          .sort((a, b) => b.value - a.value || comparePaths(a.filePath, b.filePath))
          .slice(0, listLimit)
          .map(({ filePath, value }) => ({
            kind: 'untested',
            filePath,
            files: [filePath],
            value,
            sentence: `${show(filePath)}: 파일 ${value}개가 import하는데 직접 import하는 테스트는 없다.`,
          }));

  const counts: HotSpotCounts = {
    codeFileCount: codeFiles.length,
    testFileCount,
    hubCount: hubAll.length,
    largeFileCount: largeAll.length,
    unreadableFileCount,
    cycleCount: cycleReport.cycles.length,
    cycleCountIncludingTypeOnly: cycleReport.cyclesIncludingTypeOnly.length,
    untestedCount: untestedAll.length,
  };

  return {
    hubs,
    largeFiles,
    cycles,
    untested,
    counts,
    sentences: buildSentences(
      counts,
      { hubs, largeFiles, cycles, untested },
      hubMinFanIn,
      largeFileLines,
    ),
  };
}

function buildSentences(
  counts: HotSpotCounts,
  lists: Pick<HotSpotReport, 'hubs' | 'largeFiles' | 'cycles' | 'untested'>,
  hubMinFanIn: number,
  largeFileLines: number,
): string[] {
  const { hubs, largeFiles, cycles, untested } = lists;
  const shownNote = (total: number, shown: number, order: string): string =>
    total > shown ? ` 목록에는 ${order}으로 ${shown}개만 실었다.` : '';

  const hub =
    hubs.length > 0
      ? `허브 파일 ${counts.hubCount}개: 테스트가 아닌 파일 ${hubMinFanIn}개 이상이 import하는 파일이다.` +
        shownNote(counts.hubCount, hubs.length, '많은 순') +
        ` 가장 많은 파일은 ${hubs[0]!.value}개가 import한다.`
      : `허브 파일 없음: 테스트가 아닌 파일 ${hubMinFanIn}개 이상이 import하는 파일이 없다.`;

  const unreadable =
    counts.unreadableFileCount > 0
      ? ` 줄 수를 못 읽은 파일 ${counts.unreadableFileCount}개는 판정에서 뺐다.`
      : '';
  const large =
    (largeFiles.length > 0
      ? `큰 파일 ${counts.largeFileCount}개: ${largeFileLines}줄 이상인 코드 파일이다.` +
        shownNote(counts.largeFileCount, largeFiles.length, '긴 순') +
        ` 가장 긴 파일은 ${largeFiles[0]!.value}줄이다.`
      : `큰 파일 없음: ${largeFileLines}줄 이상인 코드 파일이 없다.`) + unreadable;

  const typeOnlyDropped = counts.cycleCountIncludingTypeOnly - counts.cycleCount;
  const cycle =
    `순환 import ${counts.cycleCount}개: 값 import로 닫히는 고리만 셌다.` +
    (typeOnlyDropped > 0
      ? ` import type까지 넣으면 ${counts.cycleCountIncludingTypeOnly}개다.`
      : '') +
    shownNote(counts.cycleCount, cycles.length, '큰 순');

  let untestedSentence: string;
  if (counts.testFileCount === 0) {
    untestedSentence = '테스트 없음: 그래프에 테스트 파일이 하나도 없다.';
  } else if (counts.untestedCount === 0) {
    untestedSentence =
      '테스트 없음: 다른 파일이 import하는 코드 파일은 모두 직접 import하는 테스트가 있다.';
  } else {
    untestedSentence =
      `테스트 없음 ${counts.untestedCount}개: 다른 파일이 import하는 코드 파일인데 직접 import하는 테스트가 없다.` +
      shownNote(counts.untestedCount, untested.length, 'import하는 파일이 많은 순');
  }
  return [hub, large, cycle, untestedSentence];
}

/** 순환 문장에 적을 경로. 많으면 앞 몇 개만 적고 나머지는 개수로 적는다 */
function cyclePaths(paths: string[]): string {
  if (paths.length <= CYCLE_PATHS_IN_SENTENCE) return paths.join(', ');
  const rest = paths.length - CYCLE_PATHS_IN_SENTENCE;
  return `${paths.slice(0, CYCLE_PATHS_IN_SENTENCE).join(', ')} 외 ${rest}개`;
}

/** repoRoot 안의 절대 경로를 슬래시로 이은 상대 경로로 바꾼다. 밖이거나 repoRoot가 없으면 그대로 둔다 */
export function repoRelativePath(filePath: string, repoRoot: string | undefined): string {
  if (!repoRoot || !isAbsolute(filePath)) return filePath;
  const rel = relative(repoRoot, filePath);
  // `..foo/` 같은 하위 폴더 이름을 레포 밖으로 잘못 보지 않게 구분자까지 맞춰 본다
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return filePath;
  return rel.split(sep).join('/');
}

/** 크기가 minBytes 이상이거나 크기를 못 읽은 파일이면 true. 못 읽은 파일은 줄 수 읽기에서 실패로 센다 */
function sizeAtLeast(minBytes: number): (filePath: string) => boolean {
  return (filePath) => {
    try {
      return statSync(filePath).size >= minBytes;
    } catch {
      return true;
    }
  };
}

/**
 * 줄 수. 빈 입력은 0이고 끝에 줄바꿈이 없으면 마지막 줄을 하나 더 센다. hot spot의 큰 파일 판정과
 * 아키텍처 투어의 줄 수가 같은 값을 내도록 이 함수 하나만 쓴다
 */
export function countLines(data: string | Uint8Array): number {
  if (data.length === 0) return 0;
  // 줄 배열을 만들지 않으려고 split 대신 indexOf로 줄바꿈만 센다. UTF-8에서 0x0A는
  // 줄바꿈 말고는 나오지 않아 바이트로 센 값과 글자로 센 값이 같다
  let newlines = 0;
  if (typeof data === 'string') {
    for (let at = data.indexOf('\n'); at !== -1; at = data.indexOf('\n', at + 1)) newlines++;
    return data.endsWith('\n') ? newlines : newlines + 1;
  }
  for (let at = data.indexOf(0x0a); at !== -1; at = data.indexOf(0x0a, at + 1)) newlines++;
  return data[data.length - 1] === 0x0a ? newlines : newlines + 1;
}

function readLineCount(filePath: string): number | undefined {
  try {
    return countLines(readFileSync(filePath));
  } catch {
    return undefined;
  }
}
