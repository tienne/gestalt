import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { onboardingGuide } from '#viewer/onboarding/guide.js';
import { lintOnboarding, onboardingErrors, type OnboardingIssue } from '#viewer/onboarding/lint.js';
import { renderOnboardingHtml } from '#viewer/onboarding/render.js';
import { onboardingSchema, type Onboarding } from '#viewer/onboarding/schema.js';
import { isValidOnboardingSlug, OnboardingStore } from '#viewer/onboarding/store.js';
import { log } from '#core/core/log.js';
import type { OnboardingToolInput } from '../schemas.js';

interface OnboardingFailure {
  ok: false;
  errors: Array<{ code: string; message: string; path?: string }>;
}

function fail(code: string, message: string): OnboardingFailure {
  return { ok: false, errors: [{ code, message }] };
}

const MAX_IR_BYTES = 5 * 1024 * 1024;

const warningsOf = (issues: readonly OnboardingIssue[]) =>
  issues.filter((i) => i.severity === 'warning');

/** irPath가 있으면 그 파일을, 없으면 slug 저장본을 읽어 스키마로 검사한다 */
function loadIr(
  input: OnboardingToolInput,
  repoRoot: string,
): { ir: Onboarding; raw: unknown; fromFile: boolean } | OnboardingFailure {
  let path: string;
  if (input.irPath) {
    path = isAbsolute(input.irPath) ? input.irPath : resolve(repoRoot, input.irPath);
  } else {
    if (!isValidOnboardingSlug(input.slug))
      return fail('INVALID_SLUG', 'irPath나 올바른 slug가 필요하다');
    path = new OnboardingStore(repoRoot).jsonPath(input.slug);
  }
  if (!existsSync(path) || !statSync(path).isFile()) {
    return fail('IR_NOT_FOUND', `onboarding.json이 없다: ${path}`);
  }
  if (statSync(path).size > MAX_IR_BYTES)
    return fail('IR_TOO_LARGE', 'onboarding.json이 5MB를 넘는다');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf-8'));
  } catch (err) {
    return fail(
      'IR_NOT_JSON',
      `JSON을 읽지 못했다: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const parsed = onboardingSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((e) => ({
        code: 'INVALID_ONBOARDING',
        path: e.path.join('.'),
        message: e.message,
      })),
    };
  }
  if (input.slug && input.slug !== parsed.data.slug) {
    return fail('SLUG_MISMATCH', `slug(${input.slug})와 IR slug(${parsed.data.slug})가 다르다`);
  }
  return { ir: parsed.data, raw, fromFile: Boolean(input.irPath) };
}

function handleValidate(input: OnboardingToolInput, repoRoot: string): object {
  const loaded = loadIr(input, repoRoot);
  if ('ok' in loaded) return loaded;
  const issues = lintOnboarding(loaded.ir);
  const errors = onboardingErrors(issues);
  return {
    ok: errors.length === 0,
    action: 'validate',
    slug: loaded.ir.slug,
    errors,
    warnings: warningsOf(issues),
  };
}

function handleRender(input: OnboardingToolInput, repoRoot: string): object {
  const loaded = loadIr(input, repoRoot);
  if ('ok' in loaded) return loaded;
  const issues = lintOnboarding(loaded.ir);
  const errors = onboardingErrors(issues);
  if (errors.length > 0) {
    return {
      ...fail('RENDER_BLOCKED', `validate 오류 ${errors.length}개가 남아 있어 렌더하지 않았다`),
      lintErrors: errors,
    };
  }
  try {
    const html = renderOnboardingHtml(loaded.ir);
    const store = new OnboardingStore(repoRoot);
    // 저장본은 세션이 쓴 그대로 둔다. irPath로 받은 IR만 저장소에 옮겨 다음 render를 slug로 부를 수 있게 한다
    const written = store.write(loaded.ir.slug, loaded.raw, html);
    if (!written.ok) return fail(written.code, written.message);
    return {
      ok: true,
      action: 'render',
      slug: loaded.ir.slug,
      htmlPath: written.htmlPath,
      jsonPath: written.jsonPath,
      copiedFrom: loaded.fromFile ? input.irPath : undefined,
      warnings: warningsOf(issues),
    };
  } catch (e) {
    log(`ges_onboarding render 실패: ${e instanceof Error ? e.message : String(e)}`);
    return fail('RENDER_FAILED', e instanceof Error ? e.message : String(e));
  }
}

export function handleOnboardingPassthrough(
  input: OnboardingToolInput,
  cwd: string = process.cwd(),
): object {
  const repoRoot = resolve(cwd, input.repoRoot ?? '.');
  switch (input.action) {
    case 'guide':
      return onboardingGuide();
    case 'validate':
      return handleValidate(input, repoRoot);
    case 'render':
      return handleRender(input, repoRoot);
  }
}
