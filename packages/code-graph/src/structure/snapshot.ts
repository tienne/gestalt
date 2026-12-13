import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { diffStructure, type StructureDiff } from './diff.js';
import type { ExtractionReport } from './report.js';
import { extractAt, type ExtractAtOptions } from './runner.js';
import { emptyDocument, parseDocument, serializeDocument } from './serialize.js';
import type { StructureDocument } from './types.js';
import { errorMessage } from '#core/core/errors.js';

/**
 * 스냅샷 기본 위치. 커밋해서 리뷰에 같이 올리는 파일이라 gitignore 대상인 `.gestalt/` 밖에 둔다
 */
export const DEFAULT_SNAPSHOT_DIR = '.gestalt-structure/snapshots';

export type SnapshotStatus = 'match' | 'changed' | 'unadopted' | 'error' | 'skipped';

export interface SnapshotEntry {
  extractor: string;
  status: SnapshotStatus;
  /** 레포 루트 기준 스냅샷 파일 경로 */
  path: string;
  /** changed일 때 스냅샷 → 지금 구조 */
  diff?: StructureDiff;
  error?: string;
}

export interface SnapshotResult {
  /** check는 changed나 error가 없을 때, adopt와 update는 error가 없을 때 참 */
  ok: boolean;
  entries: SnapshotEntry[];
  report: ExtractionReport;
  /** 이번에 쓴 스냅샷 파일 (레포 루트 기준) */
  written: string[];
  /** 이번에 지운 스냅샷 파일 (레포 루트 기준) */
  removed: string[];
}

export interface SnapshotOptions extends ExtractAtOptions {
  /** 레포 루트 기준 스냅샷 디렉토리. 기본은 DEFAULT_SNAPSHOT_DIR */
  dir?: string;
}

export interface UpdateSnapshotOptions extends SnapshotOptions {
  /**
   * 레지스트리에 있는 추출기 ID 전부. 주면 여기 없는 ID의 스냅샷 파일을 지운다.
   * extractors로 일부만 고른 경우에도 고르지 않은 추출기의 스냅샷은 건드리지 않는다
   */
  knownIds?: readonly string[];
}

function snapshotDir(opts: SnapshotOptions): string {
  return opts.dir ?? DEFAULT_SNAPSHOT_DIR;
}

function relPath(opts: SnapshotOptions, id: string): string {
  return `${snapshotDir(opts)}/${id}.json`;
}

/** 추출기마다 지금 구조. 돌지 않은 추출기(오류, 신뢰 안 됨)는 이유와 함께 낸다 */
interface Current {
  id: string;
  doc?: StructureDocument;
  error?: string;
  skipped?: boolean;
}

async function currentStructure(
  repoRoot: string,
  opts: SnapshotOptions,
): Promise<{ current: Current[]; report: ExtractionReport }> {
  const { documents, report } = await extractAt(repoRoot, opts);
  const docs = new Map(documents.map((d) => [d.extractor, d]));
  const errors = new Map(report.errors.map((e) => [e.id, e.message]));
  const skipped = new Set(report.skipped.map((s) => s.id));
  const current = opts.extractors.map((ex): Current => {
    if (errors.has(ex.id)) return { id: ex.id, error: errors.get(ex.id)! };
    if (skipped.has(ex.id)) return { id: ex.id, skipped: true };
    // sources에 걸린 파일이 없는 추출기는 빈 구조로 본다. 파일을 다 지운 변경도 잡으려는 것이다
    return { id: ex.id, doc: docs.get(ex.id) ?? emptyDocument(ex.id) };
  });
  return { current, report };
}

function writeSnapshot(repoRoot: string, rel: string, doc: StructureDocument): void {
  const abs = resolve(repoRoot, rel);
  mkdirSync(resolve(abs, '..'), { recursive: true });
  writeFileSync(abs, serializeDocument(doc));
}

function readSnapshot(repoRoot: string, rel: string): string | undefined {
  const abs = resolve(repoRoot, rel);
  return existsSync(abs) ? readFileSync(abs, 'utf-8') : undefined;
}

/** 지금 구조를 스냅샷으로 받아들인다. 고른 추출기의 스냅샷을 전부 다시 쓴다 */
export async function adoptSnapshots(
  repoRoot: string,
  opts: SnapshotOptions,
): Promise<SnapshotResult> {
  const { current, report } = await currentStructure(repoRoot, opts);
  const entries: SnapshotEntry[] = [];
  const written: string[] = [];
  for (const c of current) {
    const path = relPath(opts, c.id);
    if (c.error !== undefined)
      entries.push({ extractor: c.id, status: 'error', path, error: c.error });
    else if (c.skipped || !c.doc) entries.push({ extractor: c.id, status: 'skipped', path });
    else {
      writeSnapshot(repoRoot, path, c.doc);
      written.push(path);
      entries.push({ extractor: c.id, status: 'match', path });
    }
  }
  return { ok: entries.every((e) => e.status !== 'error'), entries, report, written, removed: [] };
}

/** 스냅샷과 지금 구조를 바이트로 비교한다. 바뀐 게 있거나 추출이 실패하면 ok가 거짓이다 */
export async function checkSnapshots(
  repoRoot: string,
  opts: SnapshotOptions,
): Promise<SnapshotResult> {
  const { current, report } = await currentStructure(repoRoot, opts);
  const entries = current.map((c) => compareOne(repoRoot, opts, c));
  const ok = entries.every((e) => e.status !== 'changed' && e.status !== 'error');
  return { ok, entries, report, written: [], removed: [] };
}

function compareOne(repoRoot: string, opts: SnapshotOptions, c: Current): SnapshotEntry {
  const path = relPath(opts, c.id);
  if (c.error !== undefined) return { extractor: c.id, status: 'error', path, error: c.error };
  if (c.skipped || !c.doc) return { extractor: c.id, status: 'skipped', path };
  const saved = readSnapshot(repoRoot, path);
  // adopt하지 않은 추출기는 실패로 치지 않는다. 스냅샷을 쓸지는 레포가 고른다
  if (saved === undefined) return { extractor: c.id, status: 'unadopted', path };
  if (saved === serializeDocument(c.doc)) return { extractor: c.id, status: 'match', path };
  let before: StructureDocument | undefined;
  try {
    before = parseDocument(saved);
  } catch (e) {
    return {
      extractor: c.id,
      status: 'changed',
      path,
      error: `스냅샷을 읽지 못했습니다: ${errorMessage(e)}`,
    };
  }
  return { extractor: c.id, status: 'changed', path, diff: diffStructure(before, c.doc) };
}

/**
 * adopt한 스냅샷 중 바뀐 것만 다시 쓴다. adopt하지 않은 추출기는 새로 만들지 않는다.
 * knownIds를 주면 레지스트리에서 빠진 추출기의 스냅샷 파일을 지운다
 */
export async function updateSnapshots(
  repoRoot: string,
  opts: UpdateSnapshotOptions,
): Promise<SnapshotResult> {
  const { current, report } = await currentStructure(repoRoot, opts);
  const entries: SnapshotEntry[] = [];
  const written: string[] = [];
  for (const c of current) {
    const entry = compareOne(repoRoot, opts, c);
    if (entry.status === 'changed' && c.doc) {
      writeSnapshot(repoRoot, entry.path, c.doc);
      written.push(entry.path);
    }
    entries.push(entry);
  }

  const removed: string[] = [];
  const absDir = resolve(repoRoot, snapshotDir(opts));
  if (opts.knownIds && existsSync(absDir)) {
    const known = new Set(opts.knownIds);
    for (const name of readdirSync(absDir).sort()) {
      if (!name.endsWith('.json') || known.has(name.slice(0, -'.json'.length))) continue;
      rmSync(join(absDir, name));
      removed.push(`${snapshotDir(opts)}/${name}`);
    }
  }
  return { ok: entries.every((e) => e.status !== 'error'), entries, report, written, removed };
}
