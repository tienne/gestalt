import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { log } from '#core/core/log.js';
import { isInsideRoot } from '#core/utils/inside-root.js';
import { writeJsonAtomic } from '#core/core/json-file.js';
import {
  codeGraphEngine,
  countLines,
  MAX_INLINE_PARSE,
  repoRelativePath,
  summarizeBlastRing,
} from '#code-graph/code-graph/index.js';
import type {
  FreshnessReport,
  HotSpot,
  HotSpotReport,
  TourSelection,
} from '#code-graph/code-graph/index.js';
import { renderBlastRingSvg } from '#code-graph/graph-viz/index.js';
import { changedFilesSince, readHead } from '#viewer/architecture/git-facts.js';
import { judgeLayers, type ImportEvidence } from '#viewer/architecture/layer-evidence.js';
import { maskDeepSecrets, secretMaskedWarnings } from '#viewer/architecture/secret-mask.js';
import { matchStack } from '#viewer/architecture/stack-match.js';
import { writeTextAtomic } from '#core/core/json-file.js';
import { buildStructureSketch, type TourFileFact } from '#viewer/architecture/tour-sketch.js';
import { renderTourHtml, renderTourWalkHtml } from '#viewer/architecture/tour-renderer.js';
import {
  applyTourDescriptions,
  markChangedStops,
  sketchScenario,
  treemapFiles,
  TOUR_SCHEMA_VERSION,
  type TourData,
  type TourDescriptions,
  type TourHotSpotItem,
  type TourRing,
  type TourStop,
} from '#viewer/architecture/tour.js';
import type { ArchitectureInput } from '../schemas.js';
import {
  importsOf,
  listRepoFiles,
  manifestEntryFiles,
  readStackSignals,
  readText,
  repoNameOf,
  SCAN_BYTES_LIMIT,
} from './architecture-tour-signals.js';
import { parseStoredTour, type StoredTour, type TourScan } from './architecture-tour-stored.js';
import { errorMessage } from '#core/core/errors.js';
import { fail } from './tool-failure.js';
import { readIrJson } from './ir-file.js';

/** 서랍에 싣는 코드 앞부분 줄 수와 글자 수 상한 */
const CODE_LINES = 120;
const CODE_CHARS = 8_000;
/** import 스캔과 줄 수 읽기 상한. 큰 레포에서 한 번 부르는 데 몇 초 넘게 멈추지 않게 둔다 */
const SCAN_FILE_LIMIT = 3_000;

const TOUR_DIR = ['.gestalt', 'architecture'] as const;
const DATA_FILE = 'tour.data.json';
const HTML_FILE = 'tour.html';

async function refreshGraph(repoRoot: string): Promise<FreshnessReport> {
  if (process.env['GESTALT_NO_REFRESH'] === '1') {
    return { status: 'skipped', reason: 'disabled', durationMs: 0 };
  }
  try {
    return await codeGraphEngine.refresh(repoRoot, { maxInlineParse: MAX_INLINE_PARSE });
  } catch (e) {
    const message = errorMessage(e);
    log('architecture tour: code-graph refresh failed:', message);
    return {
      status: 'stale',
      reason: 'refresh_failed',
      message: `최신화 실패로 이전 그래프 기준 (${message})`,
      durationMs: 0,
    };
  }
}

// ─── 투어 데이터 ───────────────────────────────────────────────

function allHotSpots(report: HotSpotReport): HotSpot[] {
  return [...report.hubs, ...report.largeFiles, ...report.cycles, ...report.untested];
}

function ringOf(repoRoot: string, absPath: string, totalFiles: number): TourRing {
  const result = codeGraphEngine.blastRadius(repoRoot, { changedFiles: [absPath] });
  const ring = summarizeBlastRing(result, totalFiles);
  return {
    changedCount: ring.changedCount,
    impactedCount: ring.impactedCount,
    totalCount: ring.totalCount,
    ratio: ring.ratio,
    directCount: ring.directFiles.length,
    twoHopCount: ring.twoHopFiles.length,
    fartherCount: ring.fartherFiles.length,
    depthExhausted: ring.depthExhausted,
    svg: renderBlastRingSvg(ring, {
      repoRoot,
      title: `${repoRelativePath(absPath, repoRoot)}를 고치면 닿는 파일`,
    }),
  };
}

/**
 * 정류장에 보일 코드. 그래프 DB도 레포 안 파일이라 누가 미리 심어 두면 레포 밖 경로도 들어온다. 그래서 스캔과
 * 같은 규약으로 레포 안만 읽는다. 크기 상한을 넘는 파일은 통째로 읽지 않고 앞부분만 읽어 잘렸다고 표시한다
 */
function readStopText(repoRoot: string, abs: string): { text: string | undefined; cut: boolean } {
  try {
    if (!isInsideRoot(repoRoot, abs)) return { text: undefined, cut: false };
    if (statSync(abs).size <= SCAN_BYTES_LIMIT)
      return { text: readFileSync(abs, 'utf-8'), cut: false };
    // UTF-8 한 글자는 4바이트를 넘지 않아 이만큼 읽으면 CODE_CHARS 글자는 채운다
    const buf = Buffer.alloc(CODE_CHARS * 4);
    const fd = openSync(abs, 'r');
    try {
      const n = readSync(fd, buf, 0, buf.length, 0);
      return { text: buf.subarray(0, n).toString('utf-8'), cut: true };
    } finally {
      closeSync(fd);
    }
  } catch {
    return { text: undefined, cut: false };
  }
}

function codeHead(text: string | undefined, cut = false): { code: string; codeTruncated: boolean } {
  if (text === undefined) return { code: '', codeTruncated: true };
  const lines = text.split('\n');
  let code = lines.slice(0, CODE_LINES).join('\n');
  let codeTruncated = cut || lines.length > CODE_LINES;
  if (code.length > CODE_CHARS) {
    code = code.slice(0, CODE_CHARS);
    codeTruncated = true;
  }
  return { code, codeTruncated };
}

function buildStops(
  repoRoot: string,
  selection: TourSelection,
  report: HotSpotReport,
  lines: ReadonlyMap<string, number>,
): TourStop[] {
  const spots = allHotSpots(report);
  const totalFiles = codeGraphEngine.fileCount(repoRoot);
  return selection.files.map((f) => {
    const path = repoRelativePath(f.filePath, repoRoot);
    const { text, cut } = readStopText(repoRoot, f.filePath);
    const lineTotal =
      lines.get(path) ?? (text !== undefined && !cut ? countLines(text) : undefined);
    return {
      path,
      role: f.role,
      hotSpotKinds: f.hotSpotKinds,
      fanIn: f.fanIn,
      fanOut: f.fanOut,
      ...(f.hops !== undefined ? { hops: f.hops } : {}),
      ...(lineTotal !== undefined ? { lines: lineTotal } : {}),
      ...codeHead(text, cut),
      facts: spots.filter((s) => s.files.includes(f.filePath)).map((s) => s.sentence),
      ring: ringOf(repoRoot, f.filePath, totalFiles),
    };
  });
}

function hotSpotItems(repoRoot: string, report: HotSpotReport): TourHotSpotItem[] {
  return allHotSpots(report).map((s) => ({
    kind: s.kind,
    files: s.files.map((f) => repoRelativePath(f, repoRoot)),
    value: s.value,
    sentence: s.sentence,
  }));
}

/** 레포 밖을 가리키는 진입점 입력. 절대 경로나 ..으로 나가는 경로다 */
function outsideRepo(repoRoot: string, abs: string): boolean {
  const rel = relative(repoRoot, abs);
  return isAbsolute(rel) || rel.split(/[\\/]/)[0] === '..';
}

interface BuiltTour {
  data: StoredTour;
  warnings: Array<{ code: string; message: string }>;
}

/**
 * 상한을 넘는 레포는 fan-in이 큰 파일부터 읽는다. 경로순 앞쪽만 읽으면 뒤에 오는 패키지가 트리맵과 레이어 판정에서
 * 통째로 빠지기 때문이다. 읽은 뒤에는 경로 순서로 되돌린다
 */
function scanTargets(selection: TourSelection): TourSelection['codeFiles'] {
  if (selection.codeFiles.length <= SCAN_FILE_LIMIT) return selection.codeFiles;
  return [...selection.codeFiles]
    .sort((x, y) => y.fanIn - x.fanIn || (x.filePath < y.filePath ? -1 : 1))
    .slice(0, SCAN_FILE_LIMIT)
    .sort((x, y) => (x.filePath < y.filePath ? -1 : x.filePath > y.filePath ? 1 : 0));
}

function buildTourData(repoRoot: string, input: ArchitectureInput): BuiltTour {
  const warnings: BuiltTour['warnings'] = [];
  let given: string[];
  let entryFrom: StoredTour['entryFrom'];
  if (input.entryFiles !== undefined) {
    given = [];
    for (const p of input.entryFiles) {
      const abs = resolve(repoRoot, p);
      if (outsideRepo(repoRoot, abs)) {
        warnings.push({
          code: 'ENTRY_OUTSIDE_REPO',
          message: `레포 밖 경로라 진입점에서 뺐다: ${p}`,
        });
      } else given.push(abs);
    }
    entryFrom = 'input';
  } else {
    given = manifestEntryFiles(repoRoot).filter((abs) => !outsideRepo(repoRoot, abs));
    entryFrom = 'manifest';
  }
  const { selection, hotSpots } = codeGraphEngine.tourFiles(repoRoot, {
    ...(given.length > 0 ? { entryFiles: given } : {}),
  });

  const repoFiles = listRepoFiles(repoRoot);
  const signals = readStackSignals(repoRoot, repoFiles.files);
  const stack = matchStack(signals);

  // 코드 파일을 한 번 읽어 줄 수와 외부 import를 같이 모은다
  const targets = scanTargets(selection);
  const lines = new Map<string, number>();
  const imports: ImportEvidence[] = [];
  for (const { filePath } of targets) {
    const text = readText(repoRoot, filePath);
    if (text === undefined) continue;
    const path = repoRelativePath(filePath, repoRoot);
    lines.set(path, countLines(text));
    imports.push(...importsOf(path, text));
  }
  const layers = judgeLayers({ stack, imports });
  const scan: TourScan = {
    scanned: targets.length,
    total: selection.codeFiles.length,
    truncated: targets.length < selection.codeFiles.length,
    repoFilesTruncated: repoFiles.truncated,
  };

  const entries = new Set(selection.entries);
  const facts: TourFileFact[] = selection.codeFiles.map(({ filePath, fanIn }) => {
    const path = repoRelativePath(filePath, repoRoot);
    const n = lines.get(path);
    return {
      path,
      fanIn,
      ...(n !== undefined ? { lines: n } : {}),
      ...(entries.has(filePath) ? { entry: true } : {}),
    };
  });
  const sketch = buildStructureSketch({ files: facts, layers, stack });
  const baseCommit = readHead(repoRoot);

  const data: StoredTour = {
    schemaVersion: TOUR_SCHEMA_VERSION,
    repoName: repoNameOf(repoRoot),
    ...(baseCommit !== undefined ? { baseCommit } : {}),
    generatedAt: new Date().toISOString(),
    entrySource: selection.entrySource,
    entryFrom,
    counts: {
      codeFiles: selection.codeFileCount,
      testFiles: hotSpots.counts.testFileCount,
      reachable: selection.reachableCount,
    },
    layers,
    sketch,
    tools: stack.map((m) => ({ toolId: m.entry.id, evidence: m.evidence })),
    hotSpots: { sentences: hotSpots.sentences, items: hotSpotItems(repoRoot, hotSpots) },
    stops: buildStops(repoRoot, selection, hotSpots, lines),
    scenarios: [sketchScenario(sketch)],
    // 줄 수를 센 코드 파일 전부. 스캔 상한에 걸려 안 읽은 파일과 못 읽은 파일은 빠지고 scan이 그 사실을 싣는다
    treemap: treemapFiles(
      [...lines].map(([path, n]) => ({ path, lines: n })),
      layers,
    ),
    scan,
    ...(input.reader !== undefined ? { reader: input.reader } : {}),
  };
  return { data, warnings };
}

/**
 * 진입점을 어디서 얻었는지. code-graph는 넘겨받은 진입점을 다 given으로 적으므로
 * package.json에서 읽은 후보로 고른 경우를 manifest로 갈라 보고한다
 */
function entrySourceOf(data: StoredTour): StoredTour['entrySource'] | 'manifest' {
  return data.entrySource === 'given' && data.entryFrom === 'manifest'
    ? 'manifest'
    : data.entrySource;
}

/** 기준 커밋 뒤 커밋과 아직 커밋 안 한 변경. git이 없거나 기준 커밋을 못 찾으면 빈 목록이다 */
function changedSinceBase(repoRoot: string, data: TourData): string[] {
  if (data.baseCommit === undefined) return [];
  const r = changedFilesSince(repoRoot, data.baseCommit);
  return r.ok ? [...new Set([...r.changed, ...r.uncommitted])].sort() : [];
}

/** 세션 모델에게 돌려줄 설명 요청. 두 번째 호출의 tourDescriptions 꼴과 짝이다 */
function describeRequest(data: TourData): object {
  return {
    instructions:
      '파일을 열어 읽고 tourDescriptions로 다시 부르면 개요와 파일 설명, 구조 그림 설명, 시나리오가 붙는다. 모든 칸이 선택이고 비워도 HTML은 이미 나와 있다. 모르는 경로나 상자 id는 경고와 함께 버린다.',
    stops: data.stops.map((s) => ({
      path: s.path,
      role: s.role,
      hotSpotKinds: s.hotSpotKinds,
      facts: s.facts,
    })),
    sketch: data.sketch.nodes.map((n) => ({
      id: n.id,
      kind: n.kind,
      label: n.label,
      displayName: n.displayName,
      does: n.does,
    })),
    sketchEdges: data.sketch.edges.map((e) => ({ from: e.from, to: e.to })),
    format: {
      overview: '레포가 무엇을 하는지 두세 문장',
      stops: { '<path>': '이 파일이 하는 일 한두 문장' },
      sketch: { '<상자 id>': '이 상자가 하는 일 한 문장' },
      scenarios: [
        {
          title: '요청 하나가 지나가는 길',
          question: '이 시나리오가 답하는 질문',
          steps: [{ from: '<상자 id>', to: '<상자 id>', label: '무엇을 넘기는지' }],
        },
      ],
    },
  };
}

async function writeTour(
  repoRoot: string,
  data: StoredTour,
): Promise<{ htmlPath: string; warnings: object[]; changedStops: number }> {
  const marked = markChangedStops(data, changedSinceBase(repoRoot, data));
  const { value: masked, hits } = maskDeepSecrets(marked);
  const reader = data.reader !== undefined ? { reader: data.reader } : {};
  const walk = await renderTourWalkHtml(masked, reader);
  const warnings: object[] = [...secretMaskedWarnings(hits)];
  if (!walk.ok) {
    for (const message of walk.errors) warnings.push({ code: 'WALK_SKIPPED', message });
  }
  const html = renderTourHtml(masked, {
    ...reader,
    ...(walk.ok ? { walkHtml: walk.html } : {}),
    ...(data.scan !== undefined ? { scan: data.scan } : {}),
  });
  const htmlPath = resolve(repoRoot, ...TOUR_DIR, HTML_FILE);
  writeTextAtomic(htmlPath, html);
  return { htmlPath, warnings, changedStops: masked.stops.filter((s) => s.changed).length };
}

function summaryOf(data: StoredTour, changedStops: number): object {
  return {
    stops: data.stops.length,
    entrySource: entrySourceOf(data),
    codeFiles: data.counts.codeFiles,
    testFiles: data.counts.testFiles,
    reachable: data.counts.reachable,
    hotSpots: data.hotSpots.items.length,
    tools: data.tools.length,
    layers: data.layers.layers,
    sketchShape: data.sketch.shape,
    scenarios: data.scenarios.length,
    treemapFiles: data.treemap.length,
    changedStops,
    ...(data.scan !== undefined ? { scan: data.scan } : {}),
    ...(data.baseCommit !== undefined ? { baseCommit: data.baseCommit } : {}),
  };
}

/**
 * `ges_architecture` tour 액션. code-graph로 투어 파일과 링 값을 고르고 viewer로 그린다.
 * 두 기능 그룹이 만나는 자리라 apps 층에 둔다. LLM은 부르지 않는다.
 * tourDescriptions가 없으면 데이터를 새로 만든다. 있으면 저장한 데이터에 설명을 붙여 다시 그린다
 */
export async function handleArchitectureTour(
  input: ArchitectureInput,
  repoRoot: string,
): Promise<object> {
  const dataPath = resolve(repoRoot, ...TOUR_DIR, DATA_FILE);

  if (input.tourDescriptions !== undefined) {
    // 없으면 tour를 먼저 돌리라는 MISSING_INPUT, 있는데 폴더거나 못 읽으면 INVALID_INPUT이다.
    // readIrJson의 not-found에는 폴더가 섞여 있어 그것으로 가르지 않는다
    if (!existsSync(dataPath)) {
      return fail('MISSING_INPUT', 'tourDescriptions 전에 tour를 설명 없이 한 번 돌려야 한다.');
    }
    const read = readIrJson(dataPath, { repoRoot });
    if (!read.ok) {
      return fail(
        'INVALID_INPUT',
        `${DATA_FILE}를 못 읽었다: ${String(read.cause ?? read.detail)}`,
      );
    }
    const raw = read.raw;
    const version = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
    if (version !== TOUR_SCHEMA_VERSION) {
      return fail('STALE_TOUR', `${DATA_FILE}가 옛 형식이라 tour를 설명 없이 다시 돌려야 한다.`);
    }
    // 레포 안 파일이라 남이 넣어 둔 값일 수 있다. 모양이 틀리면 믿지 않고 새로 만들게 한다
    const parsed = parseStoredTour(raw);
    if (!parsed.ok) {
      return fail(
        'STALE_TOUR',
        `${DATA_FILE}의 모양이 맞지 않아 tour를 설명 없이 다시 돌려야 한다 (${parsed.message}).`,
      );
    }
    const base = parsed.data;
    // 두 번째 호출이 reader를 새로 주면 그쪽을 따르고 안 주면 처음 호출의 reader를 지킨다
    const reader = input.reader ?? base.reader;
    const applied = applyTourDescriptions(base, input.tourDescriptions as TourDescriptions);
    const next: StoredTour = {
      ...applied.data,
      ...(base.scan !== undefined ? { scan: base.scan } : {}),
      ...(base.entryFrom !== undefined ? { entryFrom: base.entryFrom } : {}),
      ...(reader !== undefined ? { reader } : {}),
    };
    const out = await writeTour(repoRoot, next);
    return {
      ok: true,
      htmlPath: out.htmlPath,
      openPath: out.htmlPath,
      dataPath,
      summary: summaryOf(next, out.changedStops),
      warnings: [...applied.warnings, ...out.warnings],
    };
  }

  if (!codeGraphEngine.dbExists(repoRoot)) {
    return fail(
      'MISSING_GRAPH',
      '코드 그래프가 없다. ges_code_graph build(또는 build-graph 스킬)를 먼저 돌린 뒤 다시 부른다.',
    );
  }
  const freshness = await refreshGraph(repoRoot);
  const built = buildTourData(repoRoot, input);
  // 저장본도 가린 값으로 둔다. 커밋되거나 다른 세션이 읽어도 원래 값이 남지 않는다
  const { value: stored, hits } = maskDeepSecrets(built.data);
  writeJsonAtomic(dataPath, stored);
  const out = await writeTour(repoRoot, stored);
  return {
    ok: true,
    htmlPath: out.htmlPath,
    openPath: out.htmlPath,
    dataPath,
    summary: summaryOf(stored, out.changedStops),
    describe: describeRequest(stored),
    warnings: [...built.warnings, ...secretMaskedWarnings(hits), ...out.warnings],
    freshness,
  };
}
