import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  formatCompare,
  formatDeterminism,
  formatReport,
  formatRulesCheck,
  formatSnapshot,
  BookmarkError,
  DEFAULT_SWEEP_LIMIT,
  listStructureExtractors,
  listStructureTrust,
  promptingTrust,
  revokeStructureTrust,
  repoBookmarkStore,
  saveSweepBookmarks,
  structureSweep,
  sweepBookmarks,
  type Renderer,
  type RendererTrustOptions,
  type StructureBookmark,
  type SweepResult,
  readStructureConfig,
  structureDeterminism,
  structureDiff,
  structureExtract,
  structureRegistry,
  structureRules,
  structureSnapshot,
  type SnapshotMode,
  type TrustEntry,
  type TrustPolicy,
  type TrustPrompt,
  type TrustStore,
} from '#code-graph/structure/index.js';
import {
  buildProjection,
  openProjection,
  projectionSummaryLine,
  writeProjectionPng,
  type ProjectionDeps,
  type ProjectionRequest,
} from '../../mcp/tools/blick-projection.js';
import { errorMessage } from '#core/core/errors.js';

export interface StructureCliOptions {
  repoRoot?: string;
  extractor?: string[];
  json?: boolean;
  /** commander의 `--no-cache`가 cache=false로 들어온다 */
  cache?: boolean;
  /** 툴체인을 돌리는 추출기와 사용자 추출기를 이번 실행에서 전부 믿는다 */
  trust?: boolean;
}

/** 테스트가 터미널과 환경 변수를 바꿔 끼우는 자리 */
export interface TrustTerminal {
  interactive: boolean;
  prompt: TrustPrompt;
  /** 사용자 렌더러를 믿을지 묻는 자리. 비우면 터미널에서 묻는다 */
  rendererPrompt?: (renderer: Renderer) => Promise<boolean>;
}

/**
 * 사람이 터미널 앞에 있는지. 에이전트나 CI가 돌면 묻지 않고 기억한 신뢰로만 판정해서
 * 신뢰 안 된 추출기는 건너뛴다. 에이전트는 대개 TTY 없이 돌지만 TTY를 흉내 내는 하네스도 있어서
 * 알려진 환경 변수도 같이 본다
 */
function isInteractive(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env['CI'] || env['CLAUDECODE'] || env['GESTALT_ACTOR']) return false;
  return Boolean(process.stdin.isTTY && process.stderr.isTTY);
}

const askOnTty: TrustPrompt = async (ex, subject) => {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await rl.question(
      `추출기 ${ex.id}가 이 레포에서 \`${subject}\`를 돌립니다. 믿고 기억할까요? [y/N] `,
    );
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
};

const askRendererOnTty = async (renderer: Renderer): Promise<boolean> => {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await rl.question(
      `사용자 렌더러 ${renderer.id}(${renderer.path ?? renderer.description})가 기본 브랜치와 다릅니다. 이 레포에서 믿고 기억할까요? [y/N] `,
    );
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
};

const systemTerminal = (): TrustTerminal => ({
  interactive: isInteractive(),
  prompt: askOnTty,
  rendererPrompt: askRendererOnTty,
});

function trustSettings(
  repoRoot: string,
  opts: StructureCliOptions,
  terminal: TrustTerminal,
): { allowToolchain?: boolean; trust?: TrustPolicy } {
  if (opts.trust) return { allowToolchain: true };
  // --json은 에이전트가 파싱하는 출력이라 묻는 글이 섞이면 안 된다
  if (terminal.interactive && !opts.json) {
    return { trust: promptingTrust(repoRoot, terminal.prompt) };
  }
  return {};
}

/** 명령 하나의 결과. 출력과 종료 코드를 돌려줘서 테스트가 process를 안 건드린다 */
export interface StructureCliResult {
  output: string;
  exitCode: number;
}

function common(opts: StructureCliOptions, terminal: TrustTerminal = systemTerminal()) {
  const repoRoot = resolve(opts.repoRoot ?? process.cwd());
  return {
    repoRoot,
    extractors: opts.extractor,
    noCache: opts.cache === false,
    ...trustSettings(repoRoot, opts, terminal),
  };
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function structureListCommand(opts: StructureCliOptions = {}): StructureCliResult {
  const wanted = opts.extractor?.length ? new Set(opts.extractor) : undefined;
  const repoRoot = resolve(opts.repoRoot ?? process.cwd());
  const registry = structureRegistry(readStructureConfig(repoRoot));
  const list = listStructureExtractors(registry).filter((ex) => !wanted || wanted.has(ex.id));
  if (opts.json) return { output: json(list), exitCode: 0 };
  const lines = list.map(
    (ex) =>
      `${ex.id}  ${ex.family}  ${ex.riskTier}  v${ex.version}\n  ${ex.description}\n  sources: ${ex.sources.join(', ')}`,
  );
  return { output: lines.join('\n'), exitCode: 0 };
}

export async function structureExtractCommand(
  opts: StructureCliOptions & { ref?: string },
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts, terminal);
  const result = await structureExtract(repoRoot, { ...rest, ref: opts.ref });
  const exitCode = result.report.errors.length > 0 ? 1 : 0;
  if (opts.json) return { output: json(result), exitCode };
  return { output: formatReport(result.report), exitCode };
}

/**
 * 구조 비교. head 시점의 rules.yaml(없으면 기본 위험 규칙)을 걸고 요약과 새 위반을 같이 낸다.
 * 위반이 있어도 종료 코드는 추출 오류만 본다. 위반으로 막으려면 `structure rules --base`를 쓴다
 */
export async function structureDiffCommand(
  base: string,
  head: string | undefined,
  opts: StructureCliOptions & { rules?: string },
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts, terminal);
  const result = await structureDiff(repoRoot, { ...rest, base, head, rulesPath: opts.rules });
  const { compare } = result;
  const failed = compare.base.report.errors.length + compare.head.report.errors.length > 0;
  const exitCode = failed ? 1 : 0;
  if (opts.json) {
    return {
      output: json({
        changedFiles: compare.changedFiles,
        diffs: compare.diffs,
        base: compare.base.report,
        head: compare.head.report,
        rules: { source: result.rulesSource ?? null, errors: result.rulesErrors },
        violations: result.violations,
        summary: result.summary,
      }),
      exitCode,
    };
  }
  return { output: formatCompare(result), exitCode };
}

export async function structureDeterminismCommand(
  opts: StructureCliOptions & { ref?: string },
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts, terminal);
  const result = await structureDeterminism(repoRoot, { ...rest, ref: opts.ref });
  const exitCode = result.ok ? 0 : 1;
  return { output: opts.json ? json(result) : formatDeterminism(result), exitCode };
}

export async function structureSnapshotCommand(
  mode: SnapshotMode,
  opts: StructureCliOptions & { dir?: string },
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts, terminal);
  const result = await structureSnapshot(repoRoot, mode, { ...rest, dir: opts.dir });
  const exitCode = result.ok ? 0 : 1;
  return { output: opts.json ? json(result) : formatSnapshot(mode, result), exitCode };
}

function positiveInt(flag: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${flag}는 1 이상의 정수여야 해요: ${value}`);
  return n;
}

function short(sha: string): string {
  return sha.slice(0, 7);
}

function formatSweep(result: SweepResult): string {
  const seen = result.total - result.omitted;
  const lines = [`${result.base}..${result.head} 커밋 ${result.total}개 중 ${seen}개를 봤어요.`];
  if (result.omitted > 0) lines.push(`오래된 커밋 ${result.omitted}개는 --limit에 걸려 안 봤어요.`);
  if (result.rootCommits.length > 0) {
    lines.push(`부모가 없어 비교 못 한 커밋: ${result.rootCommits.map(short).join(', ')}`);
  }
  const changed = result.commits.filter((c) => c.changes > 0);
  if (changed.length === 0) lines.push('구조가 바뀐 커밋이 없어요.');
  changed.forEach((c, i) => {
    const by = Object.entries(c.byExtractor)
      .map(([id, n]) => `${id} ${n}`)
      .join(', ');
    const errors = c.errors.length > 0 ? `  오류: ${c.errors.join(', ')}` : '';
    lines.push(`${i + 1}. ${short(c.sha)}  변경 ${c.changes}  ${c.subject}\n   ${by}${errors}`);
  });
  return lines.join('\n');
}

/** `structure sweep` — 커밋 범위를 구조 변경 수로 세운다. --bookmark-top이면 상위 커밋을 북마크로 저장한다 */
export async function structureSweepCommand(
  base: string,
  head: string | undefined,
  opts: StructureCliOptions & { limit?: string; bookmarkTop?: string; bookmarkPrefix?: string },
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts, terminal);
  const limit = positiveInt('--limit', opts.limit) ?? DEFAULT_SWEEP_LIMIT;
  const top = positiveInt('--bookmark-top', opts.bookmarkTop);
  const result = await structureSweep(repoRoot, { ...rest, base, head, limit });
  const bookmarks = top
    ? saveSweepBookmarks(
        repoBookmarkStore(repoRoot),
        sweepBookmarks(result, top, opts.bookmarkPrefix),
      )
    : undefined;
  const exitCode = result.commits.some((c) => c.errors.length > 0) ? 1 : 0;
  if (opts.json) return { output: json(bookmarks ? { ...result, bookmarks } : result), exitCode };
  const lines = [formatSweep(result)];
  if (bookmarks) {
    for (const b of bookmarks.saved) {
      lines.push(
        `북마크 저장: ${b.name}  ${b.extractor}  ${short(b.base)}..${short(b.head ?? '')}`,
      );
    }
    if (bookmarks.existing.length > 0) {
      lines.push(`이미 있어서 건너뛴 북마크: ${bookmarks.existing.join(', ')}`);
    }
  }
  return { output: lines.join('\n'), exitCode };
}

export interface BookmarkCliOptions {
  repoRoot?: string;
  json?: boolean;
  base?: string;
  head?: string;
  extractor?: string;
  renderer?: string;
  note?: string;
  force?: boolean;
}

function formatBookmark(b: StructureBookmark): string {
  const range = `${b.base}..${b.head ?? '작업 트리'}`;
  const renderer = b.renderer ? `  renderer ${b.renderer}` : '';
  const note = b.note ? `\n  ${b.note}` : '';
  return `${b.name}  ${b.extractor}  ${range}${renderer}${note}`;
}

function bookmarkCommand(run: () => StructureCliResult): StructureCliResult {
  try {
    return run();
  } catch (e) {
    if (e instanceof BookmarkError) return { output: `structure: ${e.message}`, exitCode: 1 };
    throw e;
  }
}

/** `structure bookmark save <name>` */
export function structureBookmarkSaveCommand(
  name: string,
  opts: BookmarkCliOptions,
): StructureCliResult {
  return bookmarkCommand(() => {
    if (!opts.base || !opts.extractor) {
      return { output: 'structure: --base와 --extractor가 필요해요', exitCode: 1 };
    }
    const store = repoBookmarkStore(resolve(opts.repoRoot ?? process.cwd()));
    const saved = store.save(
      {
        name,
        base: opts.base,
        extractor: opts.extractor,
        ...(opts.head ? { head: opts.head } : {}),
        ...(opts.renderer ? { renderer: opts.renderer } : {}),
        ...(opts.note ? { note: opts.note } : {}),
      },
      { force: opts.force === true },
    );
    return {
      output: opts.json ? json(saved) : `저장했어요: ${formatBookmark(saved)}`,
      exitCode: 0,
    };
  });
}

/** `structure bookmark list` */
export function structureBookmarkListCommand(opts: BookmarkCliOptions = {}): StructureCliResult {
  return bookmarkCommand(() => {
    const list = repoBookmarkStore(resolve(opts.repoRoot ?? process.cwd())).list();
    if (opts.json) return { output: json(list), exitCode: 0 };
    if (list.length === 0) return { output: '저장한 북마크가 없어요.', exitCode: 0 };
    return { output: list.map(formatBookmark).join('\n'), exitCode: 0 };
  });
}

/** `structure bookmark remove <name>`. 없는 이름이면 종료 코드 1 */
export function structureBookmarkRemoveCommand(
  name: string,
  opts: BookmarkCliOptions = {},
): StructureCliResult {
  return bookmarkCommand(() => {
    const removed = repoBookmarkStore(resolve(opts.repoRoot ?? process.cwd())).remove(name);
    if (opts.json) return { output: json({ removed, name }), exitCode: removed ? 0 : 1 };
    return removed
      ? { output: `지웠어요: ${name}`, exitCode: 0 }
      : { output: `structure: 북마크 ${name}가 없어요`, exitCode: 1 };
  });
}

export interface TrustCliOptions {
  repoRoot?: string;
  json?: boolean;
}

const TRUST_KIND_LABEL: Record<TrustEntry['kind'], string> = {
  user: '사용자 추출기',
  toolchain: '툴체인 추출기',
  renderer: '사용자 렌더러',
  unknown: '추출기',
};

const TRUST_STATE_LABEL: Record<TrustEntry['state'], string> = {
  current: '그대로',
  changed: '바뀜, 다음 실행에서 다시 물어요',
  missing: '등록에 없음',
};

function formatTrustEntry(e: TrustEntry): string {
  return `${e.id}  ${TRUST_KIND_LABEL[e.kind]}  ${TRUST_STATE_LABEL[e.state]}  ${e.trustedAt}`;
}

/** `structure trust list`. 이 레포에 기억한 추출기와 렌더러 신뢰 */
export function structureTrustListCommand(
  opts: TrustCliOptions = {},
  store?: TrustStore,
): StructureCliResult {
  const list = listStructureTrust(resolve(opts.repoRoot ?? process.cwd()), store);
  if (opts.json) return { output: json(list), exitCode: 0 };
  if (list.length === 0) return { output: '이 레포에 기억한 신뢰가 없어요.', exitCode: 0 };
  return { output: list.map(formatTrustEntry).join('\n'), exitCode: 0 };
}

/** `structure trust revoke <id>`. 렌더러는 `renderer:<id>`로 지운다. 없는 ID면 종료 코드 1 */
export function structureTrustRevokeCommand(
  id: string,
  opts: TrustCliOptions = {},
  store?: TrustStore,
): StructureCliResult {
  const removed = revokeStructureTrust(resolve(opts.repoRoot ?? process.cwd()), id, store);
  if (opts.json) return { output: json({ removed, id }), exitCode: removed ? 0 : 1 };
  return removed
    ? { output: `신뢰를 지웠어요: ${id}. 다음 실행에서 다시 물어요`, exitCode: 0 }
    : {
        output: `structure: 기억한 신뢰 ${id}가 없어요. trust list로 ID를 확인해 주세요`,
        exitCode: 1,
      };
}

export interface RenderCliOptions extends StructureCliOptions {
  base?: string;
  head?: string;
  renderer?: string;
  title?: string;
  /** PNG를 쓸 경로. 비우면 .gestalt/structure/renders 아래 */
  out?: string;
  /** 바뀐 것과 영향 받는 것만이 아니라 전부 그린다 */
  all?: boolean;
}

function rendererTrust(
  opts: StructureCliOptions,
  terminal: TrustTerminal = systemTerminal(),
): RendererTrustOptions {
  if (opts.trust) return { trustAll: true };
  if (terminal.interactive && !opts.json && terminal.rendererPrompt) {
    return { prompt: terminal.rendererPrompt };
  }
  return {};
}

function projectionDeps(
  opts: StructureCliOptions,
  terminal: TrustTerminal | undefined,
  extra: Pick<ProjectionDeps, 'store' | 'viewerUrl'> = {},
): ProjectionDeps {
  const { repoRoot: _repoRoot, extractors: _extractors, ...structure } = common(opts, terminal);
  return { structure, rendererTrust: rendererTrust(opts, terminal), ...extra };
}

/** `structure render <extractor>` — 구조 그림 PNG를 쓴다. 화면에 여는 일은 structureOpenCommand가 한다 */
export async function structureRenderCommand(
  extractor: string,
  opts: RenderCliOptions,
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const repoRoot = resolve(opts.repoRoot ?? process.cwd());
  const built = await buildProjection(
    {
      repoRoot,
      extractor,
      ...(opts.base ? { base: opts.base } : {}),
      ...(opts.head ? { head: opts.head } : {}),
      ...(opts.renderer ? { renderer: opts.renderer } : {}),
      ...(opts.title ? { title: opts.title } : {}),
      ...(opts.all ? { all: true } : {}),
    },
    projectionDeps(opts, terminal),
  );
  if (!built.ok) {
    return { output: opts.json ? json(built) : `structure: ${built.message}`, exitCode: 1 };
  }
  const pngPath = writeProjectionPng(built, opts.out);
  const changes =
    built.model.items.filter((i) => i.change).length +
    built.model.relations.filter((r) => r.change).length;
  const summary = {
    pngPath,
    extractor: built.extractor,
    renderer: built.renderer,
    scope: built.model.scope,
    items: built.model.items.length,
    drawnItems: built.drawnItems.length,
    changes,
    groups: built.model.groups.length,
    ...(built.unchanged ? { unchanged: true } : {}),
  };
  if (opts.json) return { output: json(summary), exitCode: 0 };
  const lines = [`PNG: ${pngPath}`, projectionSummaryLine(built.model, built.drawnItems.length)];
  if (built.unchanged)
    lines.push('비교 범위에서 이 추출기의 sources가 안 바뀌어 head 시점 구조만 그렸어요.');
  return { output: lines.join('\n'), exitCode: 0 };
}

/** `structure render --open`의 옵션을 화면 요청으로 옮긴다. `--out`도 같이 넘긴다 */
export function renderOpenRequest(extractor: string, opts: RenderCliOptions): ProjectionRequest {
  return {
    repoRoot: opts.repoRoot ?? process.cwd(),
    extractor,
    ...(opts.base ? { base: opts.base } : {}),
    ...(opts.head ? { head: opts.head } : {}),
    ...(opts.renderer ? { renderer: opts.renderer } : {}),
    ...(opts.title ? { title: opts.title } : {}),
    ...(opts.out ? { out: opts.out } : {}),
    ...(opts.all ? { all: true } : {}),
  };
}

/**
 * 그림을 Blick 화면에 연다. `structure render --open`과 `structure bookmark open`이 쓴다.
 * 화면 서버는 부르는 쪽이 띄워 viewerUrl로 넘긴다
 */
export async function structureOpenCommand(
  req: ProjectionRequest,
  opts: StructureCliOptions,
  extra: Pick<ProjectionDeps, 'store' | 'viewerUrl'>,
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const opened = await openProjection(req, projectionDeps(opts, terminal, extra));
  if (!opened.ok) {
    return { output: opts.json ? json(opened) : `structure: ${opened.message}`, exitCode: 1 };
  }
  if (opts.json) return { output: json(opened), exitCode: 0 };
  const lines = [
    `Blick: ${opened.url}`,
    `PNG: ${opened.pngPath}`,
    `${opened.summary} 화면에서 고른 항목은 에이전트가 current_view로 읽어요.`,
  ];
  if (opened.note) lines.push(opened.note);
  return { output: lines.join('\n'), exitCode: 0 };
}

export async function structureRulesCommand(
  opts: StructureCliOptions & { ref?: string; base?: string; rules?: string },
  terminal?: TrustTerminal,
): Promise<StructureCliResult> {
  const { repoRoot, ...rest } = common(opts, terminal);
  const result = await structureRules(repoRoot, {
    ...rest,
    ref: opts.ref,
    base: opts.base,
    rulesPath: opts.rules,
  });
  const failed = result.violations.length > 0 || result.errors.length > 0;
  const exitCode = failed ? 1 : 0;
  return { output: opts.json ? json(result) : formatRulesCheck(result), exitCode };
}

/** commander action에서 결과를 찍고 종료 코드를 건다 */
export async function printStructure(
  run: Promise<StructureCliResult> | StructureCliResult,
): Promise<void> {
  try {
    const { output, exitCode } = await run;
    console.log(output);
    if (exitCode !== 0) process.exitCode = exitCode;
  } catch (err) {
    console.error(`structure: ${errorMessage(err)}`);
    process.exitCode = 1;
  }
}
