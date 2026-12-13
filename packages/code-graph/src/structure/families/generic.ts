import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import type { Extractor, ExtractorContext } from '../extractor.js';
import { diffStructure, countChanges } from '../diff.js';
import { filterPaths, matchesAny } from '../path-match.js';
import { canonicalJson, canonicalize, parseDocument } from '../serialize.js';
import type { JsonValue, StructureDocument } from '../types.js';
import {
  DEFAULT_EXCLUDE,
  asString,
  basenameOf,
  dirnameOf,
  isRecord,
  joinRel,
  optionList,
  readJson,
} from '../extractors/shared.js';
import { readRequired, runTool } from './define.js';
import { countLines, languageOf, LANGUAGES, type LineCounts } from './generic-stats.js';
import { scipFileReferencesExtractor } from './generic-scip.js';
import { GraphBuilder, genericKind, selectFiles, type GraphRef } from './graph-model.js';
import { errorMessage } from '#core/core/errors.js';

/**
 * 범용 묶음. 언어나 프레임워크를 안 가리는 추출기다. repository-map과 code-statistics는 레포
 * 전체를 세서 결과가 크므로 enabled 옵션으로 켤 때만 돈다
 */

/** repository-map 항목 상한. 넘으면 include로 좁히라고 던진다 */
const MAX_ENTITIES = 50_000;
/** 이 앞부분에 NUL이 있으면 바이너리로 본다(git과 같은 기준) */
const BINARY_SNIFF_CHARS = 8_000;
/** git ls-tree 출력 상한 */
const LS_TREE_MAX_BYTES = 256 * 1024 * 1024;
const SYMLINK_MODE = '120000';

const enabled = (o: Readonly<Record<string, unknown>>): boolean =>
  o['enabled'] === true || Array.isArray(o['include']);

function isBinary(text: string): boolean {
  return text.slice(0, BINARY_SNIFF_CHARS).includes('\0');
}

interface FileStat {
  size: number;
  symlink: boolean;
}

/**
 * 파일 크기. 커밋이면 git ls-tree의 blob 크기, 작업 트리면 lstat이라 심볼릭 링크를 따라가지
 * 않는다. 레포 경로를 모르면 비워 두고 읽은 내용으로 센다
 */
function fileStats(ctx: ExtractorContext, files: readonly string[]): Map<string, FileStat> {
  const out = new Map<string, FileStat>();
  const { root, commit } = ctx.source;
  if (!root) return out;
  if (commit) {
    const raw = execFileSync('git', ['ls-tree', '-r', '-l', '-z', commit], {
      cwd: root,
      encoding: 'utf-8',
      maxBuffer: LS_TREE_MAX_BYTES,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const entry of raw.split('\0')) {
      const tab = entry.indexOf('\t');
      if (tab === -1) continue;
      const [mode, type, , size] = entry.slice(0, tab).split(/\s+/);
      if (type !== 'blob') continue;
      out.set(entry.slice(tab + 1), { size: Number(size), symlink: mode === SYMLINK_MODE });
    }
    return out;
  }
  for (const path of files) {
    try {
      const st = lstatSync(join(root, path));
      out.set(path, { size: st.size, symlink: st.isSymbolicLink() });
    } catch {
      // 목록을 뽑은 뒤 지워진 파일은 내용으로 센다
    }
  }
  return out;
}

const tooMany = (): Error =>
  new Error(`repository-map 항목이 ${MAX_ENTITIES}개를 넘었습니다. include로 범위를 좁혀 주세요`);

function lineCount(text: string): number {
  if (text === '') return 0;
  const lines = text.split('\n').length;
  return text.endsWith('\n') ? lines - 1 : lines;
}

export const repositoryMapExtractor = genericKind({
  id: 'repository-map',
  description: '폴더 계층 안의 파일과 바이트 크기',
  sources: ['**/*'],
  exclude: [],
  version: 1,
  isConfigured: enabled,
  read(ctx) {
    const files = selectFiles(ctx, 'include', []);
    if (files.length > MAX_ENTITIES) throw tooMany();
    const stats = fileStats(ctx, files);
    const countLinesToo = ctx.options['lines'] === true;
    const g = new GraphBuilder();
    const dirs = new Map<string, GraphRef>();
    const dirOf = (dir: string): GraphRef | undefined => {
      if (dir === '.') return undefined;
      const known = dirs.get(dir);
      if (known) return known;
      const ref = g.node('directory', [dir], basenameOf(dir), { path: dir });
      dirs.set(dir, ref);
      const parent = dirOf(dirnameOf(dir));
      if (parent) g.edge('contains', parent, ref);
      return ref;
    };
    for (const path of files) {
      const stat = stats.get(path);
      const symlink = stat?.symlink === true;
      let size = stat?.size;
      let lines: number | undefined;
      if (!symlink && (size === undefined || countLinesToo)) {
        const text = ctx.source.readFile(path) ?? '';
        size ??= Buffer.byteLength(text);
        if (countLinesToo && !isBinary(text)) lines = lineCount(text);
      }
      const ref = g.node(symlink ? 'symlink' : 'file', [path], basenameOf(path), {
        path,
        size: size ?? 0,
        lines,
      });
      const parent = dirOf(dirnameOf(path));
      if (parent) g.edge('contains', parent, ref);
    }
    if (files.length + dirs.size > MAX_ENTITIES) throw tooMany();
    return g.toModel();
  },
});

/** projections 기본값. 의존성과 빌드 산출물, 잠금 파일이 내 코드 수를 덮지 않게 한다 */
const STATS_DEFAULT_EXCLUDE = [
  '**/node_modules/**',
  '**/.git/**',
  '**/dist/**',
  '**/build/**',
  '**/out/**',
  '**/bin/**',
  '**/obj/**',
  '**/target/**',
  '**/vendor/**',
  '**/__pycache__/**',
  '**/.venv/**',
  '**/venv/**',
  '**/coverage/**',
  '**/.next/**',
  '**/.nuxt/**',
  '**/*.min.js',
  '**/*.min.css',
  '**/*.lock',
  '**/package-lock.json',
];

const STATS_DEFAULT_TESTS = [
  '**/test/**',
  '**/tests/**',
  '**/__tests__/**',
  '**/spec/**',
  '**/*.test.*',
  '**/*.spec.*',
  '**/*_test.*',
  '**/*_spec.*',
  '**/test_*.py',
  '**/*Tests.cs',
];

interface LanguageTotals extends LineCounts {
  files: number;
  bytes: number;
}

const emptyTotals = (): LanguageTotals => ({ files: 0, code: 0, comment: 0, blank: 0, bytes: 0 });

function addTotals(t: LanguageTotals, c: LineCounts, bytes: number): void {
  t.files++;
  t.code += c.code;
  t.comment += c.comment;
  t.blank += c.blank;
  t.bytes += bytes;
}

function languageMap(ctx: ExtractorContext): Record<string, string> {
  const raw = ctx.options['languages'];
  if (!isRecord(raw)) return {};
  const out: Record<string, string> = {};
  for (const [ext, name] of Object.entries(raw)) {
    if (typeof name !== 'string') continue;
    if (!LANGUAGES[name]) throw new Error(`languages에 모르는 언어가 있습니다: ${name}`);
    out[ext.replace(/^\./, '').toLowerCase()] = name;
  }
  return out;
}

export const codeStatisticsExtractor = genericKind({
  id: 'code-statistics',
  description: '언어별 코드, 주석, 빈 줄 수와 그중 테스트 몫',
  sources: ['**/*'],
  exclude: [],
  version: 1,
  isConfigured: enabled,
  read(ctx) {
    const include = optionList(ctx, 'include') ?? ['**/*'];
    const exclude = [
      ...(ctx.options['defaultExcludes'] === false ? [] : STATS_DEFAULT_EXCLUDE),
      ...(optionList(ctx, 'exclude') ?? []),
    ];
    const tests = optionList(ctx, 'tests') ?? STATS_DEFAULT_TESTS;
    const extra = languageMap(ctx);
    const totals = new Map<string, { all: LanguageTotals; test: LanguageTotals }>();
    for (const path of filterPaths(ctx.source.listFiles(), include, exclude)) {
      const language = languageOf(path, extra);
      if (!language) continue;
      const text = ctx.source.readFile(path);
      if (text === undefined || isBinary(text)) continue;
      const counts = countLines(text, LANGUAGES[language]!);
      const bytes = Buffer.byteLength(text);
      let t = totals.get(language);
      if (!t) {
        t = { all: emptyTotals(), test: emptyTotals() };
        totals.set(language, t);
      }
      addTotals(t.all, counts, bytes);
      if (matchesAny(path, tests)) addTotals(t.test, counts, bytes);
    }
    const g = new GraphBuilder();
    for (const [language, { all, test }] of totals) {
      g.node('language', [language], language, {
        files: all.files,
        code: all.code,
        comment: all.comment,
        blank: all.blank,
        lines: all.code + all.comment + all.blank,
        bytes: all.bytes,
        testFiles: test.files,
        testCode: test.code,
        testComment: test.comment,
        testBlank: test.blank,
        testLines: test.code + test.comment + test.blank,
        testBytes: test.bytes,
      });
    }
    return g.toModel();
  },
});

const SCENARIO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const RENDERER_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const URL_LIKE = /^[a-z][a-z0-9+.-]*:/i;
const DOCUMENT_FIELDS = new Set(['$schema', 'scenarios']);
const SCENARIO_FIELDS = new Set([
  'id',
  'title',
  'renderer',
  'group',
  'description',
  'extraction',
  'before',
  'after',
  'presentation',
]);

/** fixture 내용이 바뀌면 시나리오도 바뀐 것으로 보이게 남기는 짧은 해시 */
function digest(docs: readonly StructureDocument[]): string {
  return createHash('sha256').update(canonicalJson(docs)).digest('hex').slice(0, 16);
}

function readScenarioFixture(
  ctx: ExtractorContext,
  docPath: string,
  where: string,
  rel: unknown,
): StructureDocument {
  if (typeof rel !== 'string' || rel === '') throw new Error(`${where}: 경로가 비었습니다`);
  if (rel.startsWith('/') || /^[A-Za-z]:[\\/]/.test(rel)) {
    throw new Error(`${where}: 절대 경로는 못 씁니다 (${rel})`);
  }
  if (URL_LIKE.test(rel)) throw new Error(`${where}: URL은 못 씁니다 (${rel})`);
  const path = joinRel(dirnameOf(docPath), rel);
  if (!path) throw new Error(`${where}: 레포 밖 경로입니다 (${rel})`);
  try {
    return parseDocument(readRequired(ctx, path, 'fixture'));
  } catch (e) {
    throw new Error(`${where}: ${errorMessage(e)}`, { cause: e });
  }
}

function unknownFields(value: Record<string, unknown>, allowed: ReadonlySet<string>): string[] {
  return Object.keys(value).filter((k) => !allowed.has(k));
}

export const rendererScenariosExtractor = genericKind({
  id: 'renderer-scenarios',
  description: '렌더러 시나리오 문서와 그 fixture',
  sources: ['**/scenarios.json'],
  // 테스트 fixture 아래 시나리오가 레포 구조에 섞이지 않게 기본 제외를 건다. 거기 둔 문서를 읽으려면
  // include 옵션으로 글롭을 적는다. include는 node_modules만 빼고 기본 제외를 안 건다
  exclude: DEFAULT_EXCLUDE,
  version: 2,
  read(ctx) {
    const g = new GraphBuilder();
    for (const docPath of selectFiles(ctx, 'include', ['**/node_modules/**'])) {
      const raw = readJson(ctx.source, docPath);
      if (!isRecord(raw) || !Array.isArray(raw['scenarios'])) {
        throw new Error(`${docPath}: scenarios 배열이 없습니다`);
      }
      const extraDoc = unknownFields(raw, DOCUMENT_FIELDS);
      if (extraDoc.length > 0) throw new Error(`${docPath}: 모르는 필드 ${extraDoc.join(', ')}`);
      const doc = g.node('scenarios', [docPath], docPath, { path: docPath }, docPath);
      const seen = new Set<string>();
      for (const s of raw['scenarios']) {
        if (!isRecord(s)) throw new Error(`${docPath}: 시나리오가 객체가 아닙니다`);
        const id = asString(s['id']);
        if (!id || !SCENARIO_ID.test(id)) {
          throw new Error(`${docPath}: 시나리오 ID가 안전하지 않습니다 (${String(s['id'])})`);
        }
        const where = `${docPath} 시나리오 ${id}`;
        if (seen.has(id)) throw new Error(`${where}: ID가 겹칩니다`);
        seen.add(id);
        const extra = unknownFields(s, SCENARIO_FIELDS);
        if (extra.length > 0) throw new Error(`${where}: 모르는 필드 ${extra.join(', ')}`);
        const renderer = asString(s['renderer']);
        if (!renderer || !RENDERER_NAME.test(renderer)) {
          throw new Error(`${where}: renderer 이름이 형식에 안 맞습니다`);
        }
        const attrs: Record<string, JsonValue | undefined> = {
          renderer,
          group: asString(s['group']),
          description: asString(s['description']),
          presentation:
            s['presentation'] === undefined ? undefined : canonicalize(s['presentation']),
        };
        const single = s['extraction'] !== undefined;
        const paired = s['before'] !== undefined || s['after'] !== undefined;
        if (single === paired) {
          throw new Error(`${where}: extraction 하나나 before와 after 한 쌍 중 하나만 줍니다`);
        }
        if (single) {
          const extraction = readScenarioFixture(ctx, docPath, where, s['extraction']);
          Object.assign(attrs, {
            extraction: s['extraction'] as string,
            extractor: extraction.extractor,
            fixture: digest([extraction]),
          });
        } else {
          const before = readScenarioFixture(ctx, docPath, `${where} before`, s['before']);
          const after = readScenarioFixture(ctx, docPath, `${where} after`, s['after']);
          Object.assign(attrs, {
            before: s['before'] as string,
            after: s['after'] as string,
            extractor: after.extractor,
            changes: countChanges(diffStructure(before, after)),
            fixture: digest([before, after]),
          });
        }
        const scenario = g.node(
          'scenario',
          [docPath, id],
          asString(s['title']) ?? id,
          attrs,
          docPath,
        );
        g.edge('contains', doc, scenario);
      }
    }
    return g.toModel();
  },
});

const COMMAND_ID = /^[a-z0-9][a-z0-9._-]*$/;

interface CommandSpec {
  id: string;
  label?: string;
  command: string[];
}

function commandsOf(options: Readonly<Record<string, unknown>>): CommandSpec[] {
  const raw = options['commands'];
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.map((c, i) => {
    if (!isRecord(c)) throw new Error(`commands[${i}]가 객체가 아닙니다`);
    const id = asString(c['id']);
    if (!id || !COMMAND_ID.test(id)) throw new Error(`commands[${i}]의 id가 형식에 안 맞습니다`);
    if (seen.has(id)) throw new Error(`commands의 id가 겹칩니다: ${id}`);
    seen.add(id);
    const argv = c['command'];
    if (!Array.isArray(argv) || argv.length === 0 || !argv.every((a) => typeof a === 'string')) {
      throw new Error(`commands[${i}]의 command는 문자열 배열이어야 합니다`);
    }
    const label = asString(c['label']);
    return { id, command: argv as string[], ...(label ? { label } : {}) };
  });
}

export const commandOutputExtractor = genericKind({
  id: 'command-output',
  description: '이름 붙인 명령의 표준 출력',
  sources: ['**/*'],
  exclude: [],
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'command',
  isConfigured: (o) => Array.isArray(o['commands']) && o['commands'].length > 0,
  toolchainCommand: (o) => commandsOf(o)[0]?.command[0] ?? 'command',
  read(ctx) {
    const g = new GraphBuilder();
    for (const c of commandsOf(ctx.options)) {
      const [cmd, ...args] = c.command;
      const stdout = runTool(ctx, cmd!, args).replace(/\r\n/g, '\n').trimEnd();
      g.node('command', [c.id], c.label ?? c.id, { argv: c.command, output: stdout });
    }
    return g.toModel();
  },
});

export const genericExtractors: Extractor[] = [
  codeStatisticsExtractor,
  commandOutputExtractor,
  rendererScenariosExtractor,
  repositoryMapExtractor,
  scipFileReferencesExtractor,
];
