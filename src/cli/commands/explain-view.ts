import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validatePassageAnchors } from '#engine/explain/index.js';
import { openInBrowser } from '#viewer/digest/server.js';
import { EXPLAIN_VIEWS, type ExplainView, renderExplainView } from '#viewer/explain-view/index.js';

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
}

const lineCount = (text: string) =>
  text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').length;

/** 레포 루트 안의 파일만 읽는다. 심링크로 밖을 가리키는 파일도 막는다 */
function readInside(root: string, file: string): string | undefined {
  const path = resolve(root, file);
  if (!existsSync(path) || !statSync(path).isFile()) return undefined;
  const real = realpathSync(path);
  if (real !== root && !real.startsWith(root + sep)) return undefined;
  return readFileSync(real, 'utf8');
}

function fileNames(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { anchors?: unknown }).anchors)
      ? (raw as { anchors: unknown[] }).anchors
      : [];
  const names = new Set<string>();
  for (const a of list) {
    const file = a && typeof a === 'object' ? (a as { file?: unknown }).file : undefined;
    if (typeof file === 'string' && file.trim() !== '') names.add(file.trim());
  }
  return [...names];
}

function titleOf(explanation: string, explainPath: string): string {
  const heading = /^#{1,3}\s+(.+)$/m.exec(explanation);
  return heading ? heading[1]!.trim() : basename(explainPath, extname(explainPath));
}

function parseView(view: string | undefined): ExplainView | undefined {
  if (view === undefined) return undefined;
  if ((EXPLAIN_VIEWS as readonly string[]).includes(view)) return view as ExplainView;
  throw new Error(`--view는 ${EXPLAIN_VIEWS.join(', ')} 중 하나예요: ${view}`);
}

/** 검사와 렌더, 파일 쓰기까지. 실패하면 이유를 모아 던진다 */
export function buildExplainView(opts: ExplainViewOptions): ExplainViewResult {
  const view = parseView(opts.view);
  const root = realpathSync(resolve(opts.root ?? process.cwd()));
  const explainPath = resolve(opts.explain);
  const explanation = readFileSync(explainPath, 'utf8');
  if (explanation.trim() === '') throw new Error('설명본이 비어 있어요.');

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(resolve(opts.anchors), 'utf8'));
  } catch (e) {
    throw new Error(`짝 파일을 JSON으로 읽지 못했어요: ${(e as Error).message}`, { cause: e });
  }

  const files: Record<string, string> = {};
  const lineCounts: Record<string, number> = {};
  for (const name of fileNames(raw)) {
    // 절대 경로와 ..은 engine 검사가 막는다. 여기서는 읽지 않고 넘긴다
    if (name.startsWith('/') || name.split(/[\\/]/).includes('..')) continue;
    const text = readInside(root, name);
    if (text === undefined) continue;
    files[name] = text;
    lineCounts[name] = lineCount(text);
  }

  const checked = validatePassageAnchors(raw, { explanation, lineCounts });
  if (!checked.ok) {
    throw new Error(
      `짝 데이터에 문제가 있어요.\n${checked.errors.map((e) => `- ${e}`).join('\n')}`,
    );
  }

  const html = renderExplainView({
    title: opts.title ?? titleOf(explanation, explainPath),
    explanation,
    anchors: checked.anchors,
    files,
    view,
  });
  const out = resolve(
    opts.out ??
      join(dirname(explainPath), `${basename(explainPath, extname(explainPath))}.view.html`),
  );
  writeFileSync(out, html);
  return {
    out,
    anchors: checked.anchors.length,
    files: [...new Set(checked.anchors.map((a) => a.file))],
  };
}

export async function explainViewCommand(opts: ExplainViewOptions): Promise<void> {
  let r: ExplainViewResult;
  try {
    r = buildExplainView(opts);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
  if (opts.json) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`구절 ${r.anchors}개, 파일 ${r.files.length}개`);
    console.log(`저장: ${r.out}`);
  }
  if (opts.open) await openInBrowser(pathToFileURL(r.out).href);
}
