/**
 * 마크다운과 JSX, `{@body ...}`가 섞인 문서를 TypeScript 파서가 읽을 TSX로 옮긴다.
 * 여기서 하는 일은 경계 찾기와 덜 끝난 태그 닫기까지고 식의 뜻은 보지 않는다.
 * 옮긴 글자마다 원래 위치를 적어 두어서 나중에 나온 진단을 문서 줄로 되돌린다
 */
export interface ScanIssue {
  code: string;
  offset: number;
  message: string;
  severity: 'error' | 'warning';
}

/** 옮긴 글과 원래 문서의 위치 짝. 끼워 넣은 글자는 바로 앞 원문 위치를 가리킨다 */
export class MappedText {
  text = '';
  /** 요소가 차지한 자리. 문법 오류를 가장 안쪽 요소 하나에 가두는 데 쓴다 */
  elements: { from: number; to: number }[] = [];
  private readonly marks: { out: number; src: number; copied: boolean }[] = [];

  add(text: string, src: number, copied = false): void {
    if (!text) return;
    this.marks.push({ out: this.text.length, src, copied });
    this.text += text;
  }

  append(other: MappedText): void {
    const base = this.text.length;
    for (const m of other.marks) this.marks.push({ ...m, out: m.out + base });
    this.text += other.text;
  }

  toSource(out: number): number {
    let lo = 0;
    let hi = this.marks.length - 1;
    if (hi < 0) return 0;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.marks[mid]!.out <= out) lo = mid;
      else hi = mid - 1;
    }
    const m = this.marks[lo]!;
    return m.copied ? m.src + (out - m.out) : m.src;
  }

  /** 같은 길이의 다른 글로 덮는다. 위치 짝은 그대로 쓴다 */
  overwrite(from: number, to: number, text: string): void {
    this.text = this.text.slice(0, from) + text + this.text.slice(to);
  }
}

export type DocPart =
  | { kind: 'body'; code: MappedText; offset: number }
  | { kind: 'view'; code: MappedText; offset: number };

export interface ScanResult {
  parts: DocPart[];
  issues: ScanIssue[];
}

const TAG_OPEN = /^<([A-Za-z_$][\w$.]*)/;
const TAG_CLOSE = /^<\/\s*([A-Za-z_$][\w$.]*)?\s*>?/;

function skipQuoted(src: string, i: number): number {
  const q = src[i]!;
  let k = i + 1;
  while (k < src.length && src[k] !== q) {
    // 따옴표가 안 닫혔으면 줄 끝에서 끊어 뒤 문서까지 먹지 않는다
    if (src[k] === '\n' && q !== '`') return k;
    if (src[k] === '\\') k++;
    else if (q === '`' && src[k] === '$' && src[k + 1] === '{') {
      k = skipBraces(src, k + 1);
      continue;
    }
    k++;
  }
  return Math.min(k + 1, src.length);
}

/** `{`에서 시작해 짝이 맞는 `}` 다음 위치. 짝이 없으면 문서 끝 */
export function skipBraces(src: string, i: number): number {
  let depth = 0;
  let k = i;
  while (k < src.length) {
    const c = src[k]!;
    if (c === '"' || c === "'" || c === '`') {
      k = skipQuoted(src, k);
      continue;
    }
    if (c === '/' && src[k + 1] === '/' && src[k - 1] !== ':') {
      const nl = src.indexOf('\n', k);
      k = nl < 0 ? src.length : nl;
      continue;
    }
    if (c === '/' && src[k + 1] === '*') {
      const end = src.indexOf('*/', k + 2);
      k = end < 0 ? src.length : end + 2;
      continue;
    }
    if (c === '{') depth++;
    if (c === '}' && --depth === 0) return k + 1;
    k++;
  }
  return src.length;
}

const ESCAPED: Record<string, string> = { '<': '{"<"}', '>': '{">"}', '}': '{"}"}' };

class Scanner {
  readonly issues: ScanIssue[] = [];

  constructor(private readonly src: string) {}

  private issue(
    code: string,
    offset: number,
    message: string,
    severity: ScanIssue['severity'] = 'warning',
  ): void {
    this.issues.push({ code, offset, message, severity });
  }

  private braces(i: number, end: number): number {
    const close = skipBraces(this.src, i);
    if (close > end || this.src[close - 1] !== '}') {
      this.issue('unclosed_brace', i, '{로 연 식이 닫히지 않았다', 'error');
      return end;
    }
    return close;
  }

  /** 글과 식, 태그가 섞인 구간. stop이 참을 내면 그 자리에서 멈춘다 */
  inline(from: number, end: number, out: MappedText, parents: string[]): number {
    let i = from;
    let strong = false;
    while (i < end) {
      const c = this.src[i]!;
      const rest = this.src.slice(i, Math.min(end, i + 80));
      if (c === '{') {
        const close = this.braces(i, end);
        out.add(this.src.slice(i, close), i, true);
        if (this.src[close - 1] !== '}') out.add('}', close);
        i = close;
      } else if (c === '<' && rest.startsWith('</')) {
        const name = TAG_CLOSE.exec(rest)?.[1];
        if (name && parents.includes(name)) break;
        this.issue('stray_close', i, `여는 태그 없이 </${name ?? ''}>가 나왔다`);
        i += TAG_CLOSE.exec(rest)![0].length;
      } else if (c === '<' && TAG_OPEN.test(rest)) {
        i = this.element(i, end, out, parents);
      } else if (rest.startsWith('**')) {
        const close = this.src.indexOf('**', i + 2);
        const gap = this.src.indexOf('\n\n', i);
        const closable = close > 0 && close < end && (gap < 0 || close < gap);
        if (strong || closable) {
          out.add(strong ? '</$Strong>' : '<$Strong>', i);
          strong = !strong;
        }
        i += 2;
      } else if (c === '`') {
        const close = this.src.indexOf('`', i + 1);
        if (close > i && close < end && !this.src.slice(i, close).includes('\n')) {
          out.add(`<$Code>{${JSON.stringify(this.src.slice(i + 1, close))}}</$Code>`, i);
          i = close + 1;
        } else {
          out.add(c, i, true);
          i++;
        }
      } else if (ESCAPED[c]) {
        out.add(ESCAPED[c], i);
        i++;
      } else {
        out.add(c, i, true);
        i++;
      }
    }
    if (strong) out.add('</$Strong>', i);
    return i;
  }

  /** `<Name ...>`부터 닫는 태그까지. 못 닫은 태그는 부모가 닫히는 자리나 문서 끝에서 닫는다 */
  element(from: number, end: number, out: MappedText, parents: string[]): number {
    const start = out.text.length;
    const next = this.elementBody(from, end, out, parents);
    out.elements.push({ from: start, to: out.text.length });
    return next;
  }

  private elementBody(from: number, end: number, out: MappedText, parents: string[]): number {
    const name = TAG_OPEN.exec(this.src.slice(from, from + 80))![1]!;
    const tag = this.openTag(from, end, name, out);
    if (tag.selfClosed) return tag.end;
    const stop = this.inline(tag.end, end, out, [...parents, name]);
    const m = TAG_CLOSE.exec(this.src.slice(stop, Math.min(end, stop + 80)));
    if (m && m[1] === name) {
      if (!m[0].endsWith('>')) {
        this.issue('unclosed_tag', stop, `</${name} 뒤에 >가 없어 닫아 두었다`);
      }
      out.add(`</${name}>`, stop);
      return stop + m[0].length;
    }
    this.issue('unclosed_tag', from, `<${name}>이 닫히지 않아 닫아 두었다`);
    out.add(`</${name}>`, stop);
    return stop;
  }

  private openTag(
    from: number,
    end: number,
    name: string,
    out: MappedText,
  ): { end: number; selfClosed: boolean } {
    let i = from + 1 + name.length;
    out.add(this.src.slice(from, i), from, true);
    while (i < end) {
      const c = this.src[i]!;
      if (c === '/' && this.src[i + 1] === '>') {
        out.add('/>', i, true);
        return { end: i + 2, selfClosed: true };
      }
      if (c === '>') {
        out.add('>', i, true);
        return { end: i + 1, selfClosed: false };
      }
      if (c === '<') break;
      let next = i + 1;
      if (c === '{') next = this.braces(i, end);
      else if (c === '"' || c === "'") next = this.quoted(i, end);
      const piece = this.src.slice(i, next);
      out.add(piece, i, true);
      if (c === '{' && !piece.endsWith('}')) out.add('}', next);
      if ((c === '"' || c === "'") && (piece.length < 2 || !piece.endsWith(c))) out.add(c, next);
      i = next;
    }
    this.issue('unclosed_tag', from, `<${name}의 >가 없어 닫아 두었다`);
    out.add('/>', i);
    return { end: i, selfClosed: true };
  }

  private quoted(i: number, end: number): number {
    const close = this.src.indexOf(this.src[i]!, i + 1);
    if (close >= 0 && close < end) return close + 1;
    this.issue('unclosed_string', i, '따옴표가 닫히지 않았다', 'error');
    const nl = this.src.indexOf('\n', i);
    return nl < 0 || nl > end ? end : nl;
  }
}

const BODY = '{@body';
const HEADING = /^(#{1,6})[ \t]+/;
const BULLET = /^[ \t]*([-*]|\d+[.)])[ \t]+/;

/** 문서를 `{@body}` 선언과 그릴 조각으로 나눈다 */
export function scanDocument(src: string): ScanResult {
  const s = new Scanner(src);
  const parts: DocPart[] = [];
  const view = (offset: number, build: (out: MappedText) => void) => {
    const code = new MappedText();
    build(code);
    parts.push({ kind: 'view', code, offset });
  };
  const lineEnd = (i: number) => {
    const nl = src.indexOf('\n', i);
    return nl < 0 ? src.length : nl;
  };
  const blockStart = (i: number) => {
    const line = src.slice(i, lineEnd(i));
    const t = line.trimStart();
    return !t || t.startsWith(BODY) || HEADING.test(t) || BULLET.test(line) || TAG_OPEN.test(t);
  };

  let i = 0;
  while (i < src.length) {
    if (/\s/.test(src[i]!)) {
      i++;
      continue;
    }
    if (src.startsWith(BODY, i)) {
      const close = skipBraces(src, i);
      const closed = src[close - 1] === '}' && close <= src.length;
      const from = i + BODY.length;
      const to = closed ? close - 1 : close;
      if (!closed) {
        s.issues.push({
          code: 'unclosed_brace',
          offset: i,
          message: '{@body 가 닫히지 않았다',
          severity: 'error',
        });
      }
      const code = new MappedText();
      code.add(src.slice(from, to), from, true);
      parts.push({ kind: 'body', code, offset: i });
      i = close;
      continue;
    }
    const heading = HEADING.exec(src.slice(i, i + 12));
    if (heading) {
      const end = lineEnd(i);
      const at = i;
      view(at, (out) => {
        out.add(`<$Heading level={${heading[1]!.length}}>`, at);
        s.inline(at + heading[0].length, end, out, []);
        out.add('</$Heading>', end);
      });
      i = end;
      continue;
    }
    if (TAG_OPEN.test(src.slice(i, i + 80))) {
      const at = i;
      view(at, (out) => {
        i = s.element(at, src.length, out, []);
      });
      continue;
    }
    if (src.startsWith('</', i)) {
      const m = TAG_CLOSE.exec(src.slice(i, i + 80))!;
      s.issues.push({
        code: 'stray_close',
        offset: i,
        message: `여는 태그 없이 ${m[0]}가 나왔다`,
        severity: 'warning',
      });
      i += m[0].length;
      continue;
    }
    if (BULLET.test(src.slice(i, lineEnd(i)))) {
      const at = i;
      const ordered = /^\d/.test(src.slice(i));
      view(at, (out) => {
        out.add(ordered ? '<$Ol>' : '<$Ul>', at);
        while (i < src.length) {
          const m = BULLET.exec(src.slice(i, lineEnd(i)));
          if (!m) break;
          let end = lineEnd(i);
          while (end < src.length && !blockStart(end + 1)) end = lineEnd(end + 1);
          out.add('<$Li>', i);
          s.inline(i + m[0].length, end, out, []);
          out.add('</$Li>', end);
          i = Math.min(end + 1, src.length);
        }
        out.add(ordered ? '</$Ol>' : '</$Ul>', i);
      });
      continue;
    }
    const at = i;
    let end = src[i] === '{' ? Math.max(skipBraces(src, i), lineEnd(i)) : lineEnd(i);
    while (end < src.length && !blockStart(end + 1)) end = lineEnd(end + 1);
    view(at, (out) => {
      out.add('<$P>', at);
      s.inline(at, end, out, []);
      out.add('</$P>', end);
    });
    i = end;
  }
  return { parts, issues: s.issues };
}
