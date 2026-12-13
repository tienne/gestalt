import { readSlideContext } from '#viewer/digest/slides.js';
import { resolve } from 'node:path';
import { loadConfig } from '#core/core/config.js';
import { extensionKey } from '#viewer/digest/blocks.js';
import { commentsMap } from '#viewer/digest/comments.js';
import { lensSourceForLint } from '#viewer/digest/lens-source.js';
import { knowledgeContext } from '#viewer/digest/lint-lens-context.js';
import { sceneSecs } from '#viewer/digest/scenes.js';
import { lintDigest, lintErrors, type DigestLintOptions } from '#viewer/digest/lint.js';
import { applyProse, extractProse } from '#viewer/digest/prose.js';
import { reportKey } from '#viewer/digest/reports.js';
import { DigestLintError, DigestLoadError, renderToFiles } from '#viewer/digest/render.js';
import { parseDigest, type Digest, type Transcript } from '#viewer/digest/schema.js';
import { DigestStore, isValidSlug } from '#viewer/digest/store.js';
import { loadDigestTemplates, templateMap, type TemplateLoad } from '#viewer/digest/templates.js';
import type { DigestInput } from '../schemas.js';
import { errorMessage } from '#core/core/errors.js';

interface DigestFailure {
  ok: false;
  errors: Array<{ code: string; message: string }>;
}

function fail(code: string, message: string): DigestFailure {
  return { ok: false, errors: [{ code, message }] };
}

interface Loaded {
  store: DigestStore;
  transcript: Transcript;
  digest: Digest;
}

function load(input: DigestInput, cwd: string): Loaded | DigestFailure {
  if (!isValidSlug(input.slug)) return fail('INVALID_SLUG', `slug가 올바르지 않다: ${input.slug}`);
  const store = new DigestStore(resolve(cwd, input.repoRoot ?? '.'));
  const t = store.readTranscript(input.slug);
  if (!t.ok) return fail(t.code, t.message);
  const raw = store.readDigestFile(input.slug);
  if (raw.kind === 'missing') return fail('DIGEST_NOT_FOUND', `digest.json이 없다: ${input.slug}`);
  if (raw.kind === 'invalid-json') return fail('DIGEST_NOT_JSON', raw.message);
  const parsed = parseDigest(raw.value);
  if (!parsed.ok) {
    return {
      ok: false,
      errors: parsed.error.issues.map((m) => ({ code: 'INVALID_DIGEST', message: m })),
    };
  }
  if (parsed.value.slug !== input.slug) {
    return fail(
      'SLUG_MISMATCH',
      `slug(${input.slug})와 digest.slug(${parsed.value.slug})가 다르다`,
    );
  }
  return { store, transcript: t.transcript, digest: parsed.value };
}

const templatesOf = (input: DigestInput, cwd: string): TemplateLoad =>
  loadDigestTemplates(
    resolve(cwd, input.repoRoot ?? '.'),
    loadConfig({}, { skipDotEnv: true }).skillsDir,
  );

// validate와 prose_apply가 같은 기준으로 lint해야 응답에 실린 오류가 서로 어긋나지 않는다.
// comments.json이 없을 때 null을 넘기면 댓글 블록이 없는 digest에도 오류가 붙어 undefined로 바꾼다
function lintContext(
  input: DigestInput,
  cwd: string,
  store: DigestStore,
): { tpl: TemplateLoad; options: DigestLintOptions } {
  const tpl = templatesOf(input, cwd);
  return {
    tpl,
    options: {
      templates: templateMap(tpl.templates),
      comments: commentsMap(store, input.slug) ?? undefined,
      // merge와 같이 scenes.json이 없으면 null을 넘긴다. shots가 없는 digest에는 아무 오류도 안 붙는다
      scenes: sceneSecs(store, input.slug),
      ...lensSourceForLint(store, input.slug),
      ...readSlideContext(store, input.slug),
      knowledge: knowledgeContext(store, input.slug),
    },
  };
}

function handleValidate(input: DigestInput, cwd: string): object {
  const loaded = load(input, cwd);
  if ('ok' in loaded) return loaded;
  const { tpl, options } = lintContext(input, cwd, loaded.store);
  const issues = lintDigest(loaded.digest, loaded.transcript, options);
  const errors = lintErrors(issues);
  return {
    ok: errors.length === 0,
    action: 'validate',
    slug: input.slug,
    reports: loaded.digest.reports.map((r) => reportKey(r.options)),
    extensions: loaded.digest.extensions.map(extensionKey),
    errors,
    warnings: issues.filter((i) => i.severity === 'warning'),
    templateWarnings: tpl.warnings,
  };
}

// renderToFiles가 읽기와 lint 차단까지 하니 여기서 미리 읽지 않고 결과와 오류만 옮긴다
function handleRender(input: DigestInput, cwd: string): object {
  if (!isValidSlug(input.slug)) return fail('INVALID_SLUG', `slug가 올바르지 않다: ${input.slug}`);
  try {
    const tpl = templatesOf(input, cwd);
    const r = renderToFiles(input.slug, {
      repoRoot: resolve(cwd, input.repoRoot ?? '.'),
      inlineFrames: input.inlineFrames,
      omitCrops: input.omitCrops,
      templates: tpl.templates,
    });
    return { ok: true, action: 'render', ...r, templateWarnings: tpl.warnings };
  } catch (e) {
    if (e instanceof DigestLintError) {
      return {
        ...fail('RENDER_BLOCKED', `validate 오류 ${e.issues.length}개가 남아 있어 렌더하지 않았다`),
        lintErrors: e.issues,
      };
    }
    if (e instanceof DigestLoadError) return fail(e.code, e.message);
    // lint와 무관한 실패라 validate를 다시 돌려도 안 풀린다
    return fail('RENDER_FAILED', errorMessage(e));
  }
}

function handleProseExtract(input: DigestInput, cwd: string): object {
  const loaded = load(input, cwd);
  if ('ok' in loaded) return loaded;
  const items = extractProse(loaded.digest);
  return { ok: true, action: 'prose_extract', slug: input.slug, items, count: items.length };
}

function handleProseApply(input: DigestInput, cwd: string): object {
  const loaded = load(input, cwd);
  if ('ok' in loaded) return loaded;
  if (!input.items) {
    return fail(
      'ITEMS_REQUIRED',
      'prose_apply에는 prose_extract가 준 path와 hash를 담은 items가 필요하다',
    );
  }
  const { digest, applied, unchanged, warnings } = applyProse(loaded.digest, input.items);
  const reparsed = parseDigest(digest);
  if (!reparsed.ok) {
    return {
      ok: false,
      errors: reparsed.error.issues.map((m) => ({ code: 'APPLY_BROKE_SCHEMA', message: m })),
    };
  }
  const dryRun = input.dryRun === true;
  // 바뀐 게 없으면 다시 쓰지 않는다. 손으로 쓴 원본 꼴이 그대로 남는다
  const saved = !dryRun && applied > 0;
  if (saved) loaded.store.saveDigest(reparsed.value);
  return {
    ok: true,
    action: 'prose_apply',
    slug: input.slug,
    digestPath: loaded.store.digestPath(input.slug),
    dryRun,
    saved,
    applied,
    unchanged,
    warnings,
    lint: lintDigest(
      reparsed.value,
      loaded.transcript,
      lintContext(input, cwd, loaded.store).options,
    ),
  };
}

export function handleDigestPassthrough(input: DigestInput, cwd: string = process.cwd()): object {
  switch (input.action) {
    case 'validate':
      return handleValidate(input, cwd);
    case 'render':
      return handleRender(input, cwd);
    case 'prose_extract':
      return handleProseExtract(input, cwd);
    case 'prose_apply':
      return handleProseApply(input, cwd);
  }
}
