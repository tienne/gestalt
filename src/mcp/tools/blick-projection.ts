import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  BookmarkError,
  UntrustedRendererError,
  ensureRendererTrusted,
  findRenderer,
  projectionFromDiff,
  projectionFromDocument,
  renderProjection,
  repoBookmarkStore,
  structureDiff,
  structureExtract,
  defaultRendererId,
  type ExtractionReport,
  type ProjectionModel,
  type Renderer,
  type RendererTrustOptions,
  type StructureCommandOptions,
} from '#code-graph/structure/index.js';
import {
  projectionViewStore,
  type ProjectionInput,
  type ProjectionViewStore,
} from '#viewer/blick/projection-view.js';
import { projectionPagePath } from '#viewer/blick/server.js';
import type { BlickInput } from '../schemas.js';
import { sharedBlickServer } from '../../cli/commands/blick.js';

/** 그림 한 장을 고르는 요청. bookmark를 주면 거기 적힌 비교 지점과 추출기를 쓴다 */
export interface ProjectionRequest {
  repoRoot: string;
  extractor?: string;
  base?: string;
  head?: string;
  bookmark?: string;
  renderer?: string;
  title?: string;
  /** 바뀐 것과 영향 받는 것만이 아니라 전부 그린다. CLI의 `--all`이 넘긴다 */
  all?: boolean;
  /** PNG를 쓸 경로. 비우면 .gestalt/structure/renders 아래. CLI의 `--out`이 넘긴다 */
  out?: string;
}

export interface ProjectionDeps {
  /** 추출기 레지스트리와 신뢰 정책. 테스트가 사용자 추출기를 넣는다 */
  structure?: Pick<
    StructureCommandOptions,
    'registry' | 'config' | 'allowToolchain' | 'trust' | 'noCache'
  >;
  /** 사용자 렌더러 신뢰. MCP는 기억한 신뢰만 쓴다. CLI는 사람에게 묻는 prompt를 넘긴다 */
  rendererTrust?: RendererTrustOptions;
  store?: ProjectionViewStore;
  /** 화면을 띄운 서버 주소. 비우면 이 프로세스의 공유 뷰어를 띄워 쓴다 */
  viewerUrl?: () => Promise<string>;
}

export interface ProjectionFailure {
  ok: false;
  code: string;
  message: string;
}

function fail(code: string, message: string): ProjectionFailure {
  return { ok: false, code, message };
}

/** 그린 결과. 화면에 열기 전 단계라 CLI가 PNG만 뽑을 때도 쓴다 */
export interface BuiltProjection {
  ok: true;
  repoRoot: string;
  extractor: string;
  base?: string;
  head?: string;
  bookmark?: string;
  renderer: string;
  model: ProjectionModel;
  svg: string;
  png: Buffer;
  drawnItems: string[];
  /** 비교 그림인데 sources가 안 바뀌어 한 시점 그림으로 그렸으면 true */
  unchanged: boolean;
}

function extractorError(report: ExtractionReport, id: string): string | undefined {
  const err = report.errors.find((e) => e.id === id);
  if (err) return `${id} 추출기가 실패했어요: ${err.message}`;
  const skipped = report.skipped.find((s) => s.id === id);
  if (skipped)
    return `${id} 추출기를 건너뛰었어요(${skipped.reason}${skipped.detail ? `: ${skipped.detail}` : ''})`;
  return undefined;
}

interface Target {
  extractor: string;
  base?: string;
  head?: string;
  renderer?: string;
  bookmark?: string;
  scope: ProjectionModel['scope'];
}

function resolveTarget(req: ProjectionRequest): Target | ProjectionFailure {
  const scope: Target['scope'] = req.all ? 'all' : 'review';
  if (req.bookmark) {
    let mark;
    try {
      mark = repoBookmarkStore(req.repoRoot).get(req.bookmark);
    } catch (e) {
      if (e instanceof BookmarkError) return fail('BOOKMARK_UNREADABLE', e.message);
      throw e;
    }
    if (!mark) return fail('BOOKMARK_NOT_FOUND', `북마크 ${req.bookmark}가 없어요`);
    return {
      extractor: mark.extractor,
      base: mark.base,
      ...(mark.head ? { head: mark.head } : {}),
      ...((req.renderer ?? mark.renderer) ? { renderer: req.renderer ?? mark.renderer } : {}),
      bookmark: mark.name,
      scope,
    };
  }
  if (!req.extractor) return fail('EXTRACTOR_REQUIRED', 'extractor나 bookmark 중 하나가 필요해요');
  return {
    extractor: req.extractor,
    ...(req.base ? { base: req.base } : {}),
    ...(req.head ? { head: req.head } : {}),
    ...(req.renderer ? { renderer: req.renderer } : {}),
    scope,
  };
}

async function modelFor(
  repoRoot: string,
  target: Target,
  title: string | undefined,
  structure: ProjectionDeps['structure'],
): Promise<{ model: ProjectionModel; unchanged: boolean } | ProjectionFailure> {
  const opts = { ...structure, extractors: [target.extractor] };
  if (target.base) {
    const ruled = await structureDiff(repoRoot, { ...opts, base: target.base, head: target.head });
    const cmp = ruled.compare;
    const err =
      extractorError(cmp.head.report, target.extractor) ??
      extractorError(cmp.base.report, target.extractor);
    if (err) return fail('EXTRACTOR_FAILED', err);
    const diff = cmp.diffs.find((d) => d.extractor === target.extractor);
    const headDoc = cmp.head.documents.find((d) => d.extractor === target.extractor);
    if (diff) {
      return { model: projectionFromDiff(diff, headDoc, title, target.scope), unchanged: false };
    }
  }
  // 한 시점 그림이거나 비교 범위에서 sources가 안 바뀌었으면 head 시점 구조를 그대로 그린다
  const result = await structureExtract(repoRoot, { ...opts, ref: target.head });
  const err = extractorError(result.report, target.extractor);
  if (err) return fail('EXTRACTOR_FAILED', err);
  const doc = result.documents.find((d) => d.extractor === target.extractor);
  if (!doc)
    return fail(
      'EXTRACTOR_NOT_APPLICABLE',
      `${target.extractor} 추출기가 이 시점에서 돌 파일이 없어요`,
    );
  const unchanged = target.base !== undefined;
  // 비교했는데 안 바뀌었으면 리뷰 범위 그림은 비어야 맞다. 전부 그리기만 head 구조를 그린다
  const scope = unchanged ? target.scope : 'all';
  const model = projectionFromDocument(doc, title, scope);
  return { model, unchanged };
}

function pickRenderer(repoRoot: string, id: string): Renderer | ProjectionFailure {
  try {
    return findRenderer(repoRoot, id);
  } catch (e) {
    return fail('RENDERER_NOT_FOUND', e instanceof Error ? e.message : String(e));
  }
}

/** 요청을 그림으로 만든다. 사용자 렌더러는 신뢰 장치를 거친 뒤에만 돈다 */
export async function buildProjection(
  req: ProjectionRequest,
  deps: Pick<ProjectionDeps, 'structure' | 'rendererTrust'> = {},
): Promise<BuiltProjection | ProjectionFailure> {
  const repoRoot = resolve(req.repoRoot);
  const target = resolveTarget({ ...req, repoRoot });
  if ('ok' in target) return target;
  // 고른 렌더러는 추출 전에 찾고 신뢰를 본다. 사용자 렌더러가 막히면 추출을 돌릴 까닭이 없다
  const chosen = target.renderer ? pickRenderer(repoRoot, target.renderer) : undefined;
  if (chosen && 'ok' in chosen) return chosen;
  if (chosen) {
    try {
      await ensureRendererTrusted(repoRoot, chosen, deps.rendererTrust ?? {});
    } catch (e) {
      if (e instanceof UntrustedRendererError) return fail('RENDERER_UNTRUSTED', e.message);
      throw e;
    }
  }
  const built = await modelFor(repoRoot, target, req.title, deps.structure);
  if ('ok' in built) return built;
  // 안 골랐으면 모델을 보고 내장 렌더러를 고른다. 내장이라 신뢰를 볼 필요가 없다
  const renderer = chosen ?? pickRenderer(repoRoot, defaultRendererId(built.model));
  if ('ok' in renderer) return renderer;
  let rendered;
  try {
    rendered = await renderProjection(renderer, built.model);
  } catch (e) {
    return fail('RENDER_FAILED', e instanceof Error ? e.message : String(e));
  }
  return {
    ok: true,
    repoRoot,
    extractor: target.extractor,
    ...(target.base ? { base: target.base } : {}),
    ...(target.head ? { head: target.head } : {}),
    ...(target.bookmark ? { bookmark: target.bookmark } : {}),
    renderer: rendered.renderer,
    model: built.model,
    svg: rendered.svg,
    png: rendered.png,
    drawnItems: rendered.drawnItems,
    unchanged: built.unchanged,
  };
}

/** 그림 PNG를 두는 자리. 같은 그림은 같은 파일이 된다 */
export function projectionPngPath(repoRoot: string, extractor: string, svg: string): string {
  const hash = createHash('sha256').update(svg, 'utf8').digest('hex').slice(0, 12);
  return join(repoRoot, '.gestalt', 'structure', 'renders', `${extractor}-${hash}.png`);
}

/** 그림 PNG를 쓴다. out을 주면 그 경로에, 비우면 renders 아래에 쓴다 */
export function writeProjectionPng(built: BuiltProjection, out?: string): string {
  const path = out ? resolve(out) : projectionPngPath(built.repoRoot, built.extractor, built.svg);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, built.png);
  return path;
}

function changeCount(model: ProjectionModel): number {
  return (
    model.items.filter((i) => i.change).length + model.relations.filter((r) => r.change).length
  );
}

/** 그림 결과를 한 줄로 알린다. CLI와 open_projection 응답이 같이 쓴다 */
export function projectionSummaryLine(model: ProjectionModel, drawnItems: number): string {
  if (model.scope === 'all') {
    return `항목 ${model.items.length}개 중 ${drawnItems}개를 그렸고 변경은 ${changeCount(model)}개예요.`;
  }
  const changed = model.items.filter((i) => i.change).length;
  const affected = model.items.filter((i) => i.affected && !i.change).length;
  const hidden = model.omitted?.items ?? 0;
  const head =
    changed + affected === 0
      ? '바뀐 항목이 없어요.'
      : `바뀐 항목 ${changed}개와 영향 받는 항목 ${affected}개를 묶음 ${model.groups.length}개로 그렸어요.`;
  return hidden > 0 ? `${head} 안 바뀐 항목 ${hidden}개는 뺐어요(전부 보려면 --all).` : head;
}

async function defaultViewerUrl(): Promise<string> {
  return (await sharedBlickServer()).url;
}

/** open_projection. 그림을 만들어 PNG로 저장하고 Blick 화면에 연다. 이전 그림과 선택은 지운다 */
export async function openProjection(req: ProjectionRequest, deps: ProjectionDeps = {}) {
  const built = await buildProjection(req, deps);
  if (!built.ok) return built;
  const pngPath = writeProjectionPng(built, req.out);
  const input: ProjectionInput = {
    repoRoot: built.repoRoot,
    extractor: built.extractor,
    ...(built.base ? { base: built.base } : {}),
    ...(built.head ? { head: built.head } : {}),
    ...(built.bookmark ? { bookmark: built.bookmark } : {}),
    renderer: built.renderer,
    title: built.model.title,
    svg: built.svg,
    items: built.model.items,
    pngPath,
    scope: built.model.scope,
    groups: built.model.groups.map((g) => ({
      id: g.id,
      name: g.name,
      ...(g.kind ? { kind: g.kind } : {}),
      items: g.items,
      counts: g.counts,
      unchanged: g.unchanged,
      collapsed: g.collapsed,
    })),
    model: built.model,
  };
  const store = deps.store ?? projectionViewStore();
  const projection = store.open(input);
  const base = await (deps.viewerUrl ?? defaultViewerUrl)();
  return {
    ok: true as const,
    url: new URL(projectionPagePath(built.repoRoot), base).href,
    viewId: projection.viewId,
    extractor: built.extractor,
    ...(built.base ? { base: built.base } : {}),
    ...(built.head ? { head: built.head } : {}),
    ...(built.bookmark ? { bookmark: built.bookmark } : {}),
    renderer: built.renderer,
    title: built.model.title,
    pngPath,
    scope: built.model.scope,
    items: built.model.items.length,
    drawnItems: built.drawnItems.length,
    changes: changeCount(built.model),
    groups: built.model.groups.length,
    summary: projectionSummaryLine(built.model, built.drawnItems.length),
    ...(built.unchanged
      ? { note: '비교 범위에서 이 추출기의 sources가 안 바뀌어 head 시점 구조만 그렸어요' }
      : {}),
    hint: '사용자가 화면에서 항목을 고르면 current_view로 읽으세요',
  };
}

/** current_view. 열린 그림이 없으면 빈 선택이다. 그림 SVG는 싣지 않는다 */
export function currentProjectionView(
  repoRoot: string,
  store: ProjectionViewStore = projectionViewStore(),
) {
  const view = store.current(resolve(repoRoot));
  const p = view.projection;
  if (!p) return { ok: true as const, open: false, expanded: [], selected: [], selectedAt: null };
  return {
    ok: true as const,
    open: true,
    viewId: p.viewId,
    title: p.title,
    extractor: p.extractor,
    ...(p.base ? { base: p.base } : {}),
    ...(p.head ? { head: p.head } : {}),
    ...(p.bookmark ? { bookmark: p.bookmark } : {}),
    renderer: p.renderer,
    openedAt: p.openedAt,
    ...(p.pngPath ? { pngPath: p.pngPath } : {}),
    items: p.items.length,
    ...(p.scope ? { scope: p.scope } : {}),
    groups: (p.groups ?? []).map((g) => ({
      id: g.id,
      name: g.name,
      counts: g.counts,
      unchanged: g.unchanged,
      expanded: view.expanded.includes(g.id),
    })),
    expanded: view.expanded,
    selected: view.selected,
    selectedAt: view.selectedAt,
  };
}

export async function handleBlickProjection(
  input: BlickInput,
  cwd: string,
  deps: ProjectionDeps = {},
): Promise<object> {
  const repoRoot = resolve(input.repoRoot ?? cwd);
  if (input.action === 'current_view') return currentProjectionView(repoRoot, deps.store);
  return openProjection(
    {
      repoRoot,
      ...(input.extractor ? { extractor: input.extractor } : {}),
      ...(input.base ? { base: input.base } : {}),
      ...(input.head ? { head: input.head } : {}),
      ...(input.bookmark ? { bookmark: input.bookmark } : {}),
      ...(input.renderer ? { renderer: input.renderer } : {}),
      ...(input.title ? { title: input.title } : {}),
      ...(input.all ? { all: true } : {}),
    },
    deps,
  );
}
