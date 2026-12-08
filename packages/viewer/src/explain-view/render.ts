import { digestThemeCss } from '#design-system/theme/theme-color.js';
import { UI_CSS } from '#design-system/ui/css.js';
import { toggleGroupHtml } from '#design-system/ui/html.js';
import { EXPLAIN_VIEW_JS, EXPLAIN_VIEW_JS_SHA256, type ExplainView } from './client.js';

/**
 * 구절 하나와 코드 줄 범위의 짝. engine의 PassageAnchor와 같은 모양이지만 viewer가 engine을 부르지 않게
 * 여기서 따로 적는다. 검사는 apps 층(CLI)이 engine으로 마친 뒤 넘긴다
 */
export interface ExplainViewAnchor {
  id: string;
  passage: string;
  file: string;
  lines: { start: number; end: number };
  note?: string;
}

export interface ExplainViewInput {
  title: string;
  /** 설명본 본문. 빈 줄로 문단을 나누고 #으로 시작하는 줄은 제목, - 로 시작하는 줄은 목록으로 그린다 */
  explanation: string;
  anchors: readonly ExplainViewAnchor[];
  /** 짝이 가리키는 파일의 내용. 키는 짝의 file과 같은 경로다 */
  files: Readonly<Record<string, string>>;
  /** 처음 보기. 기본은 나란히 */
  view?: ExplainView;
}

/** 이 줄 수 이하인 파일은 통째로 그리고 넘으면 짝 범위 앞뒤만 그린다 */
export const FULL_FILE_MAX_LINES = 400;
/** 긴 파일에서 짝 범위 앞뒤로 함께 그릴 줄 수 */
export const CONTEXT_LINES = 8;

const VIEW_LABELS: Record<ExplainView, string> = {
  code: '코드만',
  side: '나란히',
  plain: '쉬운 말 먼저',
};

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

const v = (role: string) => `var(--gestalt-color-${role})`;

const CSS = `
body{margin:0;background:${v('surface-0')};color:${v('text-primary')};font:var(--gestalt-font-size-14)/1.6 var(--gestalt-font-sans)}
.xv{max-width:1440px;margin:0 auto;padding:var(--gestalt-space-6)}
.xv-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--gestalt-space-3);margin-bottom:var(--gestalt-space-4)}
.xv-head h1{margin:0;font-size:var(--gestalt-font-size-20);letter-spacing:var(--gestalt-tracking-title);font-weight:var(--gestalt-weight-strong)}
.xv-body{display:grid;gap:var(--gestalt-space-6);align-items:start}
.xv[data-view="side"] .xv-body{grid-template-columns:minmax(0,1fr) minmax(0,1.25fr)}
.xv[data-view="code"] .xv-prose{display:none}
.xv[data-view="plain"] .xv-prose{font-size:var(--gestalt-font-size-16)}
.xv[data-view="side"] .xv-code{position:sticky;top:var(--gestalt-space-4);max-height:calc(100vh - var(--gestalt-space-8));overflow:auto}
.xv-prose{max-width:72ch}
.xv-prose h2,.xv-prose h3,.xv-prose h4{margin:var(--gestalt-space-6) 0 var(--gestalt-space-2);font-weight:var(--gestalt-weight-strong)}
.xv-prose p,.xv-prose ul{margin:0 0 var(--gestalt-space-3)}
.xv-prose pre{margin:0 0 var(--gestalt-space-3);padding:var(--gestalt-space-3);overflow:auto;background:${v('surface-1')};border:var(--gestalt-hairline) solid ${v('line-subtle')};border-radius:var(--gestalt-radius-control);font:var(--gestalt-font-size-13)/1.5 var(--gestalt-font-mono)}
.xv-psg{all:unset;cursor:pointer;border-radius:var(--gestalt-radius-badge);text-decoration:underline dotted ${v('line-strong')};text-underline-offset:3px}
.xv-psg:hover{background:var(--gestalt-tint-badge)}
.xv-psg[aria-pressed="true"]{background:${v('highlight')};text-decoration:none;box-shadow:inset 0 -2px 0 ${v('accent-fill')}}
.xv-psg:focus-visible,.xv-chip:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:2px}
.xv-loose{margin-top:var(--gestalt-space-6);padding-top:var(--gestalt-space-3);border-top:var(--gestalt-hairline) solid ${v('line-subtle')}}
.xv-loose h2{font-size:var(--gestalt-font-size-13);color:${v('text-secondary')};margin:0 0 var(--gestalt-space-2)}
.xv-loose ul{list-style:none;padding:0;display:grid;gap:var(--gestalt-space-2)}
.xv-now{margin:0 0 var(--gestalt-space-3);min-height:1.6em;color:${v('text-secondary')};font-size:var(--gestalt-font-size-13)}
.xv-now:empty::before{content:"구절을 누르면 짝이 되는 코드 줄이 강조돼요";color:${v('text-tertiary')}}
.xv-file{margin:0 0 var(--gestalt-space-4);background:${v('surface-1')};border:var(--gestalt-hairline) solid ${v('line-subtle')};border-radius:var(--gestalt-radius-card);overflow:hidden}
.xv-file h2{margin:0;padding:var(--gestalt-space-2) var(--gestalt-space-3);font:var(--gestalt-weight-medium) var(--gestalt-font-size-12)/1.4 var(--gestalt-font-mono);color:${v('text-secondary')};border-bottom:var(--gestalt-hairline) solid ${v('line-subtle')}}
.xv-lines{font:var(--gestalt-font-size-13)/1.55 var(--gestalt-font-mono);padding:var(--gestalt-space-2) 0}
.xv-line{display:grid;grid-template-columns:4.5ch minmax(0,1fr) auto;gap:var(--gestalt-space-3);padding:0 var(--gestalt-space-3)}
.xv-line[data-hl]{background:${v('highlight')};box-shadow:inset 2px 0 0 ${v('accent-fill')}}
.xv-ln{text-align:right;color:${v('text-tertiary')};user-select:none}
.xv-src{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}
.xv-chips{display:flex;flex-wrap:wrap;gap:var(--gestalt-space-1);justify-content:flex-end;max-width:28ch;font-family:var(--gestalt-font-sans)}
.xv-chip{all:unset;cursor:pointer;padding:0 var(--gestalt-space-2);border-radius:var(--gestalt-radius-pill);background:${v('surface-2')};border:var(--gestalt-hairline) solid ${v('line-subtle')};color:${v('text-secondary')};font-size:var(--gestalt-font-size-11);line-height:1.7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:28ch}
.xv-chip[aria-pressed="true"]{border-color:${v('accent-fill')};color:${v('text-primary')}}
.xv-gap{padding:var(--gestalt-space-1) var(--gestalt-space-3);color:${v('text-tertiary')};font-size:var(--gestalt-font-size-12)}
@media (max-width:860px){.xv[data-view="side"] .xv-body{grid-template-columns:minmax(0,1fr)}.xv[data-view="side"] .xv-code{position:static;max-height:none}}
`;

/** 화면에 싣는 CSS 전체. 테스트가 하드코딩 색이 없는지 읽는다 */
export const EXPLAIN_VIEW_CSS = `${digestThemeCss()}${UI_CSS}${CSS}`;

const CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  `script-src 'sha256-${EXPLAIN_VIEW_JS_SHA256}'`,
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

interface FileRef {
  key: string;
  path: string;
}

function anchorAttrs(a: ExplainViewAnchor, file: FileRef): string {
  return (
    ` data-anchor="${esc(a.id)}" data-file="${file.key}" data-start="${a.lines.start}"` +
    ` data-end="${a.lines.end}" data-passage="${esc(squash(a.passage))}" aria-pressed="false"`
  );
}

function passageButton(a: ExplainViewAnchor, file: FileRef, text: string): string {
  const where = `${file.path} ${a.lines.start}${a.lines.end === a.lines.start ? '' : `–${a.lines.end}`}줄`;
  return `<button type="button" class="xv-psg"${anchorAttrs(a, file)} title="${esc(where)}">${esc(text)}</button>`;
}

interface Match {
  at: number;
  len: number;
  anchor: ExplainViewAnchor;
}

/**
 * 한 덩어리 글에서 짝 구절을 찾아 버튼으로 감싼다. 같은 구절은 처음 나온 자리에만 감싸고
 * 앞 구절과 겹치는 구절은 건너뛴다(목록 밖 구절로 따로 보인다)
 */
function inline(
  text: string,
  anchors: readonly ExplainViewAnchor[],
  used: Set<string>,
  files: Map<string, FileRef>,
): string {
  const flat = squash(text);
  const found: Match[] = [];
  for (const a of anchors) {
    if (used.has(a.id)) continue;
    const needle = squash(a.passage);
    const at = flat.indexOf(needle);
    if (at >= 0) found.push({ at, len: needle.length, anchor: a });
  }
  found.sort((x, y) => x.at - y.at || y.len - x.len);
  let out = '';
  let pos = 0;
  for (const m of found) {
    if (m.at < pos) continue;
    out += esc(flat.slice(pos, m.at));
    out += passageButton(m.anchor, files.get(m.anchor.file)!, flat.slice(m.at, m.at + m.len));
    used.add(m.anchor.id);
    pos = m.at + m.len;
  }
  return out + esc(flat.slice(pos));
}

function proseHtml(
  explanation: string,
  title: string,
  anchors: readonly ExplainViewAnchor[],
  files: Map<string, FileRef>,
): string {
  const used = new Set<string>();
  const out: string[] = [];
  const lines = explanation.replace(/\r\n?/g, '\n').split('\n');
  // 첫 제목이 화면 제목과 같으면 머리에 이미 있으니 본문에서 뺀다
  const firstText = lines.findIndex((l) => l.trim() !== '');
  const lead = firstText >= 0 ? /^#{1,3}\s+(.*)$/.exec(lines[firstText]!) : null;
  if (lead && squash(lead[1]!) === squash(title)) lines.splice(firstText, 1);
  let para: string[] = [];
  let list: string[] = [];
  let fence: string[] | null = null;

  const flushPara = () => {
    if (para.length > 0) out.push(`<p>${inline(para.join(' '), anchors, used, files)}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list.length > 0) {
      out.push(
        `<ul>${list.map((it) => `<li>${inline(it, anchors, used, files)}</li>`).join('')}</ul>`,
      );
    }
    list = [];
  };

  for (const line of lines) {
    if (fence) {
      if (/^\s*```/.test(line)) {
        out.push(`<pre>${esc(fence.join('\n'))}</pre>`);
        fence = null;
      } else fence.push(line);
      continue;
    }
    if (/^\s*```/.test(line)) {
      flushPara();
      flushList();
      fence = [];
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flushPara();
      flushList();
      const level = heading[1]!.length + 1;
      out.push(`<h${level}>${inline(heading[2]!, anchors, used, files)}</h${level}>`);
      continue;
    }
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    if (item) {
      flushPara();
      list.push(item[1]!);
      continue;
    }
    if (line.trim() === '') {
      flushPara();
      flushList();
      continue;
    }
    if (list.length > 0) flushList();
    para.push(line.trim());
  }
  if (fence) out.push(`<pre>${esc(fence.join('\n'))}</pre>`);
  flushPara();
  flushList();

  // 설명본에서 못 찾은 구절도 누를 수 있게 따로 모은다. CLI가 검사를 마쳐 보통은 비어 있다
  const loose = anchors.filter((a) => !used.has(a.id));
  if (loose.length > 0) {
    out.push(
      `<section class="xv-loose"><h2>본문에서 못 찾은 구절</h2><ul>${loose
        .map((a) => `<li>${passageButton(a, files.get(a.file)!, squash(a.passage))}</li>`)
        .join('')}</ul></section>`,
    );
  }
  return out.join('');
}

/** 그릴 줄 범위. 짧은 파일은 통째로, 긴 파일은 짝 범위 앞뒤만 합쳐서 그린다 */
export function visibleRanges(
  lineCount: number,
  anchors: readonly ExplainViewAnchor[],
): Array<[number, number]> {
  if (lineCount <= FULL_FILE_MAX_LINES) return [[1, lineCount]];
  const spans = anchors
    .map((a): [number, number] => [
      Math.max(1, a.lines.start - CONTEXT_LINES),
      Math.min(lineCount, a.lines.end + CONTEXT_LINES),
    ])
    .sort((x, y) => x[0] - y[0]);
  const merged: Array<[number, number]> = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0] <= last[1] + 1) last[1] = Math.max(last[1], s[1]);
    else merged.push([s[0], s[1]]);
  }
  return merged;
}

function fileHtml(file: FileRef, content: string, anchors: readonly ExplainViewAnchor[]): string {
  const lines = content.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  const chipsAt = new Map<number, ExplainViewAnchor[]>();
  for (const a of anchors) {
    if (a.note === undefined) continue;
    const at = Math.min(a.lines.start, lines.length);
    chipsAt.set(at, [...(chipsAt.get(at) ?? []), a]);
  }
  const rows: string[] = [];
  let shown = 0;
  for (const [from, to] of visibleRanges(lines.length, anchors)) {
    if (from > shown + 1) rows.push(`<div class="xv-gap">${from - shown - 1}줄 생략</div>`);
    for (let n = from; n <= to; n++) {
      const chips = (chipsAt.get(n) ?? [])
        .map(
          (a) =>
            `<button type="button" class="xv-chip"${anchorAttrs(a, file)} title="${esc(a.note!)}">${esc(a.note!)}</button>`,
        )
        .join('');
      rows.push(
        `<div class="xv-line" data-file="${file.key}" data-line="${n}"><span class="xv-ln">${n}</span>` +
          `<code class="xv-src">${esc(lines[n - 1] ?? '')}</code><span class="xv-chips">${chips}</span></div>`,
      );
    }
    shown = to;
  }
  if (shown < lines.length) rows.push(`<div class="xv-gap">${lines.length - shown}줄 생략</div>`);
  return `<section class="xv-file" data-file="${file.key}"><h2>${esc(file.path)}</h2><div class="xv-lines">${rows.join('')}</div></section>`;
}

/** 산문과 코드 나란히 보기 HTML 한 장. 서버 없이 파일로 열린다 */
export function renderExplainView(input: ExplainViewInput): string {
  const view = input.view ?? 'side';
  const files = new Map<string, FileRef>();
  for (const a of input.anchors) {
    if (!files.has(a.file)) files.set(a.file, { key: `f${files.size}`, path: a.file });
  }
  const missing = [...files.keys()].filter((f) => input.files[f] === undefined);
  if (missing.length > 0)
    throw new Error(`짝이 가리키는 파일 내용이 없어요: ${missing.join(', ')}`);

  const toggles = toggleGroupHtml(
    '보기',
    (Object.keys(VIEW_LABELS) as ExplainView[]).map((k) => ({
      label: VIEW_LABELS[k],
      pressed: k === view,
      data: { 'view-set': k },
    })),
  );
  const code = [...files.values()]
    .map((f) =>
      fileHtml(
        f,
        input.files[f.path]!,
        input.anchors.filter((a) => a.file === f.path),
      ),
    )
    .join('');

  return (
    '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="referrer" content="no-referrer">` +
    `<title>${esc(input.title)}</title><style>${EXPLAIN_VIEW_CSS}</style></head><body>` +
    `<div class="xv" data-xv-root data-view="${view}">` +
    `<header class="xv-head"><h1>${esc(input.title)}</h1>${toggles}</header>` +
    `<div class="xv-body"><article class="xv-prose">${proseHtml(input.explanation, input.title, input.anchors, files)}</article>` +
    `<aside class="xv-code" aria-label="코드"><p class="xv-now" data-xv-now aria-live="polite"></p>${code}</aside></div>` +
    `</div><script>${EXPLAIN_VIEW_JS}</script></body></html>`
  );
}
