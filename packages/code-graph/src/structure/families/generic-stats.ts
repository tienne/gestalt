/**
 * code-statistics가 쓰는 언어 표와 줄 분류. projections는 tokei를 쓰지만 여기서는 언어 패키지를
 * 늘리지 않으려고 주석 문법만 적은 표로 센다. 언어 이름은 tokei 이름을 따른다
 */

export interface LanguageSyntax {
  line: readonly string[];
  block: readonly (readonly [string, string])[];
  /** 마크다운처럼 글 자체를 주석으로 세는 언어 */
  prose?: boolean;
}

const C_LIKE: LanguageSyntax = { line: ['//'], block: [['/*', '*/']] };
const HASH: LanguageSyntax = { line: ['#'], block: [] };
const NONE: LanguageSyntax = { line: [], block: [] };
const MARKUP: LanguageSyntax = { line: [], block: [['<!--', '-->']] };

export const LANGUAGES: Readonly<Record<string, LanguageSyntax>> = {
  C: C_LIKE,
  'C Header': C_LIKE,
  'C#': C_LIKE,
  'C++': C_LIKE,
  CSS: { line: [], block: [['/*', '*/']] },
  Dockerfile: HASH,
  Elixir: HASH,
  Go: C_LIKE,
  HCL: { line: ['#', '//'], block: [['/*', '*/']] },
  HTML: MARKUP,
  Java: C_LIKE,
  JavaScript: C_LIKE,
  JSON: NONE,
  JSX: C_LIKE,
  Kotlin: C_LIKE,
  Makefile: HASH,
  Markdown: { line: [], block: [], prose: true },
  PHP: { line: ['//', '#'], block: [['/*', '*/']] },
  Python: {
    line: ['#'],
    block: [
      ['"""', '"""'],
      ["'''", "'''"],
    ],
  },
  Ruby: { line: ['#'], block: [['=begin', '=end']] },
  Rust: C_LIKE,
  Sass: C_LIKE,
  Scala: C_LIKE,
  Shell: HASH,
  SQL: { line: ['--'], block: [['/*', '*/']] },
  Swift: C_LIKE,
  Text: { line: [], block: [], prose: true },
  TOML: HASH,
  TSX: C_LIKE,
  TypeScript: C_LIKE,
  Vue: {
    line: ['//'],
    block: [
      ['<!--', '-->'],
      ['/*', '*/'],
    ],
  },
  XML: MARKUP,
  YAML: HASH,
};

const BY_EXTENSION: Readonly<Record<string, string>> = {
  c: 'C',
  h: 'C Header',
  cs: 'C#',
  cc: 'C++',
  cpp: 'C++',
  cxx: 'C++',
  hpp: 'C++',
  css: 'CSS',
  ex: 'Elixir',
  exs: 'Elixir',
  go: 'Go',
  tf: 'HCL',
  hcl: 'HCL',
  html: 'HTML',
  htm: 'HTML',
  java: 'Java',
  js: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  json: 'JSON',
  jsx: 'JSX',
  kt: 'Kotlin',
  kts: 'Kotlin',
  md: 'Markdown',
  markdown: 'Markdown',
  php: 'PHP',
  py: 'Python',
  rb: 'Ruby',
  rs: 'Rust',
  scss: 'Sass',
  sass: 'Sass',
  scala: 'Scala',
  sh: 'Shell',
  bash: 'Shell',
  zsh: 'Shell',
  sql: 'SQL',
  swift: 'Swift',
  txt: 'Text',
  toml: 'TOML',
  tsx: 'TSX',
  ts: 'TypeScript',
  mts: 'TypeScript',
  cts: 'TypeScript',
  vue: 'Vue',
  xml: 'XML',
  yaml: 'YAML',
  yml: 'YAML',
};

const BY_NAME: Readonly<Record<string, string>> = {
  Dockerfile: 'Dockerfile',
  Makefile: 'Makefile',
  makefile: 'Makefile',
  Gemfile: 'Ruby',
  Rakefile: 'Ruby',
};

/** 파일 이름으로 언어를 고른다. extra는 확장자를 tokei 언어 이름으로 바꾸는 사용자 표다 */
export function languageOf(
  path: string,
  extra: Readonly<Record<string, string>> = {},
): string | undefined {
  const base = path.slice(path.lastIndexOf('/') + 1);
  if (BY_NAME[base]) return BY_NAME[base];
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return undefined;
  const ext = base.slice(dot + 1).toLowerCase();
  return extra[ext] ?? BY_EXTENSION[ext];
}

export interface LineCounts {
  code: number;
  comment: number;
  blank: number;
}

/**
 * 줄마다 코드, 주석, 빈 줄 중 하나로 센다. 코드와 주석이 한 줄에 같이 있으면 코드다.
 * 문자열 안의 주석 기호는 구분하지 않는다
 */
export function countLines(text: string, syntax: LanguageSyntax): LineCounts {
  const counts: LineCounts = { code: 0, comment: 0, blank: 0 };
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  let closing: string | undefined;
  for (const raw of lines) {
    const line = raw.trim();
    if (line === '') {
      counts.blank++;
      continue;
    }
    if (syntax.prose) {
      counts.comment++;
      continue;
    }
    let rest = line;
    let code = false;
    let comment = false;
    while (rest.length > 0) {
      if (closing) {
        comment = true;
        const end = rest.indexOf(closing);
        if (end === -1) break;
        rest = rest.slice(end + closing.length).trim();
        closing = undefined;
        continue;
      }
      if (syntax.line.some((t) => rest.startsWith(t))) {
        comment = true;
        break;
      }
      const block = syntax.block.find(([open]) => rest.startsWith(open));
      if (block) {
        closing = block[1];
        rest = rest.slice(block[0].length);
        comment = true;
        continue;
      }
      code = true;
      break;
    }
    if (code) counts.code++;
    else if (comment) counts.comment++;
    else counts.blank++;
  }
  return counts;
}
