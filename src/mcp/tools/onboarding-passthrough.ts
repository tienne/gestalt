import { existsSync, readFileSync, statSync, type Stats } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { onboardingGuide } from '#viewer/onboarding/guide.js';
import { lintOnboarding, onboardingErrors, type OnboardingIssue } from '#viewer/onboarding/lint.js';
import { renderOnboardingHtml } from '#viewer/onboarding/render.js';
import { onboardingSchema, type Onboarding, type Reader } from '#viewer/onboarding/schema.js';
import { isValidOnboardingSlug, OnboardingStore } from '#viewer/onboarding/store.js';
import { log } from '#core/core/log.js';
import { isInsideRoot } from '#core/utils/inside-root.js';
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

/**
 * render 성공 응답. reader는 HTML에 기본 독자로 박은 IR 값이라 스킬이 사용자가 고른 값과 맞는지 본다.
 * htmlUrl은 쿼리 없는 file 주소다. 다른 독자로 여는 링크가 필요하면 뒤에 `?reader=`를 붙인다
 */
export interface OnboardingRenderResult {
  ok: true;
  action: 'render';
  slug: string;
  reader: Reader;
  htmlPath: string;
  htmlUrl: string;
  jsonPath: string;
  copiedFrom?: string;
  warnings: OnboardingIssue[];
}

type Loaded = { ok: true; ir: Onboarding; fromFile: boolean } | OnboardingFailure;

/** 입력으로 받은 경로를 응답에 실을 때 쓴다. 절대 경로를 그대로 돌려주면 레포 밖 구조가 새어 나간다 */
const shownPath = (input: OnboardingToolInput): string =>
  input.irPath ?? `.gestalt/onboarding/${input.slug ?? ''}/onboarding.json`;

/** 경로를 글자로만 보고 repoRoot 밖이면 true. 파일을 건드리기 전에 거른다 */
function outsideByName(repoRoot: string, path: string): boolean {
  const rel = relative(repoRoot, path);
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

/** irPath가 있으면 그 파일을, 없으면 slug 저장본을 읽어 스키마로 검사한다. irPath는 repoRoot 안만 받는다 */
function loadIr(input: OnboardingToolInput, repoRoot: string): Loaded {
  let path: string;
  if (input.irPath) {
    path = resolve(repoRoot, input.irPath);
    if (outsideByName(repoRoot, path))
      return fail('IR_PATH_OUTSIDE', 'irPath는 repoRoot 안에 있어야 한다');
  } else {
    if (!isValidOnboardingSlug(input.slug))
      return fail('INVALID_SLUG', 'irPath나 올바른 slug가 필요하다');
    path = new OnboardingStore(repoRoot).jsonPath(input.slug);
  }
  const st = statOrNull(path);
  if (!st?.isFile()) return fail('IR_NOT_FOUND', `onboarding.json이 없다: ${shownPath(input)}`);
  // 글자로는 안이어도 심볼릭 링크를 따라가면 밖일 수 있다
  if (!isInsideRoot(repoRoot, path))
    return fail('IR_PATH_OUTSIDE', 'irPath는 repoRoot 안에 있어야 한다');
  if (st.size > MAX_IR_BYTES) return fail('IR_TOO_LARGE', 'onboarding.json이 5MB를 넘는다');
  let text: string;
  try {
    text = readFileSync(path, 'utf-8');
  } catch {
    return fail('IR_UNREADABLE', `onboarding.json을 읽지 못했다: ${shownPath(input)}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // 파서 메시지에 파일 내용 일부가 섞여 나오므로 그대로 돌려주지 않는다
    return fail('IR_NOT_JSON', 'onboarding.json이 JSON 형식이 아니다');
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
  return { ok: true, ir: parsed.data, fromFile: Boolean(input.irPath) };
}

function statOrNull(path: string): Stats | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

function handleValidate(input: OnboardingToolInput, repoRoot: string): object {
  const loaded = loadIr(input, repoRoot);
  if (!loaded.ok) return loaded;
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
  if (!loaded.ok) return loaded;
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
    // 스키마가 걸러낸 값을 저장한다. 모르는 칸은 빠지고 irPath로 받은 IR은 다음부터 slug로 부를 수 있다
    const written = store.write(loaded.ir.slug, loaded.ir, html);
    if (!written.ok) return fail(written.code, written.message);
    const result: OnboardingRenderResult = {
      ok: true,
      action: 'render',
      slug: loaded.ir.slug,
      reader: loaded.ir.reader,
      htmlPath: written.htmlPath,
      // 경로를 file://에 그대로 이으면 #, ?, %에서 주소가 끊긴다
      htmlUrl: pathToFileURL(written.htmlPath).href,
      jsonPath: written.jsonPath,
      copiedFrom: loaded.fromFile ? input.irPath : undefined,
      warnings: warningsOf(issues),
    };
    return result;
  } catch (e) {
    log(`ges_onboarding render 실패: ${e instanceof Error ? e.message : String(e)}`);
    return fail('RENDER_FAILED', e instanceof Error ? e.message : String(e));
  }
}

export function handleOnboardingPassthrough(
  input: OnboardingToolInput,
  cwd: string = process.cwd(),
): object {
  if (input.action === 'guide') return onboardingGuide();
  const repoRoot = resolve(cwd, input.repoRoot ?? '.');
  // 아무 폴더에나 .gestalt를 만들지 않게 레포나 gestalt를 쓰는 폴더만 받는다. 워크트리의 .git은 파일이라 있는지만 본다
  if (
    !statOrNull(repoRoot)?.isDirectory() ||
    !['.git', '.gestalt'].some((n) => existsSync(join(repoRoot, n)))
  )
    return fail('INVALID_REPO_ROOT', 'repoRoot는 .git이나 .gestalt가 있는 폴더여야 한다');
  return input.action === 'validate'
    ? handleValidate(input, repoRoot)
    : handleRender(input, repoRoot);
}
