/**
 * GitHub 코드 검색 결과를 레포의 `.gestalt/`에 잠깐 남겨 둔다.
 *
 * 코드 검색은 분당 10회라 질의가 많으면 한 번 부를 때 다 못 보내고 멈춘다. 결과를 안 남기면 한도가
 * 다시 찬 뒤에 불러도 처음 질의부터 다시 보내서 매번 같은 자리에서 멈춘다. 받아 둔 질의는 다시 안
 * 보내고 남은 질의부터 보내려고 둔다.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from '#core/core/json-file.js';
import { log } from '#core/core/log.js';
import type { GithubSearchHit } from './github-backend.js';

export const SEARCH_CACHE_PATH = join('.gestalt', 'harness-refs-search-cache.json');
/** 다른 레포 기본 브랜치의 검색 결과라 오래 두면 그사이 바뀐 걸 놓친다 */
export const SEARCH_CACHE_TTL_MS = 60 * 60 * 1000;
const SEARCH_CACHE_VERSION = 1;

interface CacheEntry {
  /** 조직 이름은 대소문자를 안 가리므로 소문자로 둔다 */
  owner: string;
  query: string;
  hits: GithubSearchHit[];
  fetchedAt: number;
}

function cacheKey(owner: string, query: string): string {
  return `${owner.toLowerCase()}\u0000${query}`;
}

function makeEntry(owner: string, query: string, hits: GithubSearchHit[], fetchedAt: number) {
  return { owner: owner.toLowerCase(), query, hits, fetchedAt } satisfies CacheEntry;
}

function isHit(v: unknown): v is GithubSearchHit {
  if (typeof v !== 'object' || v === null) return false;
  const h = v as Record<string, unknown>;
  return (
    typeof h.repo === 'string' &&
    typeof h.path === 'string' &&
    Array.isArray(h.fragments) &&
    h.fragments.every((f) => typeof f === 'string')
  );
}

export class CodeSearchResultCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly ttlMs: number;
  /** 수집이 테스트 시각을 받으면 만료도 그 시각을 따라야 해서 시계를 생성자에서 받아 둔다 */
  private readonly now: () => number;

  constructor(ttlMs = SEARCH_CACHE_TTL_MS, now: () => number = Date.now) {
    this.ttlMs = ttlMs;
    this.now = now;
  }

  private fresh(entry: CacheEntry, now: number): boolean {
    return entry.fetchedAt <= now && now - entry.fetchedAt < this.ttlMs;
  }

  get(owner: string, query: string): GithubSearchHit[] | null {
    const entry = this.entries.get(cacheKey(owner, query));
    return entry && this.fresh(entry, this.now()) ? entry.hits : null;
  }

  set(owner: string, query: string, hits: GithubSearchHit[]): void {
    this.entries.set(cacheKey(owner, query), makeEntry(owner, query, hits, this.now()));
  }

  /** 파일이 없거나 깨졌으면 빈 캐시를 돌려준다. 캐시 때문에 리뷰를 멈추지 않는다 */
  static load(
    repoRoot: string,
    now: () => number = Date.now,
    ttlMs = SEARCH_CACHE_TTL_MS,
  ): CodeSearchResultCache {
    const cache = new CodeSearchResultCache(ttlMs, now);
    const at = now();
    const abs = join(repoRoot, SEARCH_CACHE_PATH);
    if (!existsSync(abs)) return cache;
    let json: { version?: unknown; entries?: unknown };
    try {
      json = JSON.parse(readFileSync(abs, 'utf-8')) as typeof json;
    } catch (e) {
      log('[harness-review] 코드 검색 결과 캐시를 못 읽어 비우고 시작한다:', e);
      return cache;
    }
    if (json.version !== SEARCH_CACHE_VERSION || !Array.isArray(json.entries)) return cache;
    for (const raw of json.entries as unknown[]) {
      if (typeof raw !== 'object' || raw === null) continue;
      const e = raw as Record<string, unknown>;
      if (typeof e.owner !== 'string' || typeof e.query !== 'string') continue;
      if (typeof e.fetchedAt !== 'number' || !Array.isArray(e.hits) || !e.hits.every(isHit)) {
        continue;
      }
      const entry = makeEntry(e.owner, e.query, e.hits, e.fetchedAt);
      if (cache.fresh(entry, at)) cache.entries.set(cacheKey(e.owner, e.query), entry);
    }
    return cache;
  }

  /**
   * 만료된 결과는 버리고 쓴다. 비공개 레포의 코드 조각이 섞일 수 있어 본인만 읽게 두고 워크트리 여럿이
   * 같이 써도 반쯤 쓰인 파일이 남지 않게 갈아 끼운다
   */
  save(repoRoot: string): void {
    const at = this.now();
    const entries = [...this.entries.values()].filter((entry) => this.fresh(entry, at));
    const body = { version: SEARCH_CACHE_VERSION, entries };
    writeJsonAtomic(join(repoRoot, SEARCH_CACHE_PATH), body, { mode: 0o600, indent: 0 });
  }
}
