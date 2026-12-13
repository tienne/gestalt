import {
  THEME_BOOT_JS,
  THEME_BOOT_JS_SHA256,
  digestThemeCss,
} from '#design-system/theme/theme-color.js';
import { UI_CSS } from '#design-system/ui/css.js';
import { toggleGroupHtml } from '#design-system/ui/html.js';
import { escapeHtml } from '../architecture/html-renderer.js';
import { EXPLAIN_VIEW_JS, EXPLAIN_VIEW_JS_SHA256, type ExplainView } from './client.js';

/**
 * 구절 하나와 코드 줄 범위의 짝. engine의 PassageAnchor와 같은 모양이지만 viewer가 engine을 부르지 않게
 * 여기서 따로 적는다. 모양과 줄 범위는 apps 층(CLI)이 engine으로 검사하고 구절 위치는 placePassages로 본다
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
  /**
   * 설명본 본문. 빈 줄로 문단을 나누고 #으로 시작하는 줄은 제목, - 로 시작하는 줄은 목록으로 그린다.
   * 문단 안의 `코드`와 **굵게**는 살리고 [글](주소)는 글만 남긴다. 굵게와 링크 글 안의 `코드`도 살린다.
   * 코드 안은 글자 그대로 둔다. 첫 줄이 제목과 같은 제목 줄이면 화면 제목으로 쓰고 본문에서 뺀다
   */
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

// 사용자 레포의 코드 원문을 그대로 싣는 화면이라 bidi 제어 문자를 보이는 표식으로 바꾸는 이스케이프를 쓴다
const esc = escapeHtml;

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

const v = (role: string) => `var(--gestalt-color-${role})`;

// 아래 바 문장은 본문 글자 크기(--gestalt-type-body-size)로 네 줄까지 보이고 넘치면 굴린다. 스크롤 여백은 바가 가장 클 때의 높이에 맞춘다
// forced-colors 안의 Highlight, CanvasText는 토큰이 아니라 고대비 모드가 정하는 시스템 색 이름이라 그대로 쓴다
const CSS = `
html{--xv-now-text-max:calc(var(--gestalt-type-body-size)*1.6*4);--xv-now-max:calc(var(--xv-now-text-max) + var(--gestalt-space-2)*2 + var(--gestalt-hairline)*2);scroll-padding-bottom:calc(var(--xv-now-max) + var(--gestalt-space-2))}
body{margin:0;background:${v('surface-0')};color:${v('text-primary')};font:var(--gestalt-type-body-size)/1.6 var(--gestalt-font-sans)}
.xv{max-width:1440px;margin:0 auto;padding:var(--gestalt-space-6)}
.xv-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--gestalt-space-3);margin-bottom:var(--gestalt-space-4)}
.xv-head h1{margin:0;font-size:var(--gestalt-type-title-size);letter-spacing:var(--gestalt-type-title-tracking);font-weight:var(--gestalt-weight-bold)}
.xv-body{display:grid;gap:var(--gestalt-space-6);align-items:start}
.xv[data-view="side"] .xv-body{grid-template-columns:minmax(0,1fr) minmax(0,1.25fr)}
.xv[data-view="code"] .xv-prose{display:none}
.xv[data-view="plain"] .xv-prose{font-size:var(--gestalt-type-body-size)}
.xv[data-view="side"] .xv-code{position:sticky;top:var(--gestalt-space-4);max-height:calc(100vh - var(--gestalt-space-8));overflow:auto}
.xv-prose{max-width:72ch}
.xv-prose h2,.xv-prose h3,.xv-prose h4{margin:var(--gestalt-space-6) 0 var(--gestalt-space-2);font-weight:var(--gestalt-weight-bold)}
.xv-prose p,.xv-prose ul{margin:0 0 var(--gestalt-space-3)}
.xv-prose pre{margin:0 0 var(--gestalt-space-3);padding:var(--gestalt-space-3);overflow:auto;background:${v('surface-1')};border:var(--gestalt-hairline) solid ${v('line-subtle')};border-radius:var(--gestalt-radius-input);font:var(--gestalt-type-body-size)/1.5 var(--gestalt-font-mono)}
.xv-psg,.xv-line{scroll-margin-bottom:calc(var(--xv-now-max) + var(--gestalt-space-2))}
.xv-psg{all:unset;cursor:pointer;border-radius:var(--gestalt-radius-tab);text-decoration:underline dotted ${v('line-strong')};text-underline-offset:3px}
.xv-psg:hover{background:var(--gestalt-tint-badge)}
.xv-psg[aria-current="true"]{background:${v('highlight')};text-decoration:none;box-shadow:inset 0 -2px 0 ${v('accent-fill')}}
.xv-prose code{padding:0 var(--gestalt-space-1);background:${v('surface-1')};border:var(--gestalt-hairline) solid ${v('line-subtle')};border-radius:var(--gestalt-radius-tab);font:0.92em var(--gestalt-font-mono)}
.xv-psg:focus-visible,.xv-chip:focus-visible{outline:var(--gestalt-focus-ring);outline-offset:2px}
.xv-loose{margin-top:var(--gestalt-space-6);padding-top:var(--gestalt-space-3);border-top:var(--gestalt-hairline) solid ${v('line-subtle')}}
.xv-loose h2{font-size:var(--gestalt-type-body-size);color:${v('text-secondary')};margin:0 0 var(--gestalt-space-2)}
.xv-loose ul{list-style:none;padding:0;display:grid;gap:var(--gestalt-space-2)}
.xv-now{position:sticky;bottom:0;z-index:1;display:flex;align-items:center;gap:var(--gestalt-space-3);margin-top:var(--gestalt-space-4);padding:var(--gestalt-space-2) var(--gestalt-space-3);background:${v('surface-1')};border:var(--gestalt-hairline) solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);font-size:var(--gestalt-type-body-size)}
.xv-now-text{flex:1;min-width:0;margin:0;min-height:1.6em;max-height:var(--xv-now-text-max);overflow-y:auto;color:${v('text-secondary')}}
.xv-now-text:empty::before{content:"구절을 누르면 짝이 되는 코드 줄이 강조돼요";color:${v('text-tertiary')}}
.xv-now-psg{color:${v('text-primary')}}
.xv-now-where{margin-left:var(--gestalt-space-1);font-family:var(--gestalt-font-mono)}
.xv-now-note{display:block}
.xv-goto[hidden]{display:none}
.xv-file{margin:0 0 var(--gestalt-space-4);background:${v('surface-1')};border:var(--gestalt-hairline) solid ${v('line-subtle')};border-radius:var(--gestalt-radius-panel);overflow:hidden}
.xv-file h2{margin:0;padding:var(--gestalt-space-2) var(--gestalt-space-3);font:var(--gestalt-weight-semibold) var(--gestalt-type-caption-size)/1.4 var(--gestalt-font-mono);color:${v('text-secondary')};border-bottom:var(--gestalt-hairline) solid ${v('line-subtle')}}
.xv-lines{font:var(--gestalt-type-body-size)/1.55 var(--gestalt-font-mono);padding:var(--gestalt-space-2) 0}
.xv-line{display:grid;grid-template-columns:4.5ch minmax(0,1fr) auto;gap:var(--gestalt-space-3);padding:0 var(--gestalt-space-3)}
.xv-line[data-hl]{background:${v('highlight')};box-shadow:inset 2px 0 0 ${v('accent-fill')}}
.xv-ln{text-align:right;color:${v('text-tertiary')};user-select:none}
.xv-src{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}
.xv-chips{display:flex;flex-wrap:wrap;gap:var(--gestalt-space-1);justify-content:flex-end;max-width:28ch;font-family:var(--gestalt-font-sans)}
.xv-chip{all:unset;cursor:pointer;padding:0 var(--gestalt-space-2);border-radius:var(--gestalt-radius-pill);background:${v('surface-2')};border:var(--gestalt-hairline) solid ${v('line-subtle')};color:${v('text-secondary')};font-size:var(--gestalt-type-caption-size);line-height:1.7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:28ch}
.xv-chip[aria-current="true"]{border-color:${v('line-strong')};background:${v('highlight')};color:${v('text-primary')}}
.xv-gap{padding:var(--gestalt-space-1) var(--gestalt-space-3);color:${v('text-tertiary')};font-size:var(--gestalt-type-caption-size)}
@media (max-width:860px){.xv[data-view="side"] .xv-body{grid-template-columns:minmax(0,1fr)}.xv[data-view="side"] .xv-code{position:static;max-height:none}}
@media (forced-colors:active){.xv-psg[aria-current="true"],.xv-chip[aria-current="true"]{outline:2px solid Highlight}.xv-chip{border-color:CanvasText}.xv-line[data-hl]{border-left:3px solid Highlight}}
`;

/** 화면에 싣는 CSS 전체. 테스트가 하드코딩 색이 없는지 읽는다 */
export const EXPLAIN_VIEW_CSS = `${digestThemeCss()}${UI_CSS}${CSS}`;

const CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  `script-src 'sha256-${EXPLAIN_VIEW_JS_SHA256}' 'sha256-${THEME_BOOT_JS_SHA256}'`,
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

interface FileRef {
  key: string;
  path: string;
}

const whereText = (a: ExplainViewAnchor, file: FileRef) =>
  `${file.path} ${a.lines.start}${a.lines.end === a.lines.start ? '' : `–${a.lines.end}`}줄`;

function anchorAttrs(a: ExplainViewAnchor, file: FileRef): string {
  return (
    ` data-anchor="${esc(a.id)}" data-file="${file.key}" data-start="${a.lines.start}"` +
    ` data-end="${a.lines.end}" data-passage="${esc(plainText(a.passage))}" data-where="${esc(whereText(a, file))}"` +
    (a.note === undefined ? '' : ` data-note="${esc(a.note)}"`)
  );
}

function passageButton(a: ExplainViewAnchor, file: FileRef, innerHtml: string): string {
  return `<button type="button" class="xv-psg"${anchorAttrs(a, file)} title="${esc(whereText(a, file))}">${innerHtml}</button>`;
}

type Mark = '' | 'code' | 'strong' | 'strong-code';

/** 마크업을 걷어낸 글자와 글자마다의 모양. 공백은 하나로 줄이고 앞뒤는 자른다 */
interface Inline {
  text: string;
  marks: Mark[];
}

const INLINE_TOKEN = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\([^)\s]*\)/g;

function parseInline(raw: string): Inline {
  const chars: string[] = [];
  const marks: Mark[] = [];
  // marks와 text는 UTF-16 코드 단위로 맞춘다. 찾기(indexOf)와 자르기(slice)가 코드 단위로 세기 때문이다
  const push = (s: string, m: Mark) => {
    for (let k = 0; k < s.length; k++) {
      const ch = s[k]!;
      if (/\s/.test(ch)) {
        if (chars.length === 0 || chars[chars.length - 1] === ' ') continue;
        chars.push(' ');
        marks.push(m);
      } else {
        chars.push(ch);
        marks.push(m);
      }
    }
  };
  // 굵게와 링크 글 안은 한 번 더 읽는다. 굵게 안에 굵게는 INLINE_TOKEN이 잡지 않으니 깊이는 두 겹까지다
  const walk = (s: string, strong: boolean) => {
    const plain: Mark = strong ? 'strong' : '';
    let pos = 0;
    for (const m of s.matchAll(INLINE_TOKEN)) {
      push(s.slice(pos, m.index), plain);
      if (m[1] !== undefined) push(m[1], strong ? 'strong-code' : 'code');
      else if (m[2] !== undefined) walk(m[2], true);
      else walk(m[3]!, strong);
      pos = m.index + m[0].length;
    }
    push(s.slice(pos), plain);
  };
  walk(raw, false);
  if (chars[chars.length - 1] === ' ') {
    chars.pop();
    marks.pop();
  }
  return { text: chars.join(''), marks };
}

/** 구절과 설명본을 맞출 때 쓰는 평문. 검사(placePassages)와 그리기가 같은 규칙을 쓴다 */
const plainText = (raw: string) => parseInline(raw).text;

/** [from, to) 구간을 모양이 같은 글자끼리 묶어 그린다 */
function marked(src: Inline, from: number, to: number): string {
  let out = '';
  let i = from;
  while (i < to) {
    const m = src.marks[i]!;
    let j = i + 1;
    while (j < to && src.marks[j] === m) j++;
    const body = esc(src.text.slice(i, j));
    out +=
      m === ''
        ? body
        : m === 'strong-code'
          ? `<strong><code>${body}</code></strong>`
          : `<${m}>${body}</${m}>`;
    i = j;
  }
  return out;
}

interface PassageLike {
  id: string;
  passage: string;
}

interface Match<T extends PassageLike> {
  at: number;
  len: number;
  anchor: T;
}

/**
 * 한 덩어리 글에서 놓을 짝 구절을 고른다. 같은 구절은 처음 나온 자리에만 놓고
 * 앞 구절과 겹치는 구절은 건너뛴다. 그리기와 placePassages가 이 함수 하나를 쓴다
 */
function placeIn<T extends PassageLike>(
  src: Inline,
  anchors: readonly T[],
  used: Set<string>,
): Match<T>[] {
  const found: Match<T>[] = [];
  for (const a of anchors) {
    if (used.has(a.id)) continue;
    const needle = plainText(a.passage);
    const at = needle === '' ? -1 : src.text.indexOf(needle);
    if (at >= 0) found.push({ at, len: needle.length, anchor: a });
  }
  found.sort((x, y) => x.at - y.at || y.len - x.len);
  const placed: Match<T>[] = [];
  let pos = 0;
  for (const m of found) {
    // 같은 id가 한 블록에 둘이면 둘 다 버튼이 돼 클릭이 어느 쪽인지 갈리므로 본문에서 앞선 하나만 놓는다
    if (m.at < pos || used.has(m.anchor.id)) continue;
    placed.push(m);
    used.add(m.anchor.id);
    pos = m.at + m.len;
  }
  return placed;
}

/** 한 덩어리 글을 그리고 놓은 구절을 버튼으로 감싼다 */
function inline(
  raw: string,
  anchors: readonly ExplainViewAnchor[],
  used: Set<string>,
  files: Map<string, FileRef>,
): string {
  const src = parseInline(raw);
  let out = '';
  let pos = 0;
  for (const m of placeIn(src, anchors, used)) {
    out += marked(src, pos, m.at);
    out += passageButton(m.anchor, files.get(m.anchor.file)!, marked(src, m.at, m.at + m.len));
    pos = m.at + m.len;
  }
  return out + marked(src, pos, src.text.length);
}

type Block =
  | { kind: 'h'; level: number; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'pre'; text: string };

const toLines = (explanation: string) => explanation.replace(/\r\n?/g, '\n').split('\n');

function leadLine(lines: readonly string[]): { index: number; text: string } | undefined {
  const index = lines.findIndex((l) => l.trim() !== '');
  const m = index >= 0 ? /^#{1,3}\s+(.*)$/.exec(lines[index]!) : null;
  return m ? { index, text: m[1]!.trim() } : undefined;
}

/**
 * 설명본의 비어 있지 않은 첫 줄이 #~### 제목이면 그 글을 돌려준다.
 * CLI가 페이지 제목을 고를 때와 splitBlocks가 본문에서 뺄 때 같은 줄을 보도록 이 함수를 쓴다
 */
export function leadingHeading(explanation: string): string | undefined {
  return leadLine(toLines(explanation))?.text || undefined;
}

/** 설명본을 제목, 문단, 목록, 코드 블록으로 나눈다. 그리기와 placePassages가 이 함수 하나를 쓴다 */
function splitBlocks(explanation: string, title: string): Block[] {
  const out: Block[] = [];
  const lines = toLines(explanation);
  // 첫 제목이 화면 제목과 같으면 머리에 이미 있으니 본문에서 뺀다
  const lead = leadLine(lines);
  if (lead && squash(lead.text) === squash(title)) lines.splice(lead.index, 1);
  let para: string[] = [];
  let list: string[] = [];
  let fence: string[] | null = null;

  const flushPara = () => {
    if (para.length > 0) out.push({ kind: 'p', text: para.join(' ') });
    para = [];
  };
  const flushList = () => {
    if (list.length > 0) out.push({ kind: 'ul', items: list });
    list = [];
  };

  for (const line of lines) {
    if (fence) {
      if (/^\s*```/.test(line)) {
        out.push({ kind: 'pre', text: fence.join('\n') });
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
      out.push({ kind: 'h', level: heading[1]!.length + 1, text: heading[2]! });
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
  if (fence) out.push({ kind: 'pre', text: fence.join('\n') });
  flushPara();
  flushList();
  return out;
}

/** 구절을 찾는 글 덩어리. 그리는 순서(제목, 문단, 목록 항목)와 같고 코드 블록은 뺀다 */
const proseTexts = (blocks: readonly Block[]): string[] =>
  blocks.flatMap((b) => (b.kind === 'pre' ? [] : b.kind === 'ul' ? b.items : [b.text]));

/** 그릴 때 본문에 못 놓는 구절의 id. CLI가 HTML을 쓰기 전에 불러 막는다 */
export interface PassagePlacement {
  /** 어느 문단, 목록 항목, 제목 안에서도 찾지 못한 구절. 두 문단에 걸친 구절과 코드 블록 안 구절도 여기 든다 */
  missing: string[];
  /** 찾았지만 찾은 자리마다 앞 구절과 겹쳐 못 놓은 구절 */
  overlapped: string[];
}

/** 그리기(proseHtml)와 같은 순서와 규칙으로 구절을 놓아 보고 못 놓은 구절을 이유별로 돌려준다 */
export function placePassages(
  explanation: string,
  title: string,
  anchors: readonly PassageLike[],
): PassagePlacement {
  const used = new Set<string>();
  const seen = new Set<string>();
  for (const raw of proseTexts(splitBlocks(explanation, title))) {
    const src = parseInline(raw);
    for (const a of anchors) {
      const needle = plainText(a.passage);
      if (needle !== '' && src.text.includes(needle)) seen.add(a.id);
    }
    placeIn(src, anchors, used);
  }
  const left = anchors.filter((a) => !used.has(a.id));
  return {
    missing: left.filter((a) => !seen.has(a.id)).map((a) => a.id),
    overlapped: left.filter((a) => seen.has(a.id)).map((a) => a.id),
  };
}

function proseHtml(
  explanation: string,
  title: string,
  anchors: readonly ExplainViewAnchor[],
  files: Map<string, FileRef>,
): string {
  const used = new Set<string>();
  const out = splitBlocks(explanation, title).map((b) => {
    if (b.kind === 'pre') return `<pre>${esc(b.text)}</pre>`;
    if (b.kind === 'h') return `<h${b.level}>${inline(b.text, anchors, used, files)}</h${b.level}>`;
    if (b.kind === 'p') return `<p>${inline(b.text, anchors, used, files)}</p>`;
    return `<ul>${b.items.map((it) => `<li>${inline(it, anchors, used, files)}</li>`).join('')}</ul>`;
  });

  // CLI는 placePassages로 못 놓는 구절을 미리 막으므로 CLI를 거치면 비어 있다. renderExplainView를 바로 부를 때만 남는다
  const loose = anchors.filter((a) => !used.has(a.id));
  if (loose.length > 0) {
    out.push(
      `<section class="xv-loose"><h2>본문에서 못 찾은 구절</h2><ul>${loose
        .map((a) => {
          const src = parseInline(a.passage);
          return `<li>${passageButton(a, files.get(a.file)!, marked(src, 0, src.text.length))}</li>`;
        })
        .join('')}</ul></section>`,
    );
  }
  return out.join('');
}

/** 코드 파일을 줄로 나눈다. 끝 줄바꿈 하나는 줄로 치지 않는다. CLI의 줄 수 검사도 이 함수를 쓴다 */
export function splitLines(content: string): string[] {
  return content.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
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
  const lines = splitLines(content);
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

/** 이 뷰어가 쓴 HTML의 첫머리. CLI가 --out 자리의 기존 파일을 덮어써도 되는지 이 글자로 가린다 */
export const EXPLAIN_VIEW_HEAD =
  '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="generator" content="gestalt-explain-view">';

/** 산문과 코드 나란히 보기 HTML 한 장. 서버 없이 파일로 열린다 */
export function renderExplainView(input: ExplainViewInput): string {
  const view = input.view ?? 'side';
  const files = new Map<string, FileRef>();
  for (const a of input.anchors) {
    if (!files.has(a.file)) files.set(a.file, { key: `f${files.size}`, path: a.file });
  }
  const missing = [...files.keys()].filter((f) => !Object.hasOwn(input.files, f));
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
    EXPLAIN_VIEW_HEAD +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="referrer" content="no-referrer">` +
    `<title>${esc(input.title)}</title><script>${THEME_BOOT_JS}</script><style>${EXPLAIN_VIEW_CSS}</style></head><body>` +
    `<div class="xv" data-xv-root data-view="${view}">` +
    `<header class="xv-head"><h1>${esc(input.title)}</h1>${toggles}</header>` +
    `<div class="xv-body"><article class="xv-prose">${proseHtml(input.explanation, input.title, input.anchors, files)}</article>` +
    `<aside class="xv-code" aria-label="코드" data-xv-code>${code}</aside></div>` +
    `<div class="xv-now" data-xv-now><p class="xv-now-text" data-xv-now-text aria-live="polite"></p>` +
    `<button type="button" data-scope="button" data-part="root" class="xv-goto" data-xv-goto hidden>코드 보기</button></div>` +
    `</div><script>${EXPLAIN_VIEW_JS}</script></body></html>`
  );
}
