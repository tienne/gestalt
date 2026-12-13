import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isInsideRoot } from '#core/utils/inside-root.js';
import { maskSecrets, maskSecretsKeepLines } from '#core/utils/secret-mask.js';
import { anchorFiles, validatePassageAnchors } from '#engine/explain/index.js';
import { openInBrowser } from '#viewer/digest/server.js';
import {
  EXPLAIN_VIEW_HEAD,
  EXPLAIN_VIEWS,
  type ExplainView,
  leadingHeading,
  placePassages,
  renderExplainView,
  splitLines,
} from '#viewer/explain-view/index.js';
import { errorMessage } from '#core/core/errors.js';

/**
 * `gestalt explain-view` — 설명본과 구절 짝 파일로 산문과 코드 나란히 보기 HTML을 쓴다.
 * engine이 짝을 검사하고 viewer가 그린다. 둘을 잇는 건 이 명령이라 두 그룹은 서로 부르지 않는다
 */

export interface ExplainViewOptions {
  explain: string;
  anchors: string;
  root?: string;
  out?: string;
  title?: string;
  view?: string;
  open?: boolean;
  json?: boolean;
}

export interface ExplainViewResult {
  out: string;
  anchors: number;
  files: string[];
  /** 코드와 설명본, 구절, 메모에서 가린 비밀값 자리 수 */
  masked: number;
}

/** 짝 파일 하나의 크기 상한. 넘으면 읽지 않는다 */
export const MAX_ANCHOR_FILE_BYTES = 1_048_576;

type ReadResult = { text: string } | { reason: string };

/** 이 이름의 디렉토리 아래는 읽지 않는다 */
const SECRET_DIRS = [
  '.git',
  'node_modules',
  '.ssh',
  '.aws',
  '.gnupg',
  '.docker',
  '.kube',
  '.terraform',
  '.vault',
];
/** 이름이 정확히 이것이면 읽지 않는다. 공개 키(.pub)는 이름이 달라 그대로 읽는다 */
const SECRET_NAMES = [
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  '.npmrc',
  '.netrc',
  '.pypirc',
  '.pgpass',
  'credentials',
  '.htpasswd',
  '.git-credentials',
  '.vault-token',
  '.yarnrc.yml',
  '.envrc',
  '.dockercfg',
  'terraform.tfstate.backup',
];
const SECRET_EXTS = [
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.p8',
  '.jks',
  '.keystore',
  '.tfstate',
  '.tfvars',
];

/** 비밀이 들었을 수 있어 짝으로 가리켜도 읽지 않는 파일. 레포 루트 기준 상대 경로를 소문자로 보고 판정한다 */
function secretLike(rel: string): boolean {
  const parts = rel.toLowerCase().split(/[\\/]/);
  const name = parts[parts.length - 1] ?? '';
  if (parts.some((p) => SECRET_DIRS.includes(p))) return true;
  if (name === '.env' || name.startsWith('.env.')) return true;
  if (SECRET_NAMES.includes(name)) return true;
  return SECRET_EXTS.includes(extname(name));
}

/** 레포 루트 안의 일반 파일만 읽는다. 못 읽으면 이유를 돌려준다. 심링크가 가리키는 실제 경로는 이유에 싣지 않는다 */
function readInside(root: string, file: string): ReadResult {
  const path = resolve(root, file);
  if (!existsSync(path)) return { reason: '파일이 없어요' };
  const stat = statSync(path);
  if (!stat.isFile()) return { reason: '일반 파일이 아니에요' };
  if (!isInsideRoot(root, path)) {
    return { reason: '레포 밖을 가리키는 심링크라 읽지 않았어요' };
  }
  const real = realpathSync(path);
  if (secretLike(relative(root, real)) || secretLike(file)) {
    return { reason: '비밀이 들었을 수 있는 파일이라 읽지 않았어요' };
  }
  if (stat.size > MAX_ANCHOR_FILE_BYTES) {
    return { reason: `크기가 1MB를 넘어 읽지 않았어요 (${stat.size}바이트)` };
  }
  return { text: readFileSync(real, 'utf8') };
}

/** 파일 앞부분만 읽는다. 큰 파일을 통째로 읽지 않으려는 것이다 */
function readHead(path: string, bytes: number): string {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    return buf.toString('utf8', 0, readSync(fd, buf, 0, bytes, 0));
  } finally {
    closeSync(fd);
  }
}

/** --out 자리를 확인한다. 이 명령이 쓴 HTML(EXPLAIN_VIEW_HEAD로 시작)이 아닌 파일은 덮어쓰지 않는다 */
function checkOut(out: string): void {
  if (extname(out).toLowerCase() !== '.html') {
    throw new Error(`--out은 .html 파일이어야 해요: ${out}`);
  }
  if (!existsSync(out) && !isSymlink(out)) return;
  if (isSymlink(out)) throw new Error(`--out이 심링크라 덮어쓰지 않았어요: ${out}`);
  if (!lstatSync(out).isFile()) throw new Error(`--out이 일반 파일이 아니에요: ${out}`);
  if (!readHead(out, 1024).startsWith(EXPLAIN_VIEW_HEAD)) {
    throw new Error(`이미 있는 다른 파일이라 덮어쓰지 않았어요: ${out}`);
  }
}

function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function titleOf(explanation: string, explainPath: string): string {
  return leadingHeading(explanation) ?? basename(explainPath, extname(explainPath));
}

function parseView(view: string | undefined): ExplainView | undefined {
  if (view === undefined) return undefined;
  if ((EXPLAIN_VIEWS as readonly string[]).includes(view)) return view as ExplainView;
  throw new Error(`--view는 ${EXPLAIN_VIEWS.join(', ')} 중 하나예요: ${view}`);
}

type NumberedPassage = { id: string; passage: string; n: number };

/**
 * engine 검사가 실패했을 때도 구절 위치를 보려고 id와 passage가 문자열인 항목만 고른다.
 * n은 짝 배열 안의 원래 순번이라 앞 항목이 빠져도 engine 오류의 n번째 짝과 같은 번호가 된다
 */
function passageItems(raw: unknown): NumberedPassage[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { anchors?: unknown }).anchors)
      ? (raw as { anchors: unknown[] }).anchors
      : [];
  return list.flatMap((item, i) => {
    if (!item || typeof item !== 'object') return [];
    const { id, passage } = item as { id?: unknown; passage?: unknown };
    return typeof id === 'string' && typeof passage === 'string' ? [{ id, passage, n: i + 1 }] : [];
  });
}

/** 검사와 렌더, 파일 쓰기까지. 실패하면 이유를 모아 던진다 */
export function buildExplainView(opts: ExplainViewOptions): ExplainViewResult {
  const view = parseView(opts.view);
  const root = realpathSync(resolve(opts.root ?? process.cwd()));
  const explainPath = resolve(opts.explain);
  const rawExplanation = readFileSync(explainPath, 'utf8');
  if (rawExplanation.trim() === '') throw new Error('설명본이 비어 있어요.');
  // 출력 HTML은 슬랙이나 PR로 공유되는 산출물이라 파일 이름이 평범해도 값을 가린다.
  // 구절 매칭이 가린 설명본 기준으로 돌아야 해서 passage도 같은 함수로 가린다
  let masked = 0;
  const mask = (text: string): string => {
    const r = maskSecrets(text);
    masked += r.masked;
    return r.text;
  };
  const explanation = mask(rawExplanation);

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(resolve(opts.anchors), 'utf8'));
  } catch (e) {
    throw new Error(`짝 파일을 JSON으로 읽지 못했어요: ${(e as Error).message}`, { cause: e });
  }

  const out = resolve(
    opts.out ??
      join(dirname(explainPath), `${basename(explainPath, extname(explainPath))}.view.html`),
  );
  checkOut(out);

  // 짝 파일 이름이 __proto__나 constructor여도 Object 기본 속성과 섞이지 않게 프로토타입 없는 객체를 쓴다
  const files = Object.create(null) as Record<string, string>;
  const lineCounts = Object.create(null) as Record<string, number>;
  const skipped: string[] = [];
  const skippedNames = new Set<string>();
  // 절대 경로와 ..으로 밖을 가리키는 경로는 anchorFiles가 빼고 engine 검사가 오류로 알린다
  for (const name of anchorFiles(raw)) {
    const read = readInside(root, name);
    if ('reason' in read) {
      skipped.push(`${name}: ${read.reason}`);
      skippedNames.add(name);
      continue;
    }
    // 줄 번호로 범위를 가리키므로 줄 수를 지키는 쪽으로 가린다. lineCounts는 원문 기준이고 두 값은 같다
    const code = maskSecretsKeepLines(read.text);
    masked += code.masked;
    files[name] = code.text;
    lineCounts[name] = splitLines(read.text).length;
  }

  const checked = validatePassageAnchors(raw, { lineCounts });
  // 읽지 않은 파일은 아래 '읽지 않은 파일'에 이유가 한 번 나오니 engine의 '찾지 못했어요'는 뺀다
  const errors = checked.ok
    ? []
    : checked.errors.filter(
        (e) => ![...skippedNames].some((n) => e.endsWith(`: ${n} 파일을 찾지 못했어요`)),
      );
  const title = opts.title ?? titleOf(explanation, explainPath);
  // 구절 위치는 viewer가 그릴 때와 같은 규칙으로 본다. engine 검사가 실패해도 고칠 것을 한 번에 보이려고 돌린다
  const anchors = checked.ok
    ? checked.anchors.map((a) => ({
        ...a,
        passage: mask(a.passage),
        ...(a.note !== undefined ? { note: mask(a.note) } : {}),
      }))
    : [];
  const passages: NumberedPassage[] = checked.ok
    ? anchors.map((a, i) => ({ id: a.id, passage: a.passage, n: i + 1 }))
    : passageItems(raw).map((p) => ({ ...p, passage: maskSecrets(p.passage).text }));
  const placed = placePassages(explanation, title, passages);
  const missing = new Set(placed.missing);
  const overlapped = new Set(placed.overlapped);
  passages.forEach((a) => {
    const label = `${a.n}번째 짝(${a.id})의 passage`;
    if (missing.has(a.id)) {
      errors.push(
        `${label}: 설명본에 없는 구절이에요. 문단, 목록 항목, 제목 하나 안에 있어야 하고 코드 블록 안은 안 돼요`,
      );
    } else if (overlapped.has(a.id)) {
      errors.push(`${label}: 앞 구절과 겹쳐요. 겹치지 않게 줄이거나 나눠요`);
    }
  });
  if (errors.length > 0 || skipped.length > 0) {
    const lines = errors.map((e) => `- ${e}`);
    if (skipped.length > 0) lines.push('읽지 않은 파일', ...skipped.map((e) => `- ${e}`));
    throw new Error(`짝 데이터에 문제가 있어요.\n${lines.join('\n')}`);
  }
  if (!checked.ok) throw new Error('짝 데이터에 문제가 있어요.');

  const html = renderExplainView({
    title,
    explanation,
    anchors,
    files,
    view,
  });
  writeFileSync(out, html);
  return {
    out,
    anchors: anchors.length,
    files: [...new Set(anchors.map((a) => a.file))],
    masked,
  };
}

export async function explainViewCommand(opts: ExplainViewOptions): Promise<void> {
  let r: ExplainViewResult;
  try {
    r = buildExplainView(opts);
  } catch (e) {
    console.error(errorMessage(e));
    process.exit(1);
  }
  if (r.masked > 0) console.error(`비밀값으로 보이는 자리 ${r.masked}곳을 가려서 실었어요.`);
  if (opts.json) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`구절 ${r.anchors}개, 파일 ${r.files.length}개`);
    console.log(`저장: ${r.out}`);
  }
  if (opts.open) await openInBrowser(pathToFileURL(r.out).href);
}
