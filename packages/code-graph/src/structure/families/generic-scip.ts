import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExtractorContext } from '../extractor.js';
import { compareCodeUnits } from '../serialize.js';
import { joinRel } from '../extractors/shared.js';
import { optionString, optionStrings, requireToolchain, runTool } from './define.js';
import { GraphBuilder, genericKind, type GraphModel } from './graph-model.js';

/**
 * scip-file-references. SCIP 색인(protobuf)을 읽어 파일 사이 참조를 낸다. 색인을 미리 만들어
 * 두면(index) 파일만 읽는다. 색인기를 돌리면(indexer) 신뢰가 있어야 돈다
 */

/** 색인 파일 상한. 큰 모노레포 색인도 이 안에 든다 */
const MAX_INDEX_BYTES = 512 * 1024 * 1024;
/** 관계 하나에 남기는 기호 수 */
const MAX_SYMBOLS = 50;
/** 색인기 기본 제한 시간 */
const INDEXER_TIMEOUT_MS = 180_000;
const SYMBOL_ROLE_DEFINITION = 1;

const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LENGTH = 2;
const WIRE_FIXED32 = 5;

interface Field {
  field: number;
  wire: number;
  /** varint 값 */
  value?: number;
  /** 길이 구분 값의 바이트 */
  bytes?: Uint8Array;
}

/** protobuf 메시지 하나를 필드 목록으로 읽는다. SCIP에 쓰는 wire 형식만 다룬다 */
export function readFields(buf: Uint8Array): Field[] {
  const out: Field[] = [];
  let pos = 0;
  const varint = (): number => {
    let result = 0;
    let mul = 1;
    for (;;) {
      if (pos >= buf.length) throw new Error('SCIP 색인이 중간에 끊겼습니다');
      const b = buf[pos++]!;
      result += (b & 0x7f) * mul;
      if (b < 0x80) return result;
      mul *= 0x80;
    }
  };
  while (pos < buf.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (wire === WIRE_VARINT) {
      out.push({ field, wire, value: varint() });
    } else if (wire === WIRE_LENGTH) {
      const len = varint();
      if (pos + len > buf.length) throw new Error('SCIP 색인이 중간에 끊겼습니다');
      out.push({ field, wire, bytes: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wire === WIRE_FIXED64) {
      pos += 8;
    } else if (wire === WIRE_FIXED32) {
      pos += 4;
    } else {
      throw new Error(`SCIP 색인에 모르는 wire 형식이 있습니다: ${wire}`);
    }
  }
  return out;
}

const decoder = new TextDecoder();

export interface ScipOccurrence {
  symbol: string;
  definition: boolean;
}

export interface ScipDocument {
  relativePath: string;
  occurrences: ScipOccurrence[];
}

/** Index.documents(2) → Document.relative_path(1), occurrences(2) → Occurrence.symbol(2), symbol_roles(3) */
export function decodeScipIndex(buf: Uint8Array): ScipDocument[] {
  const docs: ScipDocument[] = [];
  for (const f of readFields(buf)) {
    if (f.field !== 2 || !f.bytes) continue;
    const doc: ScipDocument = { relativePath: '', occurrences: [] };
    for (const df of readFields(f.bytes)) {
      if (df.field === 1 && df.bytes) doc.relativePath = decoder.decode(df.bytes);
      if (df.field !== 2 || !df.bytes) continue;
      let symbol = '';
      let roles = 0;
      for (const occ of readFields(df.bytes)) {
        if (occ.field === 2 && occ.bytes) symbol = decoder.decode(occ.bytes);
        if (occ.field === 3 && occ.value !== undefined) roles = occ.value;
      }
      if (symbol !== '') {
        doc.occurrences.push({ symbol, definition: (roles & SYMBOL_ROLE_DEFINITION) !== 0 });
      }
    }
    docs.push(doc);
  }
  return docs;
}

/**
 * 기호 문자열에서 패키지 버전을 뗀다. `<scheme> <manager> <name> <version> <descriptors>` 꼴이라
 * 네 번째 칸을 지운다. 의존성 버전만 올린 변경이 그래프를 흔들지 않게 한다
 */
export function stripSymbolVersion(symbol: string): string {
  if (symbol.startsWith('local ')) return symbol;
  const parts = symbol.split(' ');
  if (parts.length < 5) return symbol;
  return [...parts.slice(0, 3), ...parts.slice(4)].join(' ');
}

/** 레포 안 바이너리 파일. 작업 트리면 디스크에서, 커밋이면 git에서 읽는다 */
function readBinary(ctx: ExtractorContext, path: string): Uint8Array {
  const { root, commit } = ctx.source;
  if (!root) throw new Error(`레포 경로를 몰라 SCIP 색인을 읽지 못했습니다: ${path}`);
  if (commit) {
    try {
      return execFileSync('git', ['show', `${commit}:${path}`], {
        cwd: root,
        maxBuffer: MAX_INDEX_BYTES,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      throw new Error(`SCIP 색인이 ${commit.slice(0, 12)} 커밋에 없습니다: ${path}`);
    }
  }
  const abs = join(root, path);
  if (!existsSync(abs)) throw new Error(`SCIP 색인이 없습니다: ${path}`);
  return readFileSync(abs);
}

/** 색인기를 돌려 색인을 받는다. `{output}`은 레포 밖 임시 경로로 바꾼다 */
function runIndexer(ctx: ExtractorContext, argv: readonly string[], root: string): Uint8Array {
  const [command, ...args] = argv;
  if (!command) throw new Error('indexer가 비었습니다');
  const cwd = join(requireToolchain(ctx).workdir(), root);
  const dir = mkdtempSync(join(tmpdir(), 'gestalt-scip-'));
  try {
    const output = join(dir, 'index.scip');
    const placed = args.some((a) => a.includes('{output}'));
    runTool(
      ctx,
      command,
      args.map((a) => a.replaceAll('{output}', output)),
      { cwd, timeoutMs: INDEXER_TIMEOUT_MS },
    );
    const path = placed ? output : join(cwd, 'index.scip');
    if (!existsSync(path)) throw new Error(`색인기가 색인을 쓰지 않았습니다: ${path}`);
    return readFileSync(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function scipToGraph(
  docs: readonly ScipDocument[],
  root: string,
  known: ReadonlySet<string>,
): GraphModel {
  const g = new GraphBuilder();
  const pathOf = (rel: string): string => {
    const p = joinRel(root, rel);
    if (!p) throw new Error(`SCIP 문서 경로가 레포 밖을 가리킵니다: ${rel}`);
    if (!known.has(p)) {
      throw new Error(`SCIP 색인이 이 시점에 없는 파일을 가리킵니다(낡은 색인): ${p}`);
    }
    return p;
  };
  const definedIn = new Map<string, string>();
  const files = docs.map((d) => ({ path: pathOf(d.relativePath), doc: d }));
  for (const { path, doc } of files) {
    for (const o of doc.occurrences) {
      if (o.definition && !o.symbol.startsWith('local ') && !definedIn.has(o.symbol)) {
        definedIn.set(o.symbol, path);
      }
    }
  }
  const pairs = new Map<string, { from: string; to: string; refs: number; symbols: Set<string> }>();
  for (const { path, doc } of files) {
    for (const o of doc.occurrences) {
      if (o.definition) continue;
      const target = definedIn.get(o.symbol);
      if (!target || target === path) continue;
      const key = `${path}\n${target}`;
      let pair = pairs.get(key);
      if (!pair) {
        pair = { from: path, to: target, refs: 0, symbols: new Set() };
        pairs.set(key, pair);
      }
      pair.refs++;
      pair.symbols.add(stripSymbolVersion(o.symbol));
    }
  }
  for (const pair of pairs.values()) {
    const from = g.node('file', [pair.from], pair.from, { path: pair.from }, pair.from);
    const to = g.node('file', [pair.to], pair.to, { path: pair.to }, pair.to);
    const symbols = [...pair.symbols].sort(compareCodeUnits);
    g.edge('references', from, to, {
      references: pair.refs,
      symbolCount: symbols.length,
      symbols: symbols.slice(0, MAX_SYMBOLS),
    });
  }
  return g.toModel();
}

export const scipFileReferencesExtractor = genericKind({
  id: 'scip-file-references',
  description: 'SCIP 색인의 파일 사이 참조',
  sources: ['**/*'],
  exclude: [],
  version: 1,
  riskTier: 'toolchain',
  toolchain: 'scip',
  outputOption: 'index',
  isConfigured: (o) => typeof o['index'] === 'string' || Array.isArray(o['indexer']),
  toolchainCommand: (o) => {
    const argv = o['indexer'];
    return Array.isArray(argv) && typeof argv[0] === 'string' ? argv[0] : 'scip';
  },
  read(ctx) {
    const root = optionString(ctx, 'root', '.')!;
    const index = optionString(ctx, 'index');
    const indexer = optionStrings(ctx, 'indexer');
    if (index && indexer) throw new Error('index와 indexer는 하나만 줍니다');
    let buf: Uint8Array;
    if (index) buf = readBinary(ctx, index.replace(/^\.\//, ''));
    else if (indexer) buf = runIndexer(ctx, indexer, root);
    else throw new Error('index나 indexer가 필요합니다');
    return scipToGraph(decodeScipIndex(buf), root, new Set(ctx.source.listFiles()));
  },
});
