#!/usr/bin/env tsx
/**
 * changelog.d/ 조각 파일의 형식 검사와 릴리스 조립.
 *
 *   tsx scripts/changelog-fragments.ts check
 *   tsx scripts/changelog-fragments.ts assemble <version> [--date YYYY-MM-DD]
 *
 * PR마다 CHANGELOG.md를 직접 고치면 맨 위 항목에서 서로 충돌한다. PR은 조각 파일 하나를 더하고
 * 릴리스 때 assemble이 조각을 CHANGELOG.md의 새 버전 항목으로 합친 뒤 조각을 지운다.
 * 조각 형식은 changelog.d/README.md에 있다. check는 build의 postbuild(verify:changelog)가 돈다.
 */
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDirectRun } from './lib/cli-entry.js';

const __filename = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(__filename), '..');

export const FRAGMENT_DIR = 'changelog.d';
export const CHANGELOG_PATH = 'CHANGELOG.md';
/** 조각이 아닌 안내 파일 */
export const README = 'README.md';
/** 합칠 때 이 순서로 절을 놓는다. Keep a Changelog 절 다음에 이 레포가 쓰는 두 절을 둔다 */
export const SECTIONS = [
  'Added',
  'Changed',
  'Deprecated',
  'Removed',
  'Fixed',
  'Security',
  '검증 범위',
  '남긴 것',
] as const;
export type Section = (typeof SECTIONS)[number];

const NAME = /^[a-z0-9][a-z0-9-]*\.md$/;
const FRONT_MATTER = /^---\n([\s\S]*?)\n---\n/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface Fragment {
  name: string;
  section: Section;
  body: string;
}

/** 조각 하나를 읽는다. 형식이 틀리면 문제 목록을 돌려준다 */
export function parseFragment(
  name: string,
  text: string,
): { fragment?: Fragment; problems: string[] } {
  const where = `${FRAGMENT_DIR}/${name}`;
  const problems: string[] = [];
  if (!NAME.test(name)) {
    problems.push(
      `${where}: 파일 이름은 소문자, 숫자, 하이픈과 .md로 짓는다 (예: conductor-retry.md)`,
    );
  }
  const normalized = text.replace(/\r\n/g, '\n');
  const head = FRONT_MATTER.exec(normalized);
  if (!head) {
    problems.push(`${where}: 맨 위에 ---로 감싼 머리(section: Added 같은 줄)가 없다`);
    return { problems };
  }
  const fields = new Map<string, string>();
  for (const line of head[1]!.split('\n')) {
    if (line.trim() === '') continue;
    const m = /^([a-z]+):\s*(.*)$/.exec(line);
    if (!m) {
      problems.push(`${where}: 머리 줄은 키: 값 꼴이다 (받은 줄: ${line})`);
      continue;
    }
    fields.set(m[1]!, m[2]!.trim());
  }
  for (const key of fields.keys()) {
    if (key !== 'section')
      problems.push(`${where}: 머리에 모르는 키 ${key}가 있다. section만 받는다`);
  }
  const section = fields.get('section');
  if (!section || !(SECTIONS as readonly string[]).includes(section)) {
    problems.push(
      `${where}: section은 ${SECTIONS.join(', ')} 중 하나다 (받은 값: ${section ?? '없음'})`,
    );
  }

  const body = normalized.slice(head[0].length).trim();
  if (body === '') problems.push(`${where}: 머리 아래 본문이 비었다`);
  for (const [i, line] of body.split('\n').entries()) {
    if (line.trim() === '') continue;
    if (/^#/.test(line)) {
      problems.push(`${where}: 본문에 제목(#)을 쓰지 않는다. 절은 section으로 정한다`);
    } else if (i === 0 && !line.startsWith('- ')) {
      problems.push(`${where}: 본문은 "- "로 여는 목록 항목으로 시작한다`);
    } else if (!line.startsWith('- ') && !line.startsWith('  ')) {
      problems.push(
        `${where}: 목록 항목 밖의 줄이 있다. 이어지는 줄은 두 칸 들여 쓴다 (받은 줄: ${line})`,
      );
    }
  }
  if (problems.length > 0) return { problems };
  return { fragment: { name, section: section as Section, body }, problems };
}

/** 조각 파일 이름을 이름순으로 모은다. README.md는 뺀다 */
export function listFragments(root: string = ROOT): string[] {
  const dir = join(root, FRAGMENT_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.name !== README && !entry.name.startsWith('.'))
    .map((entry) => (entry.isFile() ? entry.name : `${entry.name}/`))
    .sort();
}

export function readFragments(root: string = ROOT): { fragments: Fragment[]; problems: string[] } {
  const fragments: Fragment[] = [];
  const problems: string[] = [];
  for (const name of listFragments(root)) {
    if (name.endsWith('/')) {
      problems.push(`${FRAGMENT_DIR}/${name}: 디렉토리는 받지 않는다. 조각은 .md 파일 하나다`);
      continue;
    }
    const parsed = parseFragment(name, readFileSync(join(root, FRAGMENT_DIR, name), 'utf8'));
    problems.push(...parsed.problems);
    if (parsed.fragment) fragments.push(parsed.fragment);
  }
  return { fragments, problems };
}

/** 조각들을 절 순서대로 묶어 버전 항목 하나로 만든다 */
export function renderEntry(version: string, date: string, fragments: Fragment[]): string {
  const parts = [`## [${version}] - ${date}`];
  for (const section of SECTIONS) {
    const bodies = fragments.filter((f) => f.section === section).map((f) => f.body);
    if (bodies.length > 0) parts.push(`### ${section}`, bodies.join('\n'));
  }
  return `${parts.join('\n\n')}\n`;
}

/** CHANGELOG.md 첫 버전 항목 앞에 새 항목을 끼운다. 같은 버전이 이미 있으면 예외를 던진다 */
export function insertEntry(changelog: string, version: string, entry: string): string {
  if (changelog.includes(`## [${version}]`)) {
    throw new Error(`${CHANGELOG_PATH}에 ${version} 항목이 이미 있다`);
  }
  const at = changelog.search(/^## \[/m);
  if (at === -1) return `${changelog.trimEnd()}\n\n${entry}`;
  return `${changelog.slice(0, at)}${entry}\n${changelog.slice(at)}`;
}

export function assemble(root: string, version: string, date: string): string[] {
  if (!VERSION.test(version)) throw new Error(`버전 꼴이 아니다: ${version}`);
  if (!DATE.test(date)) throw new Error(`날짜는 YYYY-MM-DD다: ${date}`);
  const { fragments, problems } = readFragments(root);
  if (problems.length > 0) throw new Error(`조각 형식이 틀렸다\n${problems.join('\n')}`);
  if (fragments.length === 0) throw new Error(`${FRAGMENT_DIR}/에 합칠 조각이 없다`);
  const path = join(root, CHANGELOG_PATH);
  const next = insertEntry(
    readFileSync(path, 'utf8'),
    version,
    renderEntry(version, date, fragments),
  );
  writeFileSync(path, next);
  for (const f of fragments) rmSync(join(root, FRAGMENT_DIR, f.name));
  return fragments.map((f) => f.name);
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function main(argv: string[], root: string = ROOT): number {
  const [command, ...rest] = argv;
  if (command === 'check') {
    const { fragments, problems } = readFragments(root);
    if (problems.length > 0) {
      process.stderr.write(`verify:changelog 실패 ${problems.length}건\n`);
      for (const problem of problems) process.stderr.write(`  - ${problem}\n`);
      return 1;
    }
    process.stdout.write(`verify:changelog 통과: 조각 ${fragments.length}개\n`);
    return 0;
  }
  if (command === 'assemble') {
    const version = rest.find((arg) => !arg.startsWith('--'));
    const dateArg = rest.indexOf('--date');
    const date = dateArg === -1 ? today() : (rest[dateArg + 1] ?? '');
    if (!version) {
      process.stderr.write(
        '사용법: changelog-fragments.ts assemble <version> [--date YYYY-MM-DD]\n',
      );
      return 1;
    }
    try {
      const merged = assemble(root, version.replace(/^v/, ''), date);
      process.stdout.write(
        `${CHANGELOG_PATH}에 ${version} 항목을 넣고 조각 ${merged.length}개를 지웠다\n`,
      );
      return 0;
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 1;
    }
  }
  process.stderr.write(
    '사용법: changelog-fragments.ts check | assemble <version> [--date YYYY-MM-DD]\n',
  );
  return 1;
}

if (isDirectRun(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
