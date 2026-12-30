import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, resolve, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../..');
const DOC_DIRS = ['docs', 'plugin'];
const ROOT_DOCS = ['CLAUDE.md', 'README.md'];

const FENCE = /^\s*(?:>\s*)*(?:[-*+]\s+|\d+\.\s+)?(`{3,}(?=[^`]*$)|~{3,})(.*)$/;
// 빈 줄을 넘지 않는 범위에서 여는 백틱과 같은 개수로 닫힌 것만 인라인 코드다
const INLINE_CODE = /(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g;
const INLINE_LINK =
  /\]\(\s*(<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;
const REFERENCE_LINK = /^ {0,3}\[[^\]^\n]+\]:\s*(<[^<>\n]*>|\S+)/gm;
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

/** 코드 펜스 안의 줄을 비운다. 줄 번호는 그대로다 */
function blankFences(markdown: string): string {
  let open: string | undefined;
  return markdown
    .split(/\r?\n/)
    .map((line) => {
      const match = FENCE.exec(line);
      if (open === undefined) {
        if (!match) return line;
        open = match[1]!;
        return '';
      }
      if (match && match[1]!.startsWith(open) && match[2]!.trim() === '') open = undefined;
      return '';
    })
    .join('\n');
}

/** GitHub이 제목에 붙이는 앵커 */
function slugify(heading: string): string {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?[a-z][^>]*>(?=(?:[^`]*`[^`]*`)*[^`]*$)/gi, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\-_ ]/gu, '')
    .replace(/ /g, '-');
}

function anchorsOf(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  for (const line of blankFences(markdown).split('\n')) {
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
  const text = blankFences(markdown).replace(INLINE_CODE, (code) => code.replace(/[^\n]/g, ' '));
  return [INLINE_LINK, REFERENCE_LINK]
    .flatMap((pattern) => [...text.matchAll(pattern)])
    .map((match) => ({
      line: text.slice(0, match.index).split('\n').length,
      target: match[1]!.replace(/^<|>$/g, ''),
    }))
    .sort((a, b) => a.line - b.line);
}

it('문서의 상대 링크와 앵커가 모두 풀린다', () => {
  const paths = repoPaths();
  const cache = new Map<string, Set<string>>();
  const anchorsIn = (path: string) => {
    let anchors = cache.get(path);
    if (!anchors) {
      anchors = anchorsOf(readFileSync(join(ROOT, path), 'utf-8'));
      cache.set(path, anchors);
    }
    return anchors;
  };

  const broken: string[] = [];
  let checked = 0;
  for (const doc of collectDocs()) {
    for (const { line, target } of linksOf(readFileSync(join(ROOT, doc), 'utf-8'))) {
      if (EXTERNAL.test(target)) continue;
      checked += 1;
      const [rawPath = '', ...fragment] = target.split('#');
      const path = decodeURIComponent(rawPath.split('?')[0]!);
      const resolved =
        path === ''
          ? doc
          : posix
              .normalize(path.startsWith('/') ? `.${path}` : posix.join(posix.dirname(doc), path))
              .replace(/\/$/, '');
      const anchor = decodeURIComponent(fragment.join('#'));
      if (!paths.has(resolved)) broken.push(`${doc}:${line} 파일 없음: ${target}`);
      else if (anchor && resolved.endsWith('.md') && !anchorsIn(resolved).has(anchor)) {
        broken.push(`${doc}:${line} 앵커 없음: ${target}`);
      }
    }
  }

  expect(checked).toBeGreaterThan(0);
  expect(broken, `깨진 링크:\n${broken.join('\n')}`).toEqual([]);
});
