import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { log } from '#core/core/log.js';
import { writeJsonAtomic } from '#core/core/json-file.js';
import {
  codeGraphEngine,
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
import {
  matchStack,
  type ManifestDependency,
  type StackSignals,
} from '#viewer/architecture/stack-match.js';
import { writeTextAtomic } from '#viewer/architecture/store.js';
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

/** 서랍에 싣는 코드 앞부분 줄 수와 글자 수 상한 */
const CODE_LINES = 120;
const CODE_CHARS = 8_000;
/** import 스캔과 줄 수 읽기 상한. 큰 레포에서 한 번 부르는 데 몇 초 넘게 멈추지 않게 둔다 */
const SCAN_FILE_LIMIT = 3_000;
const SCAN_BYTES_LIMIT = 256 * 1024;
/** 매니페스트와 파일 목록을 찾을 때 내려가는 깊이와 파일 수 상한 */
const WALK_DEPTH = 4;
const WALK_FILE_LIMIT = 20_000;
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.nuxt',
  '.turbo',
  '.nx',
  '.gestalt',
  '.gestalt-test',
  'target',
]);
const ENV_EXAMPLE = /^\.env\.(example|sample|template|dist)$/i;

const TOUR_DIR = ['.gestalt', 'architecture'] as const;
const DATA_FILE = 'tour.data.json';
const HTML_FILE = 'tour.html';

interface Failure {
  ok: false;
  errors: Array<{ code: string; message: string }>;
}

function fail(code: string, message: string): Failure {
  return { ok: false, errors: [{ code, message }] };
}

async function refreshGraph(repoRoot: string): Promise<FreshnessReport> {
  if (process.env['GESTALT_NO_REFRESH'] === '1') {
    return { status: 'skipped', reason: 'disabled', durationMs: 0 };
  }
  try {
    return await codeGraphEngine.refresh(repoRoot, { maxInlineParse: MAX_INLINE_PARSE });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    log('architecture tour: code-graph refresh failed:', message);
    return {
      status: 'stale',
      reason: 'refresh_failed',
      message: `최신화 실패로 이전 그래프 기준 (${message})`,
      durationMs: 0,
    };
  }
}

// ─── 레포 단서 읽기 ─────────────────────────────────────────────

/** git이 추적하는 파일. git 레포가 아니면 깊이를 제한해 직접 훑는다. 레포 기준 상대 경로, 경로 순서다 */
function listRepoFiles(repoRoot: string): string[] {
  try {
    const out = execFileSync('git', ['-C', repoRoot, 'ls-files', '-z'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
    const files = out.split('\0').filter((f) => f.length > 0);
    if (files.length > 0) return files.slice(0, WALK_FILE_LIMIT).sort();
  } catch {
    // git 레포가 아니면 아래에서 직접 훑는다
  }
  const files: string[] = [];
  const walk = (dir: string, rel: string, depth: number): void => {
    if (depth > WALK_DEPTH || files.length >= WALK_FILE_LIMIT) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const path = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(resolve(dir, e.name), path, depth + 1);
      } else if (e.isFile()) {
        files.push(path);
        if (files.length >= WALK_FILE_LIMIT) return;
      }
    }
  };
  walk(repoRoot, '', 0);
  return files.sort();
}

function inSkippedDir(path: string): boolean {
  return path.split('/').some((part) => SKIP_DIRS.has(part));
}

function readText(abs: string): string | undefined {
  try {
    if (statSync(abs).size > SCAN_BYTES_LIMIT) return undefined;
    return readFileSync(abs, 'utf-8');
  } catch {
    return undefined;
  }
}

function npmDeps(source: string, text: string): ManifestDependency[] {
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return [];
  }
  const out: ManifestDependency[] = [];
  const add = (field: string, dev: boolean): void => {
    const deps = pkg[field];
    if (deps === null || typeof deps !== 'object') return;
    for (const name of Object.keys(deps).sort()) {
      out.push({ name, source, ...(dev ? { dev: true } : {}) });
    }
  };
  add('dependencies', false);
  add('peerDependencies', false);
  add('optionalDependencies', false);
  add('devDependencies', true);
  return out;
}

const PIP_NAME = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/;

function pipName(spec: string): string | undefined {
  const m = PIP_NAME.exec(spec);
  return m ? m[1]! : undefined;
}

function pipDeps(source: string, text: string): ManifestDependency[] {
  const out: ManifestDependency[] = [];
  const dev = /(^|\/)requirements[-_.]?(dev|test|lint|docs)/i.test(source);
  if (/\.txt$/i.test(source)) {
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (t === '' || t.startsWith('#') || t.startsWith('-')) continue;
      const name = pipName(t);
      if (name !== undefined) out.push({ name, source, ...(dev ? { dev: true } : {}) });
    }
    return out;
  }
  // pyproject.toml. [project] dependencies 배열과 poetry 의존성 표만 본다
  const arr = /^\s*dependencies\s*=\s*\[([\s\S]*?)\]/m.exec(text);
  if (arr) {
    for (const m of arr[1]!.matchAll(/["']([^"']+)["']/g)) {
      const name = pipName(m[1]!);
      if (name !== undefined) out.push({ name, source });
    }
  }
  const poetry = /^\[tool\.poetry\.dependencies\]\s*$([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(text);
  if (poetry) {
    for (const line of poetry[1]!.split('\n')) {
      const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*=/.exec(line);
      if (m && m[1]!.toLowerCase() !== 'python') out.push({ name: m[1]!, source });
    }
  }
  return out;
}

function goDeps(source: string, text: string): ManifestDependency[] {
  const out: ManifestDependency[] = [];
  const add = (line: string): void => {
    const m = /^\s*([^\s()]+)\s+v[^\s]+/.exec(line);
    if (m && !line.includes('// indirect')) out.push({ name: m[1]!, source });
  };
  for (const block of text.matchAll(/^require\s*\(([\s\S]*?)^\)/gm)) {
    for (const line of block[1]!.split('\n')) add(line);
  }
  for (const m of text.matchAll(/^require\s+([^(\s].*)$/gm)) add(m[1]!);
  return out;
}

/** 환경 변수 이름만 읽는다. 값은 읽지도 싣지도 않는다 */
function envNames(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (m) names.push(m[1]!);
  }
  return names;
}

function readStackSignals(repoRoot: string, files: readonly string[]): StackSignals {
  const npm: ManifestDependency[] = [];
  const pip: ManifestDependency[] = [];
  const go: ManifestDependency[] = [];
  const env = new Set<string>();
  for (const path of files) {
    if (inSkippedDir(path) || path.split('/').length > WALK_DEPTH + 1) continue;
    const name = basename(path);
    const isManifest =
      name === 'package.json' ||
      /^requirements[^/]*\.txt$/i.test(name) ||
      name === 'pyproject.toml' ||
      name === 'go.mod' ||
      ENV_EXAMPLE.test(name);
    if (!isManifest) continue;
    const text = readText(resolve(repoRoot, path));
    if (text === undefined) continue;
    if (name === 'package.json') npm.push(...npmDeps(path, text));
    else if (name === 'go.mod') go.push(...goDeps(path, text));
    else if (ENV_EXAMPLE.test(name)) for (const k of envNames(text)) env.add(k);
    else pip.push(...pipDeps(path, text));
  }
  return {
    npm,
    pip,
    go,
    env: [...env].sort(),
    files: files.filter((f) => !inSkippedDir(f)),
  };
}

const JS_IMPORT =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|\bexport\s+\*\s+from\s*)['"]([^'"\n]+)['"]/g;
const PY_IMPORT = /^\s*(?:from\s+([A-Za-z_][\w.]*)\s+import\b|import\s+([A-Za-z_][\w.]*))/gm;
const GO_IMPORT_BLOCK = /^import\s*\(([\s\S]*?)^\)/gm;
const GO_IMPORT_LINE = /^import\s+(?:[\w.]+\s+)?"([^"]+)"/gm;

function importsOf(path: string, text: string): ImportEvidence[] {
  const ext = extname(path).toLowerCase();
  const out: ImportEvidence[] = [];
  if (ext === '.py') {
    for (const m of text.matchAll(PY_IMPORT)) {
      const spec = m[1] ?? m[2];
      if (spec !== undefined && !spec.startsWith('.'))
        out.push({ file: path, specifier: spec, ecosystem: 'pip' });
    }
  } else if (ext === '.go') {
    for (const block of text.matchAll(GO_IMPORT_BLOCK)) {
      for (const m of block[1]!.matchAll(/"([^"]+)"/g)) {
        out.push({ file: path, specifier: m[1]!, ecosystem: 'go' });
      }
    }
    for (const m of text.matchAll(GO_IMPORT_LINE)) {
      out.push({ file: path, specifier: m[1]!, ecosystem: 'go' });
    }
  } else {
    for (const m of text.matchAll(JS_IMPORT)) {
      out.push({ file: path, specifier: m[1]! });
    }
  }
  return out;
}

function lineCount(text: string): number {
  if (text.length === 0) return 0;
  const newlines = text.split('\n').length - 1;
  return text.endsWith('\n') ? newlines : newlines + 1;
}

/** package.json의 main, module, bin이 가리키는 파일. 빌드 결과를 가리키면 소스일 법한 경로도 후보로 넣는다. 그래프에 없는 후보는 tourFiles가 버린다 */
function manifestEntryFiles(repoRoot: string): string[] {
  const text = readText(resolve(repoRoot, 'package.json'));
  if (text === undefined) return [];
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return [];
  }
  const raw: string[] = [];
  for (const field of ['main', 'module']) {
    const v = pkg[field];
    if (typeof v === 'string') raw.push(v);
  }
  const bin = pkg['bin'];
  if (typeof bin === 'string') raw.push(bin);
  else if (bin !== null && typeof bin === 'object') {
    for (const v of Object.values(bin)) if (typeof v === 'string') raw.push(v);
  }
  const out = new Set<string>();
  for (const r of raw) {
    const p = r.replace(/^\.\//, '');
    out.add(p);
    const built = /^(dist|build|lib|out)\//;
    if (!built.test(p)) continue;
    // dist/bin/cli.js는 bin/cli.ts에서, dist/index.js는 src/index.ts에서 나오는 일이 많다
    for (const src of [p.replace(built, ''), p.replace(built, 'src/')]) {
      out.add(src);
      for (const ext of ['.ts', '.tsx', '.mts']) out.add(src.replace(/\.[cm]?js$/, ext));
    }
  }
  return [...out].map((p) => resolve(repoRoot, p));
}

function repoNameOf(repoRoot: string): string {
  const text = readText(resolve(repoRoot, 'package.json'));
  if (text !== undefined) {
    try {
      const name = (JSON.parse(text) as Record<string, unknown>)['name'];
      if (typeof name === 'string' && name.length > 0) return name;
    } catch {
      // 이름을 못 읽으면 폴더 이름을 쓴다
    }
  }
  return basename(repoRoot);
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

function codeHead(text: string | undefined): { code: string; codeTruncated: boolean } {
  if (text === undefined) return { code: '', codeTruncated: true };
  const lines = text.split('\n');
  let code = lines.slice(0, CODE_LINES).join('\n');
  let codeTruncated = lines.length > CODE_LINES;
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
    const text = (() => {
      try {
        return readFileSync(f.filePath, 'utf-8');
      } catch {
        return undefined;
      }
    })();
    const lineTotal = lines.get(path) ?? (text !== undefined ? lineCount(text) : undefined);
    return {
      path,
      role: f.role,
      hotSpotKinds: f.hotSpotKinds,
      fanIn: f.fanIn,
      fanOut: f.fanOut,
      ...(f.hops !== undefined ? { hops: f.hops } : {}),
      ...(lineTotal !== undefined ? { lines: lineTotal } : {}),
      ...codeHead(text),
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

function buildTourData(repoRoot: string, entryFiles: readonly string[] | undefined): TourData {
  const given = entryFiles?.map((p) => resolve(repoRoot, p)) ?? manifestEntryFiles(repoRoot);
  const { selection, hotSpots } = codeGraphEngine.tourFiles(repoRoot, {
    ...(given.length > 0 ? { entryFiles: given } : {}),
  });

  const files = listRepoFiles(repoRoot);
  const signals = readStackSignals(repoRoot, files);
  const stack = matchStack(signals);

  // 코드 파일을 한 번 읽어 줄 수와 외부 import를 같이 모은다
  const lines = new Map<string, number>();
  const imports: ImportEvidence[] = [];
  for (const { filePath } of selection.codeFiles.slice(0, SCAN_FILE_LIMIT)) {
    const text = readText(filePath);
    if (text === undefined) continue;
    const path = repoRelativePath(filePath, repoRoot);
    lines.set(path, lineCount(text));
    imports.push(...importsOf(path, text));
  }
  const layers = judgeLayers({ stack, imports });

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

  return {
    schemaVersion: TOUR_SCHEMA_VERSION,
    repoName: repoNameOf(repoRoot),
    ...(baseCommit !== undefined ? { baseCommit } : {}),
    generatedAt: new Date().toISOString(),
    entrySource: selection.entrySource,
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
    // 줄 수를 센 코드 파일 전부. 스캔 상한(SCAN_FILE_LIMIT)을 넘은 파일과 못 읽은 파일은 빠진다
    treemap: treemapFiles(
      [...lines].map(([path, n]) => ({ path, lines: n })),
      layers,
    ),
  };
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
  data: TourData,
  input: ArchitectureInput,
): Promise<{ htmlPath: string; warnings: object[]; changedStops: number }> {
  const marked = markChangedStops(data, changedSinceBase(repoRoot, data));
  const { value: masked, hits } = maskDeepSecrets(marked);
  const reader = input.reader !== undefined ? { reader: input.reader } : {};
  const walk = await renderTourWalkHtml(masked, reader);
  const warnings: object[] = [...secretMaskedWarnings(hits)];
  if (!walk.ok) {
    for (const message of walk.errors) warnings.push({ code: 'WALK_SKIPPED', message });
  }
  const html = renderTourHtml(masked, {
    ...reader,
    ...(walk.ok ? { walkHtml: walk.html } : {}),
  });
  const htmlPath = resolve(repoRoot, ...TOUR_DIR, HTML_FILE);
  writeTextAtomic(htmlPath, html);
  return { htmlPath, warnings, changedStops: masked.stops.filter((s) => s.changed).length };
}

function summaryOf(data: TourData, changedStops: number): object {
  return {
    stops: data.stops.length,
    entrySource: data.entrySource,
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
    if (!existsSync(dataPath)) {
      return fail('MISSING_INPUT', 'tourDescriptions 전에 tour를 설명 없이 한 번 돌려야 한다.');
    }
    let base: TourData;
    try {
      base = JSON.parse(readFileSync(dataPath, 'utf-8')) as TourData;
    } catch (e) {
      return fail('INVALID_INPUT', `${DATA_FILE}를 못 읽었다: ${String(e)}`);
    }
    if (base.schemaVersion !== TOUR_SCHEMA_VERSION) {
      return fail('STALE_TOUR', `${DATA_FILE}가 옛 형식이라 tour를 설명 없이 다시 돌려야 한다.`);
    }
    const applied = applyTourDescriptions(base, input.tourDescriptions as TourDescriptions);
    const out = await writeTour(repoRoot, applied.data, input);
    return {
      ok: true,
      htmlPath: out.htmlPath,
      openPath: out.htmlPath,
      dataPath,
      summary: summaryOf(applied.data, out.changedStops),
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
  const data = buildTourData(repoRoot, input.entryFiles);
  // 저장본도 가린 값으로 둔다. 커밋되거나 다른 세션이 읽어도 원래 값이 남지 않는다
  const { value: stored, hits } = maskDeepSecrets(data);
  writeJsonAtomic(dataPath, stored);
  const out = await writeTour(repoRoot, stored, input);
  return {
    ok: true,
    htmlPath: out.htmlPath,
    openPath: out.htmlPath,
    dataPath,
    summary: summaryOf(stored, out.changedStops),
    describe: describeRequest(stored),
    warnings: [...secretMaskedWarnings(hits), ...out.warnings],
    freshness,
  };
}
