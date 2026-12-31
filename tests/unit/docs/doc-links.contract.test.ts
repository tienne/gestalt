import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, resolve, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../..');
const DOC_DIRS = ['docs', 'plugin'];
const ROOT_DOCS = ['CLAUDE.md', 'README.md'];

const FENCE = /^\s*(?:>\s*)*(?:[-*+]\s+|\d+\.\s+)?(`{3,}(?=[^`]*$)|~{3,})(.*)$/;
// 빈 줄, 목록 항목, 표 행, 제목을 넘지 않는 범위에서 여는 백틱과 같은 개수로 닫힌 것만 인라인 코드다
const INLINE_CODE =
  /(?<![`\\])(`+)(?!`)(?:(?!\n(?:[ \t]*>)*[ \t]*(?:\n|$|[-*+][ \t]|\d+[.)][ \t]|\||#))[\s\S])*?(?<!`)\1(?!`)/g;
const HEADING_LINE = /^ {0,3}(?:>[ \t]*)*#{1,6}[ \t].*$/gm;
// 줄 처음의 주석만 비운다. 위치를 안 가리면 코드에 적은 주석 여는 표시부터 뒤쪽 링크가 다 빠진다
const HTML_COMMENT = /^ {0,3}<!--[\s\S]*?-->/gm;
const INLINE_LINK =
  /\]\(\s*(<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;
const REFERENCE_LINK = /^ {0,3}\[[^\]^\n]+\]:\s*(<[^<>\n]*>|\S+)/gm;
const HTML_LINK =
  /<(?:a|img|source)\b(?:[^<>"']|"[^"]*"|'[^']*')*?\s(?:href|src)=(?:"([^"\n]*)"|'([^'\n]*)')/gi;
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

function collectDocs(): string[] {
  const nested = DOC_DIRS.flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)).split(sep).join('/'))
      .filter((path) => !path.split('/').includes('node_modules')),
  );
  return [...ROOT_DOCS, ...nested].sort();
}

/** 레포에 있는 파일과 디렉토리. 파일 시스템에 물으면 macOS에서는 대소문자가 틀린 링크도 통과한다 */
function repoPaths(): Set<string> {
  const files = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    {
      cwd: ROOT,
      encoding: 'utf-8',
      maxBuffer: 64 * 1024 * 1024,
    },
  )
    .split('\0')
    .filter(Boolean);
  const paths = new Set<string>(['.']);
  for (const file of files) {
    for (let path = file; path !== '.'; path = posix.dirname(path)) paths.add(path);
  }
  return paths;
}

/** 줄 번호가 밀리지 않게 줄바꿈만 남긴다 */
function blankOut(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}

/** 코드 펜스 안의 줄을 비운다. 줄 번호는 그대로다 */
function blankFences(markdown: string): string {
  let open: string | undefined;
  let quoted = false;
  return markdown
    .split(/\r?\n/)
    .map((line) => {
      // 인용문 안에서 연 펜스는 인용문이 끝나면 함께 닫힌다
      if (open !== undefined && quoted && !/^\s*>/.test(line)) open = undefined;
      const match = FENCE.exec(line);
      if (open === undefined) {
        if (!match) return line;
        open = match[1]!;
        quoted = /^\s*>/.test(line);
        return '';
      }
      if (match && match[1]!.startsWith(open) && match[2]!.trim() === '') open = undefined;
      return '';
    })
    .join('\n');
}

/** GitHub이 제목에 붙이는 앵커 */
function slugify(heading: string): string {
  return (
    heading
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      // 코드 스팬 안의 <T> 같은 글자는 앵커에 남으므로 뒤에 남은 백틱이 짝수인 태그만 지운다
      .replace(/<\/?[a-z][^>]*>(?=(?:[^`]*`[^`]*`)*[^`]*$)/gi, '')
      .trim()
      .toLowerCase()
      .replace(/[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\- ]/gu, '')
      .replace(/ /g, '-')
  );
}

function anchorsOf(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  // frontmatter와 HTML 주석 안의 # 줄은 GitHub에서 제목이 아니다
  const body = blankFences(markdown)
    .replace(/^---\n[\s\S]*?\n---(?=\n|$)/, blankOut)
    .replace(HTML_COMMENT, blankOut);
  for (const line of body.split('\n')) {
    const heading = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (!heading) continue;
    const base = slugify(heading[1]!);
    let slug = base;
    while (seen.has(slug)) {
      seen.set(base, seen.get(base)! + 1);
      slug = `${base}-${seen.get(base)}`;
    }
    seen.set(slug, 0);
    anchors.add(slug);
  }
  return anchors;
}

function linksOf(markdown: string): { line: number; target: string }[] {
  const text = blankFences(markdown)
    .replace(HTML_COMMENT, blankOut)
    // 제목에 남은 짝 없는 백틱은 다음 줄의 백틱과 짝지어지지 않게 지운다
    .replace(HEADING_LINE, (line) => line.replace(INLINE_CODE, blankOut).replaceAll('`', ' '))
    .replace(INLINE_CODE, blankOut);
  return [INLINE_LINK, REFERENCE_LINK, HTML_LINK]
    .flatMap((pattern) => [...text.matchAll(pattern)])
    .map((match) => ({
      line: text.slice(0, match.index).split('\n').length,
      target: (match[1] ?? match[2]!).replace(/^<|>$/g, ''),
    }))
    .sort((a, b) => a.line - b.line);
}

// %를 인코딩 없이 적은 링크는 원문 그대로 판정해 파일과 줄 번호를 남긴다
function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function findBroken(docs: string[], read: (path: string) => string, paths: Set<string>) {
  const cache = new Map<string, Set<string>>();
  const anchorsIn = (path: string) => {
    let anchors = cache.get(path);
    if (!anchors) {
      anchors = anchorsOf(read(path));
      cache.set(path, anchors);
    }
    return anchors;
  };

  const broken: string[] = [];
  let checked = 0;
  for (const doc of docs) {
    for (const { line, target } of linksOf(read(doc))) {
      if (EXTERNAL.test(target)) continue;
      checked += 1;
      const [rawPath = '', ...fragment] = target.split('#');
      const path = decode(rawPath.split('?')[0]!);
      const resolved =
        path === ''
          ? doc
          : posix
              .normalize(path.startsWith('/') ? `.${path}` : posix.join(posix.dirname(doc), path))
              .replace(/\/$/, '');
      const anchor = decode(fragment.join('#'));
      if (!paths.has(resolved)) broken.push(`${doc}:${line} 파일 없음: ${target}`);
      else if (anchor && resolved.endsWith('.md') && !anchorsIn(resolved).has(anchor)) {
        broken.push(`${doc}:${line} 앵커 없음: ${target}`);
      }
    }
  }
  return { broken, checked };
}

it('문서의 상대 링크와 앵커가 모두 풀린다', () => {
  const read = (path: string) => readFileSync(join(ROOT, path), 'utf-8');
  const { broken, checked } = findBroken(collectDocs(), read, repoPaths());

  expect(checked).toBeGreaterThan(0);
  expect(broken, `깨진 링크:\n${broken.join('\n')}`).toEqual([]);
});

it('일부러 깨뜨린 링크는 파일과 줄 번호를 대며 잡는다', () => {
  // verify:rules가 픽스처의 링크를 실제 문서 참조로 읽지 않게 조각으로 잇는다
  const B = 'b.md';
  const NONE = '#none';
  const files: Record<string, string> = {
    'docs/a.md': [
      '[x](nope.md)',
      `[y](${NONE})`,
      '[z](B.md)',
      '<a href="gone.html">g</a> <img src=\'gone.svg\' alt="g" />',
      '- 짝 없는 ` 백틱',
      '- [s](stray.md) `code`',
      '> ```',
      '',
      '[q](after-quote.md)',
      '[p](100%.md)',
      `[c](${B}#comment) [h](${B}#hidden)`,
      '[r]: ref.md',
      '`[코드](skip.md)` <https://example.com> [w](https://example.com)',
      '```',
      '[펜스](skip.md)',
      '```',
      `[ok](${B}#단계-ⓐ--spec_gap과) [ok](${B}#제목-1) [ok](/docs/b.md) [ok](.)`,
    ].join('\n'),
    'docs/b.md': [
      '---',
      '  # comment',
      '---',
      '<!--',
      '## hidden',
      '-->',
      '## 단계 ⓐ — spec_gap③과',
      '## 제목',
      '## 제목',
    ].join('\n'),
    'docs/c.md': [
      '백틱 ` 하나',
      '',
      '[a](blank.md) `',
      '',
      '1) 짝 없는 `',
      '2) [b](numbered.md) `',
      '',
      '| ` |',
      '| [c](table.md) ` |',
      '',
      '## 제목 `',
      '[d](heading.md) `',
      '',
      '> - 짝 없는 `',
      '> - [e](quote-list.md) `',
      '',
      '> 짝 없는 `',
      '>',
      '> [f](quote-blank.md) `',
      '',
      '\\` 이스케이프 [g](escaped.md) `',
      '',
      '<source src="gone.webm">',
      '<img alt="a > b" src="quoted.svg">',
      '`여러',
      '줄 [h](skip.md)` 코드',
      '<!--',
      '[i](skip.md)',
      '-->',
    ].join('\n'),
  };
  const paths = new Set(['.', 'docs', ...Object.keys(files)]);

  expect(findBroken(['docs/a.md', 'docs/c.md'], (path) => files[path]!, paths).broken).toEqual([
    'docs/a.md:1 파일 없음: nope.md',
    `docs/a.md:2 앵커 없음: ${NONE}`,
    'docs/a.md:3 파일 없음: B.md',
    'docs/a.md:4 파일 없음: gone.html',
    'docs/a.md:4 파일 없음: gone.svg',
    'docs/a.md:6 파일 없음: stray.md',
    'docs/a.md:9 파일 없음: after-quote.md',
    'docs/a.md:10 파일 없음: 100%.md',
    `docs/a.md:11 앵커 없음: ${B}#comment`,
    `docs/a.md:11 앵커 없음: ${B}#hidden`,
    'docs/a.md:12 파일 없음: ref.md',
    'docs/c.md:3 파일 없음: blank.md',
    'docs/c.md:6 파일 없음: numbered.md',
    'docs/c.md:9 파일 없음: table.md',
    'docs/c.md:12 파일 없음: heading.md',
    'docs/c.md:15 파일 없음: quote-list.md',
    'docs/c.md:19 파일 없음: quote-blank.md',
    'docs/c.md:21 파일 없음: escaped.md',
    'docs/c.md:23 파일 없음: gone.webm',
    'docs/c.md:24 파일 없음: quoted.svg',
  ]);
});

it('CLAUDE.md, README.md와 docs, plugin의 문서를 모두 모은다', () => {
  expect(collectDocs()).toEqual(
    expect.arrayContaining(['CLAUDE.md', 'README.md', 'docs/nx.md', 'plugin/skills/ship/SKILL.md']),
  );
});
