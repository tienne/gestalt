import type { BookmarkStore, NewBookmark, StructureBookmark } from './bookmarks.js';
import { countChanges } from './diff.js';
import { resolveCommit, runGit } from './repo-source.js';
import type { CompareResult } from './runner.js';

/**
 * 커밋 범위를 한 커밋씩 첫 부모와 비교해 구조를 많이 바꾼 커밋부터 세운다.
 * "이 구간에서 구조가 어디서 크게 바뀌었나"를 찾는 용도라 머지 커밋도 첫 부모 기준으로 본다.
 * 비교는 바뀐 파일이 sources에 걸린 추출기만 돌고 부모 쪽 결과는 캐시를 다시 쓰므로
 * 커밋 수만큼 전체 추출을 하지는 않는다
 */

export const DEFAULT_SWEEP_LIMIT = 200;

export interface SweepCommit {
  sha: string;
  /** 비교한 첫 부모 */
  parent: string;
  subject: string;
  /** 바뀐 항목과 관계 수의 합 */
  changes: number;
  /** 추출기별 변경 수. 0인 추출기는 뺀다 */
  byExtractor: Record<string, number>;
  /** 이 커밋 비교에서 오류가 난 추출기. 오류 난 추출기는 변경 수에서 빠진다 */
  errors: string[];
}

export interface SweepResult {
  base: string;
  head: string;
  /** 변경 수 내림차순. 같으면 오래된 커밋이 먼저다 */
  commits: SweepCommit[];
  /** 범위 안 커밋 수 */
  total: number;
  /** limit에 걸려 안 본 오래된 커밋 수 */
  omitted: number;
  /** 부모가 없어 비교하지 못한 루트 커밋 */
  rootCommits: string[];
}

export interface SweepOptions {
  base: string;
  head?: string;
  /** 최근 커밋부터 이만큼만 본다 */
  limit?: number;
}

interface LoggedCommit {
  sha: string;
  parent?: string;
  subject: string;
}

/** base..head 범위의 커밋을 오래된 순으로 */
function listCommits(repoRoot: string, base: string, head: string): LoggedCommit[] {
  const out = runGit(repoRoot, [
    'log',
    '--reverse',
    '--format=%H%x00%P%x00%s%x1e',
    `${base}..${head}`,
  ]);
  const commits: LoggedCommit[] = [];
  for (const record of out.split('\x1e')) {
    const line = record.replace(/^\n/, '');
    if (!line) continue;
    const [sha, parents, subject] = line.split('\x00');
    const parent = parents?.split(' ').filter(Boolean)[0];
    commits.push({ sha: sha!, subject: subject ?? '', ...(parent ? { parent } : {}) });
  }
  return commits;
}

export async function sweepCommits(
  repoRoot: string,
  opts: SweepOptions,
  compare: (base: string, head: string) => Promise<CompareResult>,
): Promise<SweepResult> {
  const base = resolveCommit(repoRoot, opts.base);
  const head = resolveCommit(repoRoot, opts.head ?? 'HEAD');
  const limit = Math.max(1, opts.limit ?? DEFAULT_SWEEP_LIMIT);
  const all = listCommits(repoRoot, base, head);
  const picked = all.slice(Math.max(0, all.length - limit));
  const commits: (SweepCommit & { order: number })[] = [];
  const rootCommits: string[] = [];
  for (const [order, c] of picked.entries()) {
    if (!c.parent) {
      rootCommits.push(c.sha);
      continue;
    }
    const result = await compare(c.parent, c.sha);
    const byExtractor: Record<string, number> = {};
    let changes = 0;
    for (const diff of result.diffs) {
      const n = countChanges(diff);
      if (n === 0) continue;
      byExtractor[diff.extractor] = n;
      changes += n;
    }
    const errors = [...result.base.report.errors, ...result.head.report.errors].map((e) => e.id);
    commits.push({
      sha: c.sha,
      parent: c.parent,
      subject: c.subject,
      changes,
      byExtractor,
      errors: [...new Set(errors)].sort(),
      order,
    });
  }
  commits.sort((a, b) => b.changes - a.changes || a.order - b.order);
  return {
    base,
    head,
    commits: commits.map(({ order: _order, ...rest }) => rest),
    total: all.length,
    omitted: all.length - picked.length,
    rootCommits,
  };
}

/**
 * 변경이 큰 커밋 top개를 북마크 후보로 바꾼다. 북마크는 추출기 하나를 그리므로 그 커밋에서 가장 많이 바뀐 추출기를 고른다.
 * 같으면 ID가 앞선 추출기다. 변경이 0인 커밋은 뺀다
 */
export function sweepBookmarks(result: SweepResult, top: number, prefix = 'sweep'): NewBookmark[] {
  const out: NewBookmark[] = [];
  for (const c of result.commits) {
    if (out.length >= top) break;
    const best = Object.entries(c.byExtractor)
      .filter(([, n]) => n > 0)
      .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : Number(a > b)))[0];
    if (!best) continue;
    out.push({
      name: `${prefix}-${c.sha.slice(0, 7)}`,
      base: c.parent,
      head: c.sha,
      extractor: best[0],
      note: c.subject,
    });
  }
  return out;
}

export interface SavedSweepBookmarks {
  saved: StructureBookmark[];
  /** 같은 이름이 이미 있어 건너뛴 북마크 이름 */
  existing: string[];
}

/** 후보를 저장한다. 같은 이름이 있으면 덮지 않고 건너뛴다 */
export function saveSweepBookmarks(
  store: BookmarkStore,
  marks: readonly NewBookmark[],
  now?: Date,
): SavedSweepBookmarks {
  const saved: StructureBookmark[] = [];
  const existing: string[] = [];
  for (const m of marks) {
    if (store.get(m.name)) existing.push(m.name);
    else saved.push(store.save(m, now ? { now } : {}));
  }
  return { saved, existing };
}
