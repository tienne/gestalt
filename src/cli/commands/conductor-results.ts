import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { loadConfig } from '#core/core/config.js';
import { EventStore } from '#core/events/store.js';
import { findAvailablePort } from '#core/utils/port-finder.js';
import {
  getOrderDetail,
  listOrders,
  loadResults,
  parseSince,
  readRefBody,
  resolveOrderId,
  searchResults,
  type ClassifiedRef,
  type FileBody,
  type LoadedResults,
  type ResultFilters,
} from '#conductor/conductor/results.js';
import { archiveLocation } from '#conductor/conductor/archive.js';
import { resolveStateDir } from '#conductor/conductor/state-dir.js';
import { ORDER_STATUSES } from '#conductor/conductor/types.js';
import { terminalBody, terminalText } from '#conductor/conductor/terminal-text.js';
import { ConductorWebServer, DEFAULT_BROWSE_PORT } from '#conductor/conductor-web/server.js';
import { dbStamp, type ReviewRoundsReader } from '#conductor/conductor/stage-sources.js';
import type { ShipRound } from '#design-system/ui/blick/stage-canvas.js';
import { PullRequestRepository } from '#local-pr/local-pr/repository.js';
import { DEFAULT_BLICK_PORT } from '#viewer/blick/server.js';
import { processScope } from './conductor.js';
import { linkPortOf, movedPortNotice, portOf } from './port-flags.js';

/**
 * `gestalt conductor results`와 `browse` — 컨덕터 결과를 찾아보는 읽기 전용 명령.
 * 저장소에 아무것도 쓰지 않으니 tick 잠금을 잡지 않고 언제 불러도 된다.
 */

export interface ResultsCommonOptions {
  stateDir?: string;
  json?: boolean;
}

export interface ResultsFilterOptions extends ResultsCommonOptions {
  repo?: string;
  status?: string;
  since?: string;
  limit?: string;
}

const KIND_LABEL: Record<ClassifiedRef['kind'], string> = {
  file: '파일',
  dir: '디렉토리',
  url: '링크',
  outside: '바깥',
  missing: '없음',
  unsupported: '형식',
  reference: '참조',
};

function load(opts: ResultsCommonOptions): LoadedResults {
  const config = loadConfig().conductor;
  return loadResults({
    stateDir: resolveStateDir(opts.stateDir, config, processScope().env),
    repoPaths: config.repoPaths,
  });
}

function filtersOf(opts: ResultsFilterOptions): ResultFilters {
  if (opts.status && !(ORDER_STATUSES as readonly string[]).includes(opts.status)) {
    throw new Error(`--status는 ${ORDER_STATUSES.join(', ')} 중 하나예요: ${opts.status}`);
  }
  if (opts.since) parseSince(opts.since);
  return {
    ...(opts.repo ? { repo: opts.repo } : {}),
    ...(opts.status ? { status: opts.status } : {}),
    ...(opts.since ? { since: opts.since } : {}),
  };
}

function limitOf(v: string | undefined, fallback: number): number {
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--limit는 1 이상의 정수여야 해요: ${v}`);
  return n;
}

/** 한 줄 칸. 개행까지 공백으로 접는다 */
function cell(text: string): string {
  return terminalText(text).replace(/\s*\n\s*/g, ' ');
}

/** 로컬 시각 `YYYY-MM-DD HH:mm` */
function stamp(iso: string | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return cell(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function kb(size: number | undefined): string {
  if (size === undefined) return '';
  return size < 1024 ? `${size}B` : `${Math.round(size / 1024)}KB`;
}

function print(v: unknown): void {
  console.log(JSON.stringify(v, null, 2));
}

function run(body: () => void): void {
  try {
    body();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}

export function conductorResultsListCommand(opts: ResultsFilterOptions): void {
  run(() => {
    const filters = filtersOf(opts);
    const limit = limitOf(opts.limit, 30);
    const results = load(opts);
    const { total, orders } = listOrders(results, filters);
    const shown = orders.slice(0, limit);
    if (opts.json) return print({ total, orders: shown });
    if (total === 0) return console.log('맞는 주문이 없어요');
    console.log(`주문 ${total}개 중 ${shown.length}개 (최근 갱신순)`);
    const repoWidth = Math.max(...shown.map((o) => cell(o.repo).length));
    for (const o of shown) {
      console.log(
        [
          o.id,
          o.status.padEnd(12),
          cell(o.repo).padEnd(repoWidth),
          stamp(o.updatedAt).slice(0, 10),
          `보고 ${o.reportCount}`.padEnd(6),
          `참조 ${o.refCount}`.padEnd(6),
          cell(o.title),
        ].join('  '),
      );
    }
  });
}

export interface ResultsSearchOptions extends ResultsFilterOptions {
  /** commander가 `--no-body`를 body: false로 준다 */
  body?: boolean;
}

export function conductorResultsSearchCommand(query: string, opts: ResultsSearchOptions): void {
  run(() => {
    if (!query.trim()) throw new Error('찾을 말을 적어 주세요');
    const filters = filtersOf(opts);
    const limit = limitOf(opts.limit, 20);
    const results = load(opts);
    const found = searchResults(results, query, { ...filters, body: opts.body !== false, limit });
    if (opts.json) return print(found);
    // 0건이어도 큰 파일 뒷부분엔 있을 수 있어 0건 안내보다 먼저 알린다
    if (found.partialFiles) console.log('큰 파일은 앞부분만 찾았어요');
    if (found.total === 0) return console.log(`"${cell(found.query)}"에 맞는 결과가 없어요`);
    const count =
      found.total > found.hits.length
        ? `전체 ${found.total}건 중 ${found.hits.length}건만 보여요`
        : `${found.total}건`;
    console.log(`"${cell(found.query)}" 결과 ${count}`);
    let lastHead = '';
    for (const h of found.hits) {
      const head = h.orderId
        ? `${h.orderId}  ${cell(h.repo ?? '')}  ${cell(h.title)}`
        : `주문 없음  ${cell(h.where)}`;
      if (head !== lastHead) {
        console.log('');
        console.log(head);
        lastHead = head;
      }
      const where =
        h.source === 'title'
          ? '제목'
          : h.source === 'summary'
            ? `요약 #${h.reportIndex}`
            : `${cell(h.where)}${h.line ? `:${h.line}` : ''}`;
      const more = h.moreInFile ? `  (이 파일에 ${h.moreInFile}건 더)` : '';
      console.log(`  ${stamp(h.at)}  ${where}${more}`);
      console.log(`    ${cell(h.excerpt)}`);
    }
  });
}

export interface ResultsShowOptions extends ResultsCommonOptions {
  report?: string;
  /** commander가 `--no-body`를 body: false로 준다 */
  body?: boolean;
}

export function conductorResultsShowCommand(id: string, opts: ResultsShowOptions): void {
  run(() => {
    const results = load(opts);
    const resolved = resolveOrderId(results, id);
    if (!resolved.ok) {
      if (resolved.reason === 'removed') throw new Error(`지운 주문이에요: ${id}`);
      if (resolved.reason === 'archived') {
        const where = archiveLocation(results.stateDir, resolved.month, id);
        throw new Error(
          where.status === 'deleted'
            ? `보관한 주문인데 archive/${resolved.month} 보관소가 지워졌어요(archive prune): ${id}`
            : `보관한 주문이에요: ${where.path}에서 찾아 주세요`,
        );
      }
      if (resolved.reason === 'ambiguous') {
        const list = resolved.candidates.slice(0, 10).join(', ');
        const rest =
          resolved.candidates.length > 10 ? ` 외 ${resolved.candidates.length - 10}개` : '';
        throw new Error(`${id}로 시작하는 주문이 여럿이에요: ${list}${rest}`);
      }
      throw new Error(`모르는 주문이에요: ${id}`);
    }
    const detail = getOrderDetail(results, resolved.id)!;
    let reportNo: number | undefined;
    if (opts.report !== undefined) {
      reportNo = Number(opts.report);
      if (!Number.isInteger(reportNo) || reportNo < 1 || reportNo > detail.reports.length) {
        throw new Error(`--report는 1부터 ${detail.reports.length} 사이여야 해요: ${opts.report}`);
      }
    }
    const reports =
      reportNo === undefined ? detail.reports : detail.reports.filter((r) => r.index === reportNo);
    const citedRefs = new Set(reports.flatMap((r) => r.refs));
    const refs =
      reportNo === undefined ? detail.refs : detail.refs.filter((r) => citedRefs.has(r.ref));
    const withBody = opts.body !== false;
    const bodies = new Map<number, FileBody | null>();
    if (withBody) {
      for (const r of refs)
        if (r.kind === 'file') bodies.set(r.index, readRefBody(results, resolved.id, r));
    }
    const related = reportNo === undefined ? detail.related : [];

    if (opts.json) {
      return print({
        order: detail.order,
        workers: detail.workers,
        reports,
        gates: detail.gates,
        bypasses: detail.bypasses,
        refs: refs.map((r) => ({
          ...r,
          ...(bodies.get(r.index) ? { body: bodies.get(r.index) } : {}),
        })),
        related,
      });
    }

    const o = detail.order;
    console.log(`${o.id}  ${cell(o.title)}`);
    console.log(`  레포: ${cell(o.repo)}  상태: ${o.status}  범위: ${o.scope}`);
    console.log(`  지라: ${o.issueKey ?? '없음'}  PR: ${o.prRef ? cell(o.prRef) : '없음'}`);
    console.log(`  생성: ${stamp(o.createdAt)}  갱신: ${stamp(o.updatedAt)}`);

    console.log('');
    console.log(
      reportNo === undefined
        ? `보고 이력 (${detail.reports.length}건)`
        : `보고 #${reportNo} (전체 ${detail.reports.length}건 중)`,
    );
    if (reports.length === 0) console.log('  없음');
    for (const r of reports) {
      const extra = [r.skill, r.prRef ? `PR ${cell(r.prRef)}` : undefined]
        .filter(Boolean)
        .join('  ');
      console.log(
        `  #${r.index}  ${stamp(r.at)}  ${r.workerId}  ${r.status}${extra ? `  ${extra}` : ''}`,
      );
      console.log(`    ${terminalText(r.summary)}`);
      if (r.need) console.log(`    필요: ${r.need.kind}  ${terminalText(r.need.detail)}`);
    }

    if (reportNo === undefined && detail.gates.length > 0) {
      console.log('');
      console.log(`사람 확인 (${detail.gates.length})`);
      for (const g of detail.gates) {
        console.log(
          `  ${g.id}  ${g.type}  ${g.status}${g.decision ? `  ${g.decision}` : ''}  ${stamp(g.openedAt)}`,
        );
        console.log(`    ${terminalText(g.reason)}`);
        if (g.answer) console.log(`    답: ${terminalText(g.answer)}`);
      }
    }
    if (reportNo === undefined && detail.bypasses.length > 0) {
      console.log('');
      console.log(`bypass (${detail.bypasses.length})`);
      for (const b of detail.bypasses) {
        console.log(`  ${stamp(b.at)}  ${b.need}${b.step ? `/${b.step}` : ''}  ${cell(b.action)}`);
      }
    }

    console.log('');
    console.log(`참조 (${refs.length})`);
    if (refs.length === 0) console.log('  없음');
    for (const r of refs) {
      const size = r.size !== undefined ? `  ${kb(r.size)}` : '';
      const note = r.kind === 'outside' ? '  (허용 범위 밖이라 본문을 안 읽어요)' : '';
      console.log(`  [${r.index}] ${KIND_LABEL[r.kind]}  ${cell(r.display)}${size}${note}`);
      for (const e of r.entries ?? []) console.log(`        ${cell(e.name)}  ${kb(e.size)}`);
      if (r.entriesTotal !== undefined && r.entriesTotal > (r.entries?.length ?? 0)) {
        console.log(`        (파일 ${r.entriesTotal}개 중 ${r.entries?.length ?? 0}개만 보여요)`);
      }
    }

    if (related.length > 0) {
      console.log('');
      console.log(
        `관련 파일 (${related.length})  이름에 이 주문 id가 있는 저장소 파일이에요. 본문은 browse에서 읽어요`,
      );
      for (const f of related) console.log(`  ${cell(f.rel)}  ${kb(f.size)}`);
    }

    if (!withBody) return;
    for (const r of refs) {
      const b = bodies.get(r.index);
      if (b) printBody(`[${r.index}] ${cell(r.display)}`, b);
    }
  });
}

function printBody(title: string, body: FileBody): void {
  console.log('');
  console.log(`── ${title} ──`);
  if (body.truncated) {
    console.log(
      `(파일이 커서 앞 ${kb(Buffer.byteLength(body.text))}만 보여요. 전체 ${kb(body.size)})`,
    );
  }
  console.log(terminalBody(body.text).replace(/\n+$/, ''));
}

export interface BrowseOptions {
  stateDir?: string;
  port?: string;
  /** commander가 `--no-open`을 open: false로 준다 */
  open?: boolean;
  /** 주면 서버를 띄우지 않고 이 경로에 HTML 한 장을 쓴다. port와 open은 안 쓴다 */
  out?: string;
  /** 실행 카드의 세션 링크가 갈 Blick 포트 */
  blickPort?: string;
}

/**
 * git을 띄우지 않고 파일만 읽어 공용 git 디렉토리를 찾는다. 못 찾으면 null이다.
 * 화면 서버는 프로세스를 띄우지 않아서 reviewsDbPath의 rev-parse 대신 이걸 쓴다.
 * 루트에서 위로 올라가며 .git을 찾고 파일이면 gitdir을 따라간 뒤 commondir이 있으면 한 번 더 따라간다.
 * 루트가 없으면(지운 워커 워크트리) 위로 올라가지 않는다. 올라가면 상관없는 바깥 레포의 db를 잡는다.
 * commondir이 있으면 워크트리 자리라 gitdir이 공용 디렉토리의 worktrees 아래일 때만 믿는다.
 * commondir이 없는 .git 파일(서브모듈, --separate-git-dir)은 rev-parse처럼 gitdir을 그대로 쓴다.
 * worktreeOnly는 워커가 고칠 수 있는 워크트리를 루트로 받을 때 켠다. 믿는 조건은 worktreeGit에 있다
 */
export function commonGitDir(root: string, opts: { worktreeOnly?: boolean } = {}): string | null {
  if (opts.worktreeOnly === true) return worktreeGit(root)?.common ?? null;
  try {
    let dir = resolve(root);
    if (!existsSync(dir)) return null;
    for (;;) {
      const dotGit = join(dir, '.git');
      const st = statSync(dotGit, { throwIfNoEntry: false });
      if (st?.isDirectory()) return realpathSync(dotGit);
      if (st?.isFile()) return commonOfGitFile(dotGit);
      const parent = dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  } catch {
    return null;
  }
}

/**
 * .git 파일이 가리키는 gitdir과 공용 git 디렉토리. commondir이 없으면 common이 null이다.
 * commondir이 있는데 gitdir이 공용 디렉토리의 worktrees 밖이면 위조로 보고 통째로 null이다.
 * 두 경우를 같은 null로 뭉치면 commondir을 위조한 .git을 gitdir 그대로 믿게 된다
 */
function readGitFile(dotGit: string): { gitdir: string; common: string | null } | null {
  const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'));
  if (!m) return null;
  const gitdir = realpathSync(resolve(dirname(dotGit), m[1]!.trim()));
  const commondir = join(gitdir, 'commondir');
  if (!existsSync(commondir)) return { gitdir, common: null };
  const common = realpathSync(resolve(gitdir, readFileSync(commondir, 'utf8').trim()));
  return gitdir.startsWith(join(common, 'worktrees') + sep) ? { gitdir, common } : null;
}

function commonOfGitFile(dotGit: string): string | null {
  const g = readGitFile(dotGit);
  return g ? (g.common ?? g.gitdir) : null;
}

/**
 * 워커 워크트리 루트의 gitdir과 공용 git 디렉토리. 워커가 .git 파일 하나로 다른 레포의 reviews.db를
 * 가리키지 못하게 아래를 다 만족할 때만 돌려준다.
 * 루트 바로 아래 .git이 심링크가 아닌 일반 파일이다. 심링크를 따라가면 다른 레포 워크트리의 .git 파일을
 * 제 것처럼 쓰게 된다. gitdir 아래에 commondir과 gitdir(역참조) 파일이 있고 gitdir이 공용 디렉토리의
 * worktrees 아래다. 역참조가 이 루트 자리의 .git을 가리킨다
 */
function worktreeGit(root: string): { gitdir: string; common: string } | null {
  try {
    const dir = resolve(root);
    const dotGit = join(dir, '.git');
    if (!lstatSync(dotGit, { throwIfNoEntry: false })?.isFile()) return null;
    const g = readGitFile(dotGit);
    if (!g?.common) return null;
    const back = join(g.gitdir, 'gitdir');
    if (!existsSync(back)) return null;
    const target = realpathSync(resolve(g.gitdir, readFileSync(back, 'utf8').trim()));
    // git은 역참조에 실경로를 적는다. 루트를 /tmp 같은 링크 경로로 받아도 맞도록 루트 쪽도 실경로로 바꾼다
    return target === join(realpathSync(dir), '.git')
      ? { gitdir: g.gitdir, common: g.common }
      : null;
  } catch {
    return null;
  }
}

/**
 * worktreeGit 결과를 다시 써도 되는지 가르는 값. 루트의 .git과 gitdir 아래 commondir, 역참조 파일 중
 * 하나라도 사라지거나 바뀌면 달라진다. .git을 심링크로 바꿔도 lstat의 inode가 달라져 다시 계산한다
 */
function worktreeKey(root: string, gitdir: string): string | null {
  const parts: string[] = [];
  try {
    for (const [file, follow] of [
      [join(root, '.git'), false],
      [join(gitdir, 'commondir'), true],
      [join(gitdir, 'gitdir'), true],
    ] as const) {
      const st = follow
        ? statSync(file, { throwIfNoEntry: false })
        : lstatSync(file, { throwIfNoEntry: false });
      if (!st) return null;
      parts.push(`${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`);
    }
  } catch {
    return null;
  }
  return parts.join('|');
}

/** 로컬 PR의 reviews.db 경로. local-pr의 reviewsDbPath와 같은 자리를 git 없이 구한다 */
function reviewsDbAt(common: string): string {
  return join(common, '..', '.gestalt', 'reviews.db');
}

/**
 * ship 카드에 실을 리뷰 라운드를 로컬 PR의 reviews.db에서 읽는다. db는 읽기 전용으로 열고 없으면 만들지 않는다.
 * 같은 브랜치로 로컬 PR을 여러 번 올렸으면 가장 늦게 바뀐 것을 쓴다.
 * db 하나를 한 번 읽으면 브랜치별 라운드를 다 모아 두고 db 스탬프가 바뀔 때만 다시 읽는다.
 * trustedRoots(설정의 repoPaths)에 없는 루트는 워커 워크트리로 보고 worktreeGit의 조건을 만족할 때만 찾는다
 */
export function localPrReviewRounds(trustedRoots: readonly string[]): ReviewRoundsReader {
  const trusted = new Set(trustedRoots.map((r) => resolve(r)));
  // 워커 워크트리는 폴링마다 파일 여러 개를 다시 읽어야 해서 결과를 기억해 둔다. null은 기억하지 않는다.
  // git worktree add 도중에 읽어 null이 나와도 다음 폴링에서 다시 찾게 하려는 것이다
  const worktreeDbs = new Map<string, { key: string; gitdir: string; db: string }>();
  const worktreeDbOf = (root: string): string | null => {
    const hit = worktreeDbs.get(root);
    if (hit && worktreeKey(root, hit.gitdir) === hit.key) return hit.db;
    worktreeDbs.delete(root);
    const first = worktreeGit(root);
    if (!first) return null;
    // 키를 구하려면 gitdir이 있어야 해서 검증부터 한다. 그사이 키가 보는 파일이 바뀌면 키는 검증하지 않은
    // 상태를 가리킨다. 그래서 키를 구한 뒤 한 번 더 검증하고 두 결과가 같을 때만 기억한다
    const key = worktreeKey(root, first.gitdir);
    const wt = worktreeGit(root);
    if (!wt) return null;
    const db = reviewsDbAt(wt.common);
    if (key && wt.gitdir === first.gitdir && wt.common === first.common) {
      worktreeDbs.set(root, { key, gitdir: wt.gitdir, db });
    }
    return db;
  };
  const dbOf = (root: string): string | null => {
    const r = resolve(root);
    if (!trusted.has(r)) return worktreeDbOf(r);
    const common = commonGitDir(r);
    return common ? reviewsDbAt(common) : null;
  };
  const cache = new Map<string, { stamp: string; byBranch: Map<string, ShipRound[]> }>();
  const warned = new Set<string>();
  const read = (db: string): Map<string, ShipRound[]> | null => {
    const stamp = dbStamp(db);
    const hit = cache.get(db);
    if (hit?.stamp === stamp) return hit.byBranch;
    let store: EventStore | undefined;
    try {
      store = new EventStore(db, { readOnly: true });
      const latest = new Map<string, ReturnType<PullRequestRepository['reconstructAll']>[number]>();
      for (const p of new PullRequestRepository(store).reconstructAll()) {
        if (!p.headRef) continue;
        const prev = latest.get(p.headRef);
        if (!prev || p.updatedAt > prev.updatedAt) latest.set(p.headRef, p);
      }
      const byBranch = new Map<string, ShipRound[]>();
      for (const [branch, pr] of latest) {
        byBranch.set(
          branch,
          pr.rounds.map((r) => ({ round: r.number, verdict: r.verdict, comments: r.commentCount })),
        );
      }
      cache.set(db, { stamp, byBranch });
      return byBranch;
    } catch (e) {
      // 다른 프로세스가 쓰는 중이거나 스키마가 달라 못 읽으면 화면은 그 자리를 '모름'으로 그린다.
      // 실패는 기억하지 않고 다음에 다시 읽는다. 사유는 같은 db마다 한 번만 남긴다
      cache.delete(db);
      if (!warned.has(db)) {
        warned.add(db);
        console.error(
          `리뷰 기록을 못 읽었어요 (${db}): ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      return null;
    } finally {
      store?.close();
    }
  };
  return {
    stamp(root) {
      const db = dbOf(root);
      return db ? dbStamp(db) : '-';
    },
    rounds(root, branch): ShipRound[] | null {
      const db = dbOf(root);
      if (!db || !existsSync(db)) return null;
      return read(db)?.get(branch) ?? null;
    },
  };
}

function browseServer(opts: BrowseOptions, blickBase?: string): ConductorWebServer {
  const all = loadConfig();
  const config = all.conductor;
  return new ConductorWebServer({
    stateDir: resolveStateDir(opts.stateDir, config, processScope().env),
    repoPaths: config.repoPaths,
    eventsDb: all.dbPath,
    reviewRounds: localPrReviewRounds(Object.values(config.repoPaths)),
    ...(blickBase ? { blickBase } : {}),
  });
}

/** browse 서버를 띄우고 주소와 포트 안내를 찍는다. 끝낼 때까지 기다리는 일은 부르는 쪽이 한다 */
export async function serveBrowse(
  opts: BrowseOptions,
): Promise<{ server: ConductorWebServer; url: string }> {
  const requested = portOf('--port', opts.port);
  const blickPort = linkPortOf('--blick-port', opts.blickPort) ?? DEFAULT_BLICK_PORT;
  const server = browseServer(opts, `http://127.0.0.1:${blickPort}/`);
  const port = requested === 0 ? 0 : await findAvailablePort(requested ?? DEFAULT_BROWSE_PORT);
  await server.start(port);
  const actual = server.port ?? port;
  const url = `http://127.0.0.1:${actual}`;
  console.log(`컨덕터 결과 뷰어: ${url}`);
  const moved = movedPortNotice(
    requested,
    actual,
    DEFAULT_BROWSE_PORT,
    "Blick의 '주문 보기' 링크가 여기로 오게 하려면 컨덕터 포트를 넘겨서",
    `gestalt blick --conductor-port ${actual}`,
  );
  if (moved) console.error(moved);
  return { server, url };
}

export async function conductorBrowseCommand(opts: BrowseOptions): Promise<void> {
  if (opts.out !== undefined) return browseOut(opts, opts.out);
  let url: string;
  try {
    ({ url } = await serveBrowse(opts));
  } catch (e) {
    console.error(`결과 뷰어를 못 띄웠어요: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
  console.log('Ctrl+C로 멈춰요.');
  if (opts.open !== false) await openUrl(url);
  // 서버의 SIGINT 핸들러가 프로세스를 끝낼 때까지 살려 둔다
  await new Promise<void>(() => {});
}

// 저장소를 다 읽고 그린 뒤에 파일을 쓴다. 읽다가 실패하면 출력 자리에 아무것도 안 남는다
function browseOut(opts: BrowseOptions, file: string): void {
  // stdout에는 뽑은 경로 한 줄만 남긴다. 부르는 쪽이 그 줄을 받아 쓴다
  if (opts.port !== undefined)
    console.error('--out에는 --port를 쓰지 않아요. 무시하고 파일만 뽑아요.');
  // 파일에는 실행 카드의 Blick 링크를 싣지 않아서 Blick 포트가 쓰일 자리가 없다
  if (opts.blickPort !== undefined)
    console.error('--out에는 --blick-port를 쓰지 않아요. 무시하고 파일만 뽑아요.');
  try {
    const out = resolve(file);
    const html = browseServer(opts).snapshot();
    mkdirSync(dirname(out), { recursive: true });
    writeSnapshotFile(out, html);
    console.log(out);
  } catch (e) {
    console.error(`결과 파일을 못 뽑았어요: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

// 상태 저장소 경로와 워커 보고가 실린 파일이라 남이 미리 걸어 둔 링크를 따라 다른 자리를 덮지 않는다.
// 같은 디렉토리에 새 이름으로 만든 뒤 옮겨서 쓰다 끊겨도 반쯤 쓴 파일이 출력 자리에 남지 않는다
function writeSnapshotFile(out: string, html: string): void {
  if (lstatSync(out, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`출력 경로가 심링크라 쓰지 않아요: ${out}`);
  }
  const tmp = `${out}.${process.pid}.${randomUUID()}.tmp`;
  // wx로 못 열었으면 이 호출이 만든 파일이 아니라 지우지 않는다
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, html, 'utf8');
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, out);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      // 정리가 실패해도 처음 난 오류를 알린다
    }
    throw e;
  }
}

async function openUrl(url: string): Promise<void> {
  try {
    const { default: open } = await import('open');
    await open(url);
  } catch (err) {
    console.error(`브라우저를 못 열었어요. 주소를 직접 열어 주세요: ${(err as Error).message}`);
  }
}
