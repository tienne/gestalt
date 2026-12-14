/**
 * 묶음 추출기가 같이 쓰는 작은 파서. 레포 규칙상 언어별 파서 패키지를 늘리지 않고
 * 구조를 뽑는 데 필요한 만큼만 읽는다. 값을 계산하지 않고 적힌 글자를 그대로 읽는다
 */

const CLOSERS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

/**
 * 여는 괄호 위치에서 짝이 맞는 닫는 괄호 위치를 찾는다. 따옴표 문자열 안의 괄호는 건너뛴다.
 * 못 찾으면 -1
 */
export function matchBracket(text: string, open: number): number {
  const stack: string[] = [];
  let quote: string | undefined;
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    const closer = CLOSERS[ch];
    if (closer) stack.push(closer);
    else if (ch === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

/** 여는 괄호부터 짝까지의 안쪽 글자. 짝이 없으면 끝까지 */
export function bracketBody(text: string, open: number): string {
  const close = matchBracket(text, open);
  return text.slice(open + 1, close === -1 ? text.length : close);
}

export interface TopLevelOptions {
  /** `<`와 `>`도 괄호로 센다. `=>`와 `->`의 `>`는 안 센다. 제네릭 인자를 가를 때 쓴다 */
  angle?: boolean;
}

/** 괄호 깊이 0에서 구분자로 나눈다. 빈 조각은 뺀다 */
export function splitTopLevel(text: string, sep = ',', options: TopLevelOptions = {}): string[] {
  const { angle = false } = options;
  const out: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (angle && ch === '>' && (text[i - 1] === '=' || text[i - 1] === '-')) continue;
    else if (ch in CLOSERS || (angle && ch === '<')) depth++;
    else if (ch === ')' || ch === ']' || ch === '}' || (angle && ch === '>')) depth--;
    else if (depth === 0 && text.startsWith(sep, i)) {
      out.push(text.slice(start, i));
      start = i + sep.length;
    }
  }
  out.push(text.slice(start));
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}

export interface BracketDepthOptions {
  /** 이 글자로 연 따옴표 안은 안 센다. 빈 문자열이면 따옴표를 안 본다 */
  quotes?: string;
  /**
   * 세는 여는 괄호. 짝 닫는 괄호는 따라 정해진다. `<`가 들어 있으면 `=>`와 `->`의 `>`는
   * splitTopLevel의 angle 옵션처럼 안 센다
   */
  open?: string;
}

const PAIR: Record<string, string> = { ...CLOSERS, '<': '>' };

/** 따옴표 밖에서 연 괄호 수에서 닫은 괄호 수를 뺀 값. 줄 단위로 깊이를 이어 셀 때 쓴다 */
export function bracketDepth(text: string, options: BracketDepthOptions = {}): number {
  const { quotes = '"\'`', open = '([{' } = options;
  const close = [...open].map((ch) => PAIR[ch] ?? '').join('');
  const angle = open.includes('<');
  let depth = 0;
  let quote: string | undefined;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = undefined;
    } else if (quotes.includes(ch)) quote = ch;
    else if (angle && ch === '>' && (text[i - 1] === '=' || text[i - 1] === '-')) continue;
    else if (open.includes(ch)) depth++;
    else if (close.includes(ch)) depth--;
  }
  return depth;
}

/** `//`와 `/* *\/` 주석을 지운다. 문자열 안은 그대로 둔다. 줄 수는 유지한다 */
export function stripCComments(text: string): string {
  let out = '';
  let quote: string | undefined;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      out += ch;
      if (ch === '\\') out += text[++i] ?? '';
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      out += ch;
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, '');
      i = stop - 1;
    } else {
      out += ch;
    }
  }
  return out;
}

/** `#` 줄 주석을 지운다(루비, 파이썬, 엘릭서). 문자열 안의 `#`은 남긴다 */
export function stripHashComments(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      let quote: string | undefined;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i]!;
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = undefined;
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '#' && line[i + 1] !== '{') return line.slice(0, i);
      }
      return line;
    })
    .join('\n');
}

/** 따옴표 문자열 리터럴 내용 목록 */
export function stringLiterals(text: string): string[] {
  return [...text.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)].map(
    (m) => m[1] ?? m[2] ?? '',
  );
}

/** `key: "value"` 또는 `key = "value"` 꼴에서 문자열 값. 없으면 undefined */
export function namedString(text: string, key: string): string | undefined {
  const re = new RegExp(`\\b${key}\\s*[:=]\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|'((?:[^'\\\\]|\\\\.)*)')`);
  const m = re.exec(text);
  return m ? (m[1] ?? m[2]) : undefined;
}

/** `key: [ ... ]` 꼴 배열 안쪽 글자. 없으면 undefined */
export function namedArray(text: string, key: string): string | undefined {
  const re = new RegExp(`\\b${key}\\s*[:=]\\s*\\[`);
  const m = re.exec(text);
  if (!m) return undefined;
  return bracketBody(text, m.index + m[0].length - 1);
}

/**
 * 인자 목록에서 깊이 0의 `label: value` 인자. 안쪽 호출의 같은 이름표는 안 본다.
 * 이름표 없는 인자는 순서 번호(`0`, `1`)로 담는다
 */
export function labeledArgs(args: string): Map<string, string> {
  const out = new Map<string, string>();
  splitTopLevel(args).forEach((arg, index) => {
    const m = /^([A-Za-z_][\w]*)\s*:(?!:)\s*([\s\S]*)$/.exec(arg);
    if (m) out.set(m[1]!, m[2]!);
    else out.set(String(index), arg);
  });
  return out;
}

/** 따옴표 문자열 하나로만 된 값의 내용. 아니면 undefined */
export function stringValue(value: string | undefined): string | undefined {
  const m =
    value === undefined ? null : /^"((?:[^"\\]|\\.)*)"$|^'((?:[^'\\]|\\.)*)'$/.exec(value.trim());
  return m ? (m[1] ?? m[2]) : undefined;
}

/** `[ ... ]` 값의 안쪽 원소. 배열이 아니면 빈 목록 */
export function arrayItems(value: string | undefined): string[] {
  const v = value?.trim();
  if (!v?.startsWith('[')) return [];
  return splitTopLevel(bracketBody(v, 0));
}

/** 호출 이름 뒤 괄호 안쪽을 전부 찾는다. `name(`이 나온 자리마다 하나 */
export function callBodies(text: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`${name.replace(/[.$]/g, '\\$&')}\\s*\\(`, 'g');
  for (const m of text.matchAll(re)) out.push(bracketBody(text, m.index + m[0].length - 1));
  return out;
}

// ── Ruby, Elixir 값 ──

/** 따옴표 문자열은 내용, `:sym`은 이름, 나머지는 글자 그대로 */
export function rubyValue(v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  const t = v.trim();
  return stringValue(t) ?? (t.startsWith(':') ? t.slice(1) : t);
}

/** `[...]`, `%w[...]`, `%i(...)` 목록이나 값 하나 */
export function rubyList(v: string | undefined): string[] {
  const t = v?.trim();
  if (!t) return [];
  const words = /^%[wiWI][[({]/.exec(t);
  if (words) return bracketBody(t, 2).split(/\s+/).filter(Boolean);
  return t.startsWith('[')
    ? splitTopLevel(bracketBody(t, 0)).map((x) => rubyValue(x)!)
    : [rubyValue(t)!];
}

// ── TOML ──

export type TomlValue = string | number | boolean | TomlValue[] | { [key: string]: TomlValue };
export type TomlTable = { [key: string]: TomlValue };

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r' };

class TomlReader {
  i = 0;
  constructor(readonly text: string) {}

  skipSpace(newlines: boolean): void {
    for (;;) {
      const ch = this.text[this.i];
      if (ch === ' ' || ch === '\t' || ch === '\r' || (newlines && ch === '\n')) this.i++;
      else if (ch === '#') while (this.i < this.text.length && this.text[this.i] !== '\n') this.i++;
      else return;
    }
  }

  key(): string[] {
    const parts: string[] = [];
    for (;;) {
      this.skipSpace(false);
      const ch = this.text[this.i];
      if (ch === '"' || ch === "'") parts.push(this.string());
      else {
        const m = /^[A-Za-z0-9_-]+/.exec(this.text.slice(this.i));
        if (!m) throw new Error(`TOML 키를 읽지 못했습니다 (${this.i}번째 글자)`);
        parts.push(m[0]);
        this.i += m[0].length;
      }
      this.skipSpace(false);
      if (this.text[this.i] !== '.') return parts;
      this.i++;
    }
  }

  string(): string {
    const q = this.text[this.i]!;
    const triple = this.text.startsWith(q.repeat(3), this.i);
    const end = triple ? q.repeat(3) : q;
    this.i += end.length;
    if (triple && this.text[this.i] === '\n') this.i++;
    let out = '';
    while (this.i < this.text.length && !this.text.startsWith(end, this.i)) {
      const ch = this.text[this.i]!;
      if (ch === '\\' && q === '"') {
        const next = this.text[this.i + 1]!;
        out += ESCAPES[next] ?? next;
        this.i += 2;
      } else {
        out += ch;
        this.i++;
      }
    }
    this.i += end.length;
    return out;
  }

  value(): TomlValue {
    this.skipSpace(false);
    const ch = this.text[this.i];
    if (ch === '"' || ch === "'") return this.string();
    if (ch === '[') {
      this.i++;
      const arr: TomlValue[] = [];
      for (;;) {
        this.skipSpace(true);
        if (this.text[this.i] === ']') {
          this.i++;
          return arr;
        }
        arr.push(this.value());
        this.skipSpace(true);
        if (this.text[this.i] === ',') this.i++;
      }
    }
    if (ch === '{') {
      this.i++;
      const table: TomlTable = {};
      for (;;) {
        this.skipSpace(true);
        if (this.text[this.i] === '}') {
          this.i++;
          return table;
        }
        const key = this.key();
        this.i++; // =
        setPath(table, key, this.value());
        this.skipSpace(true);
        if (this.text[this.i] === ',') this.i++;
      }
    }
    const m = /^[^\s,\]}#]+/.exec(this.text.slice(this.i));
    if (!m) throw new Error(`TOML 값을 읽지 못했습니다 (${this.i}번째 글자)`);
    this.i += m[0].length;
    if (m[0] === 'true') return true;
    if (m[0] === 'false') return false;
    const n = Number(m[0].replace(/_/g, ''));
    return Number.isNaN(n) ? m[0] : n;
  }
}

function setPath(table: TomlTable, path: string[], value: TomlValue): void {
  let cur = table;
  for (const part of path.slice(0, -1)) {
    const next = cur[part];
    if (Array.isArray(next)) cur = next[next.length - 1] as TomlTable;
    else if (typeof next === 'object') cur = next;
    else cur = cur[part] = {};
  }
  cur[path[path.length - 1]!] = value;
}

function tableAt(root: TomlTable, path: string[], arrayOfTables: boolean): TomlTable {
  let cur = root;
  path.forEach((part, idx) => {
    const last = idx === path.length - 1;
    let next = cur[part];
    if (last && arrayOfTables) {
      if (!Array.isArray(next)) next = cur[part] = [];
      const t: TomlTable = {};
      (next as TomlValue[]).push(t);
      cur = t;
      return;
    }
    if (Array.isArray(next)) cur = next[next.length - 1] as TomlTable;
    else if (next && typeof next === 'object') cur = next;
    else cur = cur[part] = {};
  });
  return cur;
}

/** TOML 문서를 읽는다. 날짜는 문자열로 둔다. lock 파일과 매니페스트를 읽는 데 필요한 만큼만 안다 */
export function parseToml(text: string): TomlTable {
  const r = new TomlReader(text);
  const root: TomlTable = {};
  let current = root;
  for (;;) {
    r.skipSpace(true);
    if (r.i >= text.length) return root;
    if (text[r.i] === '[') {
      const array = text[r.i + 1] === '[';
      r.i += array ? 2 : 1;
      const path = r.key();
      r.i += array ? 2 : 1;
      current = tableAt(root, path, array);
      continue;
    }
    const key = r.key();
    if (text[r.i] !== '=') throw new Error(`TOML에서 = 가 없습니다 (${r.i}번째 글자)`);
    r.i++;
    setPath(current, key, r.value());
  }
}

// ── OpenStep plist (Xcode project.pbxproj) ──

export type PlistValue = string | PlistValue[] | { [key: string]: PlistValue };

/** Xcode project.pbxproj 같은 OpenStep plist를 읽는다 */
export function parseOpenStepPlist(text: string): PlistValue {
  const src = stripCComments(text);
  let i = 0;
  const space = () => {
    while (i < src.length && /\s/.test(src[i]!)) i++;
  };
  const value = (): PlistValue => {
    space();
    const ch = src[i];
    if (ch === '{') {
      i++;
      const dict: Record<string, PlistValue> = {};
      for (;;) {
        space();
        if (src[i] === '}') {
          i++;
          return dict;
        }
        const key = value() as string;
        space();
        i++; // =
        dict[key] = value();
        space();
        if (src[i] === ';') i++;
      }
    }
    if (ch === '(') {
      i++;
      const arr: PlistValue[] = [];
      for (;;) {
        space();
        if (src[i] === ')') {
          i++;
          return arr;
        }
        arr.push(value());
        space();
        if (src[i] === ',') i++;
      }
    }
    if (ch === '"') {
      i++;
      let out = '';
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') i++;
        out += src[i++];
      }
      i++;
      return out;
    }
    const m = /^[^\s;,=)}]+/.exec(src.slice(i));
    if (!m) throw new Error(`plist 값을 읽지 못했습니다 (${i}번째 글자)`);
    i += m[0].length;
    return m[0];
  };
  return value();
}

// ── CSV ──

/** RFC 4180 CSV. 첫 줄을 머리글로 보고 줄마다 객체를 낸다 */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows.filter((r) => r.some((c) => c !== ''));
  if (!header) return [];
  return body.map((r) => Object.fromEntries(header.map((h, idx) => [h.trim(), r[idx] ?? ''])));
}
