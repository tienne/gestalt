import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { logger } from '#core/core/logger.js';
import type { GitRunner } from '#engine/harness-review/copy-drift.js';
import { MAX_MATCHED_ROWS, type CodeGraphStore } from './storage.js';
import { extractTickets, koreanTerms } from './ko-text.js';
import type {
  BuildMode,
  CoChangeBuildSummary,
  CoChangeTuning,
  CoChangeLookup,
  CoChangeNeighbor,
  CoChangePair,
  CoChangeResult,
} from './types.js';
import { errorMessage } from '#core/core/errors.js';

/**
 * 한 커밋이 이 개수를 넘게 건드리면 신호에서 뺀다.
 * 릴리즈 커밋이나 일괄 포맷팅이 모든 파일을 서로 연결해버리는 걸 막는다.
 */
export const MAX_FILES_PER_COMMIT = 20;
/** 파일이 하나뿐인 커밋은 페어를 만들 수 없다 */
export const MIN_FILES_PER_COMMIT = 2;
/** 동시 등장이 이 미만인 페어는 우연으로 본다 */
export const MIN_PAIR_COUNT = 3;
export const DEFAULT_MIN_CONFIDENCE = 0.3;
export const DEFAULT_NEIGHBOR_LIMIT = 30;
export const DEFAULT_PAIR_LIMIT = 50;

const SHA_RE = /^[0-9a-f]{40}$/;

export type { GitRunner };

export interface CommitRecord {
  sha: string;
  files: string[];
  /** 제목과 본문. 메시지까지 읽은 로그에서만 있다 */
  message?: string;
  /** `%D` ref 이름. 브랜치 끝 커밋에만 붙는다 */
  refs?: string;
}

/**
 * 커밋 색인 형식 버전. 올리면 다음 증분 수집이 전량 재수집으로 내려가 예전 DB도 색인을 갖는다.
 */
export const COMMIT_TEXT_INDEX_VERSION = '1';
export const COMMIT_TEXT_INDEX_KEY = 'commit_text_index_version';
/** 본문이 긴 커밋 하나가 단어를 다 차지하지 않게 자른다 */
const MAX_MESSAGE_CHARS = 2000;

/**
 * 해시와 파일 목록에 메시지까지 한 번에 받는 형식. 구분자는 메시지에 나올 일이 없는
 * 제어 문자로 둔다. %b는 여러 줄이라 줄 단위로는 파일 목록과 못 가른다.
 */
export const GIT_LOG_FORMAT = '--format=%x1e%H%x1f%D%x1f%s%x1f%b%x1d';

export function parseGitLogWithMessages(raw: string): CommitRecord[] {
  // 구분자가 하나도 없으면 해시와 파일만 있는 옛 형식이다. 주입한 runGit이 옛 형식으로 답해도 페어는 센다
  if (!raw.includes('\x1e')) return parseGitLog(raw);
  const commits: CommitRecord[] = [];
  for (const chunk of raw.split('\x1e')) {
    const end = chunk.indexOf('\x1d');
    if (end < 0) continue;
    const [sha, refs, subject, body] = chunk.slice(0, end).split('\x1f');
    if (!sha || !SHA_RE.test(sha.trim())) continue;
    const files = chunk
      .slice(end + 1)
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    commits.push({
      sha: sha.trim(),
      files,
      message: `${subject ?? ''}\n${body ?? ''}`.trim(),
      refs: refs?.trim() || undefined,
    });
  }
  return commits;
}

export interface CommitTextIndex {
  /** 오래된 커밋부터. 저장할 때 이 순서로 번호를 매겨 최근 커밋을 가린다 */
  commits: { sha: string; terms: string[]; files: string[] }[];
  tickets: { ticket: string; filePath: string; count: number }[];
}

/**
 * 커밋 메시지의 한국어 bigram과 티켓 키를 커밋 단위로 모은다. 파일은 그 커밋이 건드린 것이다.
 *
 * 파일 단위로 bigram을 합치지 않는 이유가 있다. 커밋을 많이 탄 파일은 서로 무관한 커밋
 * 수백 개에서 단어를 다 모아 아무 프롬프트에나 걸린다. 커밋 하나를 문서 하나로 두면
 * "이 프롬프트와 비슷한 말로 고친 커밋"을 먼저 찾고 그 커밋의 파일을 내게 된다.
 *
 * co-change와 같은 상한(MAX_FILES_PER_COMMIT)을 넘는 커밋은 뺀다 — 대량 포맷이나 버전 범프
 * 메시지가 모든 파일에 붙으면 아무 파일이나 걸린다. 파일 하나짜리 커밋은 쓴다. 페어는
 * 못 만들지만 "이 말로 이 파일을 고쳤다"는 가장 깨끗한 신호라서다.
 */
export function buildCommitTextIndex(root: string, commits: CommitRecord[]): CommitTextIndex {
  const out: CommitTextIndex['commits'] = [];
  const tickets = new Map<string, number>();
  // git log는 최신부터 낸다
  for (const c of [...commits].reverse()) {
    const files = [...new Set(c.files)];
    if (files.length === 0 || files.length > MAX_FILES_PER_COMMIT) continue;
    const text = (c.message ?? '').slice(0, MAX_MESSAGE_CHARS);
    const terms = koreanTerms(text);
    const abs = files.map((f) => resolve(root, f));
    if (terms.length > 0) out.push({ sha: c.sha, terms, files: abs });
    for (const k of extractTickets(`${text}\n${c.refs ?? ''}`)) {
      for (const f of abs) {
        const key = `${f}\t${k}`;
        tickets.set(key, (tickets.get(key) ?? 0) + 1);
      }
    }
  }
  return {
    commits: out,
    tickets: [...tickets].map(([key, count]) => {
      const tab = key.indexOf('\t');
      return { ticket: key.slice(tab + 1), filePath: key.slice(0, tab), count };
    }),
  };
}

export interface PairCounts {
  /** 키는 `${a}\t${b}`이고 a < b로 정규화돼 있다 */
  pairs: Map<string, number>;
  solos: Map<string, number>;
  commitsUsed: number;
  commitsScanned: number;
}

/**
 * maxBuffer를 반드시 명시한다. 기본 1MB를 넘으면 ENOBUFS로 출력이 잘린 채
 * 예외가 나는데, 그걸 삼키면 부분 수집이 성공으로 둔갑한다.
 */
function defaultRunGit(root: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.fsmonitor=', '-c', 'core.quotepath=false', ...args], {
    cwd: root,
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}\t${b}` : `${b}\t${a}`;
}

/** `git log --format=%H --name-only --no-merges` 출력을 커밋 단위로 쪼갠다 */
export function parseGitLog(raw: string): CommitRecord[] {
  const commits: CommitRecord[] = [];
  let current: CommitRecord | null = null;

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    if (SHA_RE.test(trimmed)) {
      current = { sha: trimmed, files: [] };
      commits.push(current);
      continue;
    }
    if (current) current.files.push(trimmed);
  }

  return commits;
}

export function countPairs(commits: CommitRecord[]): PairCounts {
  const pairs = new Map<string, number>();
  const solos = new Map<string, number>();
  let commitsUsed = 0;

  for (const commit of commits) {
    const uniq = [...new Set(commit.files)];
    if (uniq.length < MIN_FILES_PER_COMMIT || uniq.length > MAX_FILES_PER_COMMIT) continue;
    commitsUsed++;

    for (const file of uniq) {
      solos.set(file, (solos.get(file) ?? 0) + 1);
    }
    for (let i = 0; i < uniq.length; i++) {
      for (let j = i + 1; j < uniq.length; j++) {
        const key = pairKey(uniq[i]!, uniq[j]!);
        pairs.set(key, (pairs.get(key) ?? 0) + 1);
      }
    }
  }

  return { pairs, solos, commitsUsed, commitsScanned: commits.length };
}

/** 보고 정밀도. 원시 카운트만 저장하므로 언제든 다시 계산할 수 있다 */
export const CONFIDENCE_DECIMALS = 2;
export const LIFT_DECIMALS = 1;

function round(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}

/**
 * confidence는 방향별로 다르므로 큰 쪽을 쓴다.
 * lift 분모는 이긴 방향의 상대 파일이 전체 커밋에서 등장하는 비율이다 —
 * 어디에나 끼는 파일일수록 분모가 커져 점수가 눌린다.
 *
 * 반환 직전에 반올림한다. 이 함수가 두 소비 경로(cochange 응답과 blast-radius
 * rankedFiles)가 만나는 유일한 지점이라 여기서 자르면 양쪽이 같은 값을 본다.
 * 랭킹도 보고된 값 그대로 매겨져 "같아 보이는데 순서가 다른" 자리가 없어진다.
 */
export function scoreNeighbor(
  pairCount: number,
  soloSelf: number,
  soloOther: number,
  commitsUsed: number,
): { confidence: number; lift: number } {
  const confSelf = soloSelf > 0 ? pairCount / soloSelf : 0;
  const confOther = soloOther > 0 ? pairCount / soloOther : 0;
  const confidence = Math.max(confSelf, confOther);

  const counterpartSolo = confSelf >= confOther ? soloOther : soloSelf;
  const expected = commitsUsed > 0 ? counterpartSolo / commitsUsed : 0;
  const lift = expected > 0 ? confidence / expected : 0;

  return {
    confidence: round(confidence, CONFIDENCE_DECIMALS),
    lift: round(lift, LIFT_DECIMALS),
  };
}

/** 랭킹 키. 프로토타입이 검증한 정렬이다 */
export function neighborScore(n: { confidence: number; lift: number }): number {
  return n.confidence * n.lift;
}

/**
 * 점수와 동시등장 다음에 경로를 마지막 열쇠로 둔다. 앞의 둘이 같은 행은 흔한데
 * (카운트가 같으면 점수도 같기 쉽다) 거기서 멈추면 순서가 DB가 돌려준 행
 * 순서에 걸린다. 질의에 `ORDER BY`가 없으므로 그건 보장이 없다.
 */
export function compareNeighbors(
  a: { confidence: number; lift: number; pairCount: number; filePath: string },
  b: { confidence: number; lift: number; pairCount: number; filePath: string },
): number {
  return (
    neighborScore(b) - neighborScore(a) ||
    b.pairCount - a.pairCount ||
    a.filePath.localeCompare(b.filePath)
  );
}

// ─── 수집 ────────────────────────────────────────────────────────

export interface CoChangeSyncOptions {
  mode?: BuildMode;
  runGit?: GitRunner;
}

function isAncestor(
  runGit: GitRunner,
  root: string,
  ancestor: string,
  descendant: string,
): boolean {
  try {
    runGit(root, ['merge-base', '--is-ancestor', ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}

/**
 * git 이력에서 co-change 카운트를 수집해 DB에 병합한다.
 *
 * repoRoot가 레포 최상위가 아니면 아무것도 하지 않는다. 하위 디렉토리를
 * repoRoot로 넘기면 `git log`가 부모 레포의 전체 이력을 돌려주기 때문이다 —
 * 테스트가 `.gestalt-test/<uuid>`를 repoRoot로 쓰는 자리가 정확히 그 경우다.
 *
 * 수집 불가는 예외가 아니라 undefined로 알린다. 호출부는 그래프 빌드를
 * 계속해야 한다. 0건과 미수집도 구분돼야 한다.
 */
export function syncCoChange(
  store: CodeGraphStore,
  repoRoot: string,
  opts: CoChangeSyncOptions = {},
): CoChangeBuildSummary | undefined {
  const root = resolve(repoRoot);
  const runGit = opts.runGit ?? defaultRunGit;
  const mode = opts.mode ?? 'full';

  let toplevel: string;
  try {
    toplevel = runGit(root, ['rev-parse', '--show-toplevel']).trim();
  } catch {
    return undefined;
  }
  if (toplevel.length === 0 || resolve(toplevel) !== root) {
    logger.warn('code_graph.cochange_skipped_not_repo_root', {
      module: 'code-graph/cochange',
      repoRoot: root,
      toplevel,
    });
    return undefined;
  }

  let headSha: string;
  try {
    headSha = runGit(root, ['rev-parse', 'HEAD']).trim();
  } catch {
    return undefined;
  }
  if (!SHA_RE.test(headSha)) return undefined;

  const meta = store.getCoChangeMeta();
  let range: string | null = null;
  // 커밋 색인이 없거나 형식이 바뀐 DB는 증분으로 이어 붙일 기준이 없다. 전량으로 내린다
  const textIndexed = store.getMeta(COMMIT_TEXT_INDEX_KEY) === COMMIT_TEXT_INDEX_VERSION;

  if (mode === 'incremental' && meta && SHA_RE.test(meta.headSha) && textIndexed) {
    if (meta.headSha === headSha) {
      return {
        pairs: store.countCoChangePairs(),
        commitsUsed: meta.commitsUsed,
        commitsScanned: meta.commitsScanned,
        mode: 'incremental',
      };
    }
    if (isAncestor(runGit, root, meta.headSha, headSha)) {
      range = `${meta.headSha}..HEAD`;
    } else {
      // rebase나 amend, shallow clone이면 이전 기준점에 도달할 수 없다.
      // 조용히 넘어가면 카운트가 영영 어긋난 채 남으므로 전량 재수집으로 내린다.
      logger.warn('code_graph.cochange_full_rescan', {
        module: 'code-graph/cochange',
        repoRoot: root,
        reason: 'previous head is unreachable from HEAD',
        previousHead: meta.headSha,
      });
    }
  }

  const args = ['log', GIT_LOG_FORMAT, '--name-only', '--no-merges'];
  if (range) args.push(range);

  let raw: string;
  try {
    raw = runGit(root, args);
  } catch (e) {
    logger.warn('code_graph.cochange_log_failed', {
      module: 'code-graph/cochange',
      repoRoot: root,
      reason: errorMessage(e),
    });
    return undefined;
  }

  const commits = parseGitLogWithMessages(raw);
  const counts = countPairs(commits);
  const text = buildCommitTextIndex(root, commits);

  // git은 repo 상대경로를 내고 cg_nodes는 절대경로를 쓴다. 경계에서 한 번에
  // 절대화하지 않으면 조인이 조용히 0건이 된다.
  const pairs = [...counts.pairs.entries()].map(([key, count]) => {
    const tab = key.indexOf('\t');
    const a = resolve(root, key.slice(0, tab));
    const b = resolve(root, key.slice(tab + 1));
    return a < b ? { fileA: a, fileB: b, count } : { fileA: b, fileB: a, count };
  });
  const solos = [...counts.solos.entries()].map(([rel, count]) => ({
    filePath: resolve(root, rel),
    count,
  }));

  store.mergeCoChange({
    pairs,
    solos,
    meta: {
      headSha,
      commitsUsed: counts.commitsUsed,
      commitsScanned: counts.commitsScanned,
      maxFilesPerCommit: MAX_FILES_PER_COMMIT,
      defaultMinPairCount: MIN_PAIR_COUNT,
    },
    reset: range === null,
    commitText: text.commits,
    tickets: text.tickets,
  });
  store.setMeta(COMMIT_TEXT_INDEX_KEY, COMMIT_TEXT_INDEX_VERSION);

  const merged = store.getCoChangeMeta();
  return {
    pairs: store.countCoChangePairs(),
    commitsUsed: merged?.commitsUsed ?? counts.commitsUsed,
    commitsScanned: merged?.commitsScanned ?? counts.commitsScanned,
    mode: range ? 'incremental' : 'full',
  };
}

// ─── 조회 ────────────────────────────────────────────────────────

export interface CoChangeQueryOptions extends CoChangeTuning {
  target?: string;
  /** 워킹트리 존재 확인. 테스트에서 주입한다 */
  exists?: (filePath: string) => boolean;
  /**
   * 질의 단 절대 천장. 기본값은 `MAX_MATCHED_ROWS`다. 테스트에서 작은 값을
   * 주입해 천장 분기를 찍는다.
   *
   * `CoChangeTuning`에 두지 않은 게 의도다 — 튜닝 면은 MCP 입력으로 그대로
   * 열려 있는데, 안전판을 그 면에 올리면 외부 입력이 안전판을 푸는 자리가 된다.
   */
  maxMatchedRows?: number;
}

function absolutize(root: string, filePath: string): string {
  return filePath.startsWith('/') ? resolve(filePath) : resolve(root, filePath);
}

const NOT_COLLECTED =
  'co-change history has not been collected for this repository — run a code graph build at the repo root';

export interface NeighborScan {
  neighbors: CoChangeNeighbor[];
  /**
   * 질의가 `maxMatchedRows` 천장에 걸렸다. 켜지면 `neighbors`는 임계를
   * 통과한 전부가 아니고 점수 상위라는 보장도 없다 — 천장은 점수가 아니라
   * 행을 읽은 순서로 걸리기 때문이다.
   */
  capped: boolean;
}

/**
 * 임계를 통과한 이웃을 전부 점수순으로 세운다. 점수순으로 세운 뒤 말고는
 * 개수를 자르지 않는 게 요점이다 — 자른 뒤 다시 세우면 무엇이 잘렸는지 셀
 * 수 없다. 목록이 전체 상위의 접두사라는 말도 못 한다.
 *
 * 예외가 절대 천장 하나뿐이고 그건 켜졌다는 사실을 `capped`로 내보낸다.
 * 말없이 자르는 자리는 두지 않는다 — 조용히 자르면 하한이 정확한 수로
 * 둔갑한다.
 */
function neighborsFor(
  store: CodeGraphStore,
  absTarget: string,
  commitsUsed: number,
  minPairCount: number,
  minConfidence: number,
  exists: (filePath: string) => boolean,
  maxMatchedRows: number,
): NeighborScan {
  const soloSelf = store.getCoChangeSolo(absTarget);
  const out: CoChangeNeighbor[] = [];

  // 두 임계는 질의가 건다. 여기서 한 번 더 거르면 같은 규칙이 두 곳에 살아
  // 어긋날 자리가 생긴다. 천장도 질의가 건다 — 여기서 걸면 아래 exists가
  // 이미 다 돈 뒤라 막으려던 stat 팬아웃을 못 막는다.
  const scan = store.getCoChangeNeighbors(
    absTarget,
    minPairCount,
    minConfidence,
    soloSelf,
    maxMatchedRows,
  );
  for (const row of scan.rows) {
    // 삭제되거나 이름이 바뀐 파일은 이력에만 남는다. 수집이 아니라 조회에서
    // 거른다 — 수집에서 빼면 그 시절 solo 카운트가 깎여 confidence가 부푼다.
    if (!exists(row.other)) continue;
    const { confidence, lift } = scoreNeighbor(row.pairCount, soloSelf, row.soloOther, commitsUsed);
    out.push({ filePath: row.other, pairCount: row.pairCount, confidence, lift });
  }

  out.sort(compareNeighbors);
  return { neighbors: out, capped: scan.capped };
}

/**
 * 같은 파일이 여러 seed의 이웃으로 거듭 나온다. 감싸지 않으면 그때마다
 * 동기 stat이 한 번씩 더 돈다.
 */
function memoizeExists(exists: (filePath: string) => boolean): (filePath: string) => boolean {
  const cache = new Map<string, boolean>();
  return (filePath) => {
    const hit = cache.get(filePath);
    if (hit !== undefined) return hit;
    const value = exists(filePath);
    cache.set(filePath, value);
    return value;
  };
}

export function queryCoChange(
  store: CodeGraphStore,
  repoRoot: string,
  opts: CoChangeQueryOptions = {},
): CoChangeResult {
  const root = resolve(repoRoot);
  const exists = memoizeExists(opts.exists ?? existsSync);
  const minPairCount = opts.minPairCount ?? MIN_PAIR_COUNT;
  const minConfidence = opts.minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  const maxMatchedRows = opts.maxMatchedRows ?? MAX_MATCHED_ROWS;

  const meta = store.getCoChangeMeta();
  const pairsInDb = store.countCoChangePairs();

  if (!meta) {
    return {
      target: opts.target,
      neighbors: [],
      pairs: [],
      commitsUsed: 0,
      commitsScanned: 0,
      pairsInDb,
      totalMatched: 0,
      truncated: false,
      matchedCapped: false,
      available: false,
      reason: NOT_COLLECTED,
    };
  }

  if (opts.target) {
    const absTarget = absolutize(root, opts.target);
    const neighborLimit = opts.limit ?? DEFAULT_NEIGHBOR_LIMIT;
    const scan = neighborsFor(
      store,
      absTarget,
      meta.commitsUsed,
      minPairCount,
      minConfidence,
      exists,
      maxMatchedRows,
    );
    const matched = scan.neighbors;
    const neighbors = matched.slice(0, neighborLimit);

    let reason: string | undefined;
    if (neighbors.length === 0 && pairsInDb > 0) {
      // 이력은 있는데 이 파일만 안 걸린 것과 경로 표기가 어긋난 것은 다르다.
      // 둘 다 여기로 오므로 진단 단서를 남긴다.
      reason =
        `no co-change neighbors for ${absTarget} (${pairsInDb} pair(s) in db). ` +
        `The file may have no shared history, or the path may not match the stored absolute paths.`;
      logger.warn('code_graph.cochange_no_neighbors', {
        module: 'code-graph/cochange',
        repoRoot: root,
        target: absTarget,
        pairsInDb,
      });
    }

    return {
      target: absTarget,
      neighbors,
      pairs: [],
      commitsUsed: meta.commitsUsed,
      commitsScanned: meta.commitsScanned,
      pairsInDb,
      totalMatched: matched.length,
      truncated: matched.length > neighbors.length,
      matchedCapped: scan.capped,
      available: true,
      reason,
    };
  }

  const limit = opts.limit ?? DEFAULT_PAIR_LIMIT;
  const scored: CoChangePair[] = [];
  const scan = store.getCoChangePairs(minPairCount, minConfidence, maxMatchedRows);
  for (const row of scan.rows) {
    if (!exists(row.fileA) || !exists(row.fileB)) continue;
    const { confidence, lift } = scoreNeighbor(
      row.pairCount,
      row.soloA,
      row.soloB,
      meta.commitsUsed,
    );
    scored.push({
      fileA: row.fileA,
      fileB: row.fileB,
      pairCount: row.pairCount,
      confidence,
      lift,
    });
  }
  scored.sort((a, b) =>
    compareNeighbors(
      { ...a, filePath: `${a.fileA}\t${a.fileB}` },
      { ...b, filePath: `${b.fileA}\t${b.fileB}` },
    ),
  );

  const pairs = scored.slice(0, limit);

  return {
    neighbors: [],
    pairs,
    commitsUsed: meta.commitsUsed,
    commitsScanned: meta.commitsScanned,
    pairsInDb,
    totalMatched: scored.length,
    truncated: scored.length > pairs.length,
    matchedCapped: scan.capped,
    available: true,
    reason:
      scored.length === 0 && pairsInDb > 0
        ? `no pair passed the thresholds (minPairCount=${minPairCount}, minConfidence=${minConfidence}) out of ${pairsInDb} pair(s) in db`
        : undefined,
  };
}

/**
 * 여러 seed 파일의 이웃을 하나로 합친다. blast-radius가 쓰는 진입점이다.
 * 같은 파일이 여러 seed에 걸리면 점수가 높은 쪽을 남긴다. 합친 목록은
 * `opts.limit`(기본 `DEFAULT_NEIGHBOR_LIMIT`)까지만 돌려준다. 잘렸으면
 * `truncated`로 알린다 — 목록만 보면 그게 전부인 줄 안다.
 *
 * 자르는 자리가 여기 하나뿐이라 돌려준 목록은 임계를 통과한 전체의 상위
 * 접두사다. `totalMatched`도 하한이 아니라 정확한 수다. 단 seed 중 하나라도
 * 질의 천장에 걸리면(`matchedCapped`) 둘 다 성립하지 않는다.
 */
export function buildCoChangeLookup(
  store: CodeGraphStore,
  repoRoot: string,
  seeds: string[],
  opts: CoChangeQueryOptions = {},
): CoChangeLookup {
  const root = resolve(repoRoot);
  // seed 하나가 아니라 seed 전부에 걸쳐 메모이즈한다. 같은 파일이 여러 seed의
  // 이웃으로 거듭 나오는 게 흔한 경우라 seed 안에서만 캐시하면 거의 못 줄인다.
  const exists = memoizeExists(opts.exists ?? existsSync);
  const minPairCount = opts.minPairCount ?? MIN_PAIR_COUNT;
  const minConfidence = opts.minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  const limit = opts.limit ?? DEFAULT_NEIGHBOR_LIMIT;
  const maxMatchedRows = opts.maxMatchedRows ?? MAX_MATCHED_ROWS;

  const meta = store.getCoChangeMeta();
  const pairsInDb = store.countCoChangePairs();

  if (!meta) {
    return {
      available: false,
      reason: NOT_COLLECTED,
      pairsInDb,
      neighbors: [],
      totalMatched: 0,
      truncated: false,
      matchedCapped: false,
    };
  }

  const seedSet = new Set(seeds.map((s) => absolutize(root, s)));
  const best = new Map<string, CoChangeNeighbor>();
  // 천장은 seed마다 따로 걸린다. 하나라도 걸리면 합친 목록도 전부가 아니므로
  // 여기서 OR로 모은다.
  let matchedCapped = false;

  for (const seed of seedSet) {
    const scan = neighborsFor(
      store,
      seed,
      meta.commitsUsed,
      minPairCount,
      minConfidence,
      exists,
      maxMatchedRows,
    );
    if (scan.capped) matchedCapped = true;
    for (const n of scan.neighbors) {
      if (seedSet.has(n.filePath)) continue;
      const prev = best.get(n.filePath);
      if (!prev || neighborScore(n) > neighborScore(prev)) best.set(n.filePath, n);
    }
  }

  // seed마다 임계를 통과한 이웃이 전부 들어오므로 여기서 자르지 않으면
  // seed 개수만큼 부풀어 rankedFiles가 import 신호를 밀어낸다.
  const ranked = [...best.values()].sort(compareNeighbors);
  const neighbors = ranked.slice(0, limit);

  let reason: string | undefined;
  if (neighbors.length === 0 && pairsInDb > 0) {
    reason =
      `no co-change neighbors for the ${seedSet.size} seed file(s) (${pairsInDb} pair(s) in db). ` +
      `Either they share no history, or their paths do not match the stored absolute paths.`;
    logger.warn('code_graph.cochange_no_neighbors', {
      module: 'code-graph/cochange',
      repoRoot: root,
      seeds: seedSet.size,
      pairsInDb,
    });
  }

  return {
    available: true,
    reason,
    pairsInDb,
    neighbors,
    totalMatched: ranked.length,
    truncated: ranked.length > neighbors.length,
    matchedCapped,
  };
}
