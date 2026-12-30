import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import {
  DEFAULT_VIEWER_PORT,
  HTML_TYPE,
  JSON_TYPE,
  TEXT_TYPE as TEXT,
  createLocalServer,
  listenLocal,
  logLocalServerErrors,
  safeDecode,
  rejectLocalRequest,
  sendLocal as send,
  sendNoContent,
} from '#core/utils/local-server.js';
import { findRepoPath } from '#core/utils/repo-paths.js';
import { homedir } from 'node:os';
import { extname } from 'node:path';
import { renderDetailTemplate } from '#design-system/ui/blick/render-detail.js';
import { buildCsp, cspNonce } from '#design-system/ui/csp.js';
import { tildify } from '#engine/agent-sync/paths.js';
import { activityDir, workerInfoPath } from '../conductor/activity.js';
import {
  decisionSourcePaths,
  readOpenDecisions,
  workerPlaces,
  type OpenDecisions,
} from '../conductor/decisions.js';
import { renderMarkdown } from '../conductor/results-markdown.js';
import {
  BodyCache,
  getOrderDetail,
  listOrders,
  loadResults,
  parseSince,
  readRefBody,
  readResultFile,
  searchResults,
  type FileBody,
  type LoadedResults,
  type LoadOptions,
  type ResultFile,
  type ResultFilters,
} from '../conductor/results.js';
import {
  dbStamp,
  readStageSessions,
  type ReviewRoundsReader,
  type StageSessions,
} from '../conductor/stage-sources.js';
import { statKey, storeStamp } from '../conductor/store.js';
import { orderWork, workSummaryPath, type WorkReaderCache } from '../conductor/work-log.js';
import { ORDER_STATUSES, type Order, type Worker } from '../conductor/types.js';
import { detailHashes, renderOrderDetail } from './detail.js';
import { renderBrowsePage, renderBrowseSnapshot } from './html.js';
import { renderOrderList } from './list.js';
import { OrderPlaces } from './places.js';
import { buildOrderStage, stageSessionKey, type OrderStageView } from './stage.js';
import { errorMessage } from '#core/core/errors.js';

/** 단계 캔버스가 읽는 로컬 db의 스탬프. reviews는 reviews.db를 찾은 레포 경로별이다 */
interface Sources {
  db: string;
  reviews: Record<string, string>;
  all: string;
}

/** 비워 두면 여기서부터 빈 포트를 찾는다. Blick과 같은 포트다 */
export const DEFAULT_BROWSE_PORT = DEFAULT_VIEWER_PORT;

const ORDER_PATH = /^\/api\/orders\/([^/]+)$/;
const REF_PATH = /^\/api\/orders\/([^/]+)\/refs\/(\d{1,4})$/;
const WORK_PATH = /^\/api\/orders\/([^/]+)\/work$/;
/**
 * 주문 탭의 갱신 경로. 세션 탭과 한 서버에 붙어서 이름에 order-를 단다.
 * /api/orders/:id와 안 겹치게 orders 아래에 두지 않는다
 */
export const ORDER_VIEW_PATH = '/api/order-view';
export const ORDER_DETAIL_PATH = '/api/order-detail/';
export const ORDER_STAGE_PATH = '/api/order-stage/';
// 합치기 전 browse의 경로. 옛 오르카 플러그인이 무대 갱신에 쓰므로 주문 뜻 그대로 계속 답한다
const LEGACY_VIEW_PATH = '/api/view';
const LEGACY_DETAIL_PATH = '/api/detail/';
const LEGACY_STAGE_PATH = '/api/stage/';
/** 웹 검색 결과 상한. 화면이 한 번에 그릴 만큼만 보낸다 */
const SEARCH_LIMIT = 200;
/** 저장소가 계속 바뀌는 동안 목록을 다시 그리는 최소 간격. 워커가 몰려 쓸 때 요청마다 다시 모으지 않는다 */
const DEFAULT_MIN_FOLD_MS = 500;
/** 그려 둔 상세 조각을 들고 있는 개수. 넘으면 가장 오래 안 쓴 것부터 버린다 */
const DETAIL_CACHE_MAX = 64;

/** 주문별로 해시가 같은 동안만 다시 쓰는 조각. 최근에 쓴 것부터 DETAIL_CACHE_MAX개까지 남긴다 */
class HashedCache {
  private readonly map = new Map<string, { hash: string; value: string }>();

  has(id: string): boolean {
    return this.map.has(id);
  }

  keys(): IterableIterator<string> {
    return this.map.keys();
  }

  /**
   * 해시가 같으면 남긴 조각을, 다르면 make로 새로 만들어 남긴다.
   * make가 undefined를 돌려주면 전에 남긴 조각도 버려 has()가 false가 된다.
   * 그러면 그 주문의 상세 해시는 events.db 전체 스탬프를 따른다. 주문이 쓰는 세션으로 좁히지 않는다
   */
  getOrMake(
    id: string,
    hash: string,
    make: (hash: string) => string | undefined,
  ): string | undefined {
    const hit = this.map.get(id);
    // 지웠다 다시 넣어 Map의 넣은 순서를 최근에 쓴 순서로 맞춘다
    this.map.delete(id);
    if (hit?.hash === hash) {
      this.map.set(id, hit);
      return hit.value;
    }
    const value = make(hash);
    if (value === undefined) return undefined;
    this.map.set(id, { hash, value });
    if (this.map.size > DETAIL_CACHE_MAX) this.map.delete(this.map.keys().next().value!);
    return value;
  }
}
class BadRequest extends Error {}

export interface WebServerOptions extends LoadOptions {
  /** 트랜스크립트를 찾을 projects 폴더. 테스트만 넘기고 평소엔 CLAUDE_CONFIG_DIR와 ~/.claude 아래를 본다 */
  transcriptRoots?: string[];
  /** 목록을 다시 그리는 최소 간격(ms). 테스트만 넘긴다 */
  minFoldMs?: number;
  /** 단계 캔버스가 질문 답변과 실행 세션을 읽는 events.db. 비우면 그 칸을 '모름'으로 그린다 */
  eventsDb?: string;
  /** 레포의 로컬 PR 리뷰 라운드를 읽는 자리. conductor는 local-pr를 못 불러서 앱이 넣어 준다 */
  reviewRounds?: ReviewRoundsReader;
  /**
   * 상세 조각에서 실행 카드의 세션 링크가 갈 세션 탭 주소. 빈 문자열이면 같은 페이지의 `#s/<id>`로 걸고
   * 안 넘기면 링크 없이 세션 id만 적는다
   */
  blickBase?: string;
  /**
   * 단계 캔버스 JSON(/api/stage)의 세션 링크 주소. 오르카 터미널은 http 주소만 열어서 이 서버의 절대 주소를 넘긴다.
   * 안 넘기면 blickBase를 쓴다
   */
  stageBlickBase?: string;
}

/** 합친 서버가 주문 탭을 그릴 때 받는 것. 목록 조각과 그때의 스탬프 */
export interface OrderListView {
  stamp: string;
  list: string;
}

/** 파일 한 장에 싣는 주문 탭. 상태 저장소 경로는 홈 아래면 ~로 줄였다 */
export interface OrderSnapshotParts {
  stateDir: string;
  list: string;
  details: string[];
}

/** 마지막으로 저장소를 읽어 모은 화면. 스탬프가 그대로면 /api/view가 204만 돌려준다 */
interface Folded {
  stamp: string;
  results: LoadedResults;
  list: string;
  hashes: Record<string, string>;
  /** /api/view 응답 본문. 목록 조각과 주문별 상세 해시만 싣는다 */
  json: string;
}

const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('base64url');

/**
 * 컨덕터 결과를 브라우저에서 읽는 HTTP 서버. 읽기 전용이고 127.0.0.1에만 붙는다.
 *
 * 보안 규칙은 Blick 서버와 같다. 다른 점은 파일 본문을 내준다는 것이다.
 * 요청이 경로를 정하면 인증 없는 이 서버가 이 머신의 아무 파일이나 읽어 주는 도구가 되니
 * 경로는 받지 않는다. 주문 id와 refs 번호, 수집 때 발급한 파일 키로만 고른다.
 *
 * 화면 갱신은 Blick 방식이다. 화면이 1초마다 스탬프를 들고 /api/view를 묻는다. 스탬프가 같으면 204만 돌려준다.
 * 바뀌었으면 목록 조각과 주문별 상세 해시만 보내고 상세는 화면이 열 때와 해시가 바뀔 때만 /api/detail로 따로 받아 간다.
 * 스탬프가 보는 자리는 stamp()에 적었다.
 *
 * snapshot()은 포트를 열지 않고 같은 목록과 상세를 파일 한 장으로 그린다(`browse --out`).
 *
 * 저장소는 base.json과 segment 목록, events.jsonl 중 하나가 바뀌었을 때만 다시 읽는다. 파일 본문은 경로와 mtime, 크기로 캐시해
 * 이벤트 없이 파일만 바뀌어도 다음 요청에서 새로 읽는다.
 *
 * Routes (/api/view, /api/detail/, /api/stage/는 합치기 전 이름으로 order-가 붙은 경로와 같다):
 *   GET /                              → 단일 페이지 (목록 조각과 스탬프를 싣는다)
 *   GET /api/order-view?since=<스탬프> → 스탬프가 같으면 204, 다르면 목록 조각과 상세 해시
 *   GET /api/order-detail/:id          → 주문 상세 조각 (template, text/plain)
 *   GET /api/order-stage/:id           → 주문 단계 캔버스 모델과 상세 해시 JSON (오르카 터미널 상세가 자기 렌더러로 그린다)
 *   GET /api/orders                → 주문 목록 JSON (repo, status, since, issue, q)
 *   GET /api/orders/:id            → 주문 상세 JSON
 *   GET /api/orders/:id/refs/:i    → refs i번째 본문 (디렉토리면 ?entry=n)
 *   GET /api/orders/:id/work       → 워커 작업 내용 (재개 회차별 tool 타임라인, assistant 글, todo, 파일)
 *   GET /api/search?q=             → 검색 (repo, status, since, issue, body=0)
 *   GET /api/unlinked              → 주문 없는 파일 목록
 *   GET /api/file?id=<키>          → 저장소 파일 본문
 */
export class ConductorWebServer {
  private server: Server | null = null;
  private sigintHandler: (() => void) | null = null;
  private cache: { results: LoadedResults; stamp: string } | null = null;
  // 저장소가 바뀔 때마다 결과를 다시 로드해도 이미 읽은 본문은 다시 읽지 않는다
  private readonly bodies = new BodyCache();
  private readonly readers: WorkReaderCache = new Map();
  private readonly readerMisses = new Map<string, number>();
  private folded: Folded | null = null;
  private foldedAt = 0;
  private foldCount = 0;
  private readonly details = new HashedCache();
  private readonly stages = new HashedCache();
  private sessions: { stamp: string; value: StageSessions | null } | null = null;
  private places: { results: LoadedResults; value: OrderPlaces } | null = null;
  private sessionKeys: {
    results: LoadedResults;
    stamp: string;
    byOrder: Map<string, string>;
  } | null = null;

  private stageBase: string | undefined;

  constructor(private readonly opts: WebServerOptions) {
    this.stageBase = opts.stageBlickBase;
  }

  /** 단계 캔버스 JSON의 세션 링크 주소를 바꾼다. 합친 서버는 포트가 붙은 뒤에야 주소를 알아서 그때 부른다 */
  setStageBlickBase(url: string): void {
    this.stageBase = url;
  }

  /** 시작 전에 저장소를 한 번 읽어 목록을 모은다. 저장소가 없으면 여기서 던져 서버를 안 띄운다 */
  async start(port: number): Promise<void> {
    this.view();
    const server = createLocalServer('conductor-web', (req, res) => this.handleRequest(req, res));
    await listenLocal(server, port);
    this.server = server;
    logLocalServerErrors(server, 'conductor-web');
    this.registerSigintHandler();
  }

  /** 지금 목록 조각과 스탬프. 저장소를 못 읽으면 던진다 */
  listView(): OrderListView {
    const v = this.view();
    return { stamp: v.stamp, list: v.list };
  }

  stop(): Promise<void> {
    this.removeSigintHandler();
    return new Promise((resolve, reject) => {
      if (!this.server) return resolve();
      // 화면이 1초마다 묻느라 keep-alive 연결이 늘 열려 있다. 끊지 않으면 close가 연결이 닫힐 때까지 안 끝난다
      this.server.closeAllConnections();
      this.server.close((err) => {
        if (err) return reject(err);
        this.server = null;
        resolve();
      });
    });
  }

  get port(): number | undefined {
    const addr = this.server?.address();
    return addr && typeof addr === 'object' ? addr.port : undefined;
  }

  /** 목록을 다시 모은 횟수. 테스트가 204 경로에서 다시 모으지 않는지 본다 */
  get folds(): number {
    return this.foldCount;
  }

  private results(): LoadedResults {
    const stamp = storeStamp(this.opts.stateDir);
    if (this.cache?.stamp === stamp) return this.cache.results;
    const results = loadResults({ ...this.opts, bodies: this.bodies });
    this.cache = { results, stamp };
    return results;
  }

  /**
   * 화면에 보이는 것이 바뀌었는지 가르는 값. 다음 넷의 mtime과 크기, inode를 본다.
   * - 저장소(base.json, segment, events.jsonl). 주문과 사람 확인, 워커 보고가 여기 있다
   * - 활동 디렉토리. 워커 활동 정보와 끝난 워커 요약을 원자적 rename으로 갈아 끼워서 하나라도 바뀌면 디렉토리 시각이 바뀐다
   * - 답을 기다리는 결정의 대기 목록. 컨덕터 저장소 밖(GESTALT_HOME 아래)의 파일이라 저장소 스탬프로는 바뀐 걸 모른다
   * - 작업 내용 탭을 연 워커의 트랜스크립트. 도는 워커는 저장소를 안 건드리고 트랜스크립트만 자란다
   * refs 본문과 주문 없는 파일은 안 본다. 본문은 열 때 mtime으로 새로 읽는다. 파일 목록은 저장소가 바뀔 때 다시 모은다
   */
  private stamp(sources: Sources): string {
    const dir = this.opts.stateDir;
    const transcripts = [...this.readers.entries()]
      .map(([id, s]) => `${id}=${statKey(s.cursor.file)}`)
      .sort()
      .join(',');
    const decisions = decisionSourcePaths().map(statKey).join(',');
    // 세그먼트가 늘면 길어져서 주소에 실을 수 있게 줄인다
    return sha(
      `${storeStamp(dir)}|${statKey(activityDir(dir))}|${decisions}|${transcripts}|${sources.all}`,
    ).slice(0, 22);
  }

  /**
   * 단계 캔버스가 읽는 로컬 db의 스탬프. events.db와 WAL, reviews.db를 본다.
   * reviews.db는 repoPaths의 레포와 받은 상세(최근 64개) 가운데 repoPaths에 없는 주문의 워크트리에서 찾는다.
   * 워커 체크포인트(CI 값)는 저장소에 들어 있어서 storeStamp가 이미 본다
   */
  private sourcesStamp(): Sources {
    const db = this.opts.eventsDb ? dbStamp(this.opts.eventsDb) : '-';
    const reader = this.opts.reviewRounds;
    const reviews: Record<string, string> = {};
    if (reader) {
      const roots = new Set(Object.values(this.opts.repoPaths ?? {}));
      // 직전에 모은 결과로 고른다. 주문이나 워커가 바뀌었으면 저장소 스탬프가 먼저 바뀌어 다음 요청에서 다시 고른다
      const results = this.cache?.results;
      if (results) {
        for (const id of new Set([...this.details.keys(), ...this.stages.keys()])) {
          const order = results.snapshot.orders[id];
          const root = order ? this.reviewRootOf(results, order) : undefined;
          if (root) roots.add(root);
        }
      }
      for (const root of roots) reviews[root] = reader.stamp(root);
    }
    // 상세를 열 때마다 details 순서가 바뀌므로 경로 순으로 이어 붙인다
    const all = Object.keys(reviews)
      .sort()
      .map((root) => reviews[root])
      .join(',');
    return { db, reviews, all: `${db}|${all}` };
  }

  /** events.db를 스탬프가 바뀔 때만 다시 읽는다 */
  private stageSessions(): StageSessions | null {
    const db = this.opts.eventsDb;
    if (!db) return null;
    const stamp = dbStamp(db);
    if (this.sessions?.stamp !== stamp) this.sessions = { stamp, value: readStageSessions(db) };
    return this.sessions.value;
  }

  /** 워커 자리는 같은 결과 안에서 한 번만 구한다 */
  private placesOf(results: LoadedResults): OrderPlaces {
    if (this.places?.results !== results) {
      this.places = { results, value: new OrderPlaces(results.snapshot, this.opts.stateDir) };
    }
    return this.places.value;
  }

  /**
   * stageKey가 reviews 스탬프를 꺼낼 루트. sourcesStamp는 repoPaths 레포와 받은 상세의 reviewRootOf만 찍으므로
   * 같은 키를 고른다. 안 받은 상세는 워커 워크트리를 찾지 않는다. 찾아도 스탬프에 없는 루트라 '-'가 된다
   */
  private reviewKeyRoot(
    results: LoadedResults,
    order: Order,
    fetched: boolean,
  ): string | undefined {
    if (fetched) return this.reviewRootOf(results, order);
    return findRepoPath(this.opts.repoPaths, order.repo);
  }

  /** reviews.db를 찾을 레포 경로. repoPaths에 없는 레포면 최신 워커의 워크트리로 찾는다. 같은 git 디렉토리를 가리킨다 */
  private reviewRootOf(results: LoadedResults, order: Order): string | undefined {
    const repoRoot = findRepoPath(this.opts.repoPaths, order.repo);
    if (repoRoot) return repoRoot;
    const places = this.placesOf(results);
    const latest = places.workers(order)[0];
    return latest ? [...places.worktree(latest)][0] : undefined;
  }

  private stageView(
    results: LoadedResults,
    order: Order,
    blickBase: string | undefined,
  ): OrderStageView {
    const places = this.placesOf(results);
    const own = places.input(order);
    const latest = own.places[0];
    const repoRoot = findRepoPath(this.opts.repoPaths, order.repo);
    const reviewRoot = this.reviewRootOf(results, order);
    const branch = order.planSplit?.sharedBranch ?? latest?.worker.branch;
    const reader = this.opts.reviewRounds;
    const children = order.planSplit
      ? Object.values(results.snapshot.orders)
          .filter((c) => c.parentOrderId === order.id && c.planUnit)
          .sort((a, b) => a.planUnit!.index - b.planUnit!.index)
          .map((c) => places.input(c))
      : [];
    return buildOrderStage({
      ...own,
      sessions: this.stageSessions(),
      rounds: reader && reviewRoot && branch ? reader.rounds(reviewRoot, branch) : null,
      children,
      ...(repoRoot ? { repoRoot } : {}),
      ...(blickBase !== undefined ? { blickBase } : {}),
    });
  }

  /**
   * 단계 캔버스가 바뀌었는지 가르는 값. 모델을 주문마다 다 만들면 목록을 모을 때마다 db를 훑으니
   * 캔버스가 읽는 출처의 스탬프와 체크포인트, 분할 자식 주문의 상태로 대신한다
   */
  private stageKey(results: LoadedResults, orderId: string, sources: Sources): unknown {
    const s = results.snapshot;
    const order = s.orders[orderId];
    const childOrders = order?.planSplit
      ? Object.values(s.orders).filter((c) => c.parentOrderId === orderId)
      : [];
    const children = childOrders.map((c) => [
      c.id,
      c.status,
      c.updatedAt,
      c.prRef ?? null,
      s.checkpoints[c.id] ?? null,
    ]);
    const fetched = this.details.has(orderId) || this.stages.has(orderId);
    // 받은 상세(최근 64개)와 단계 캔버스만 그 주문이 쓰는 세션으로 좁힌다. 안 받은 상세는 해시가 바뀌어도 화면이 받으러 오지 않는다
    const db = order && fetched ? this.sessionKey(results, order, childOrders) : sources.db;
    const root = order ? this.reviewKeyRoot(results, order, fetched) : undefined;
    const reviews = root ? (sources.reviews[root] ?? '-') : '-';
    return [db, reviews, s.checkpoints[orderId] ?? null, children];
  }

  /** 받은 상세가 쓰는 세션의 키. 결과와 events.db가 그대로면 접을 때마다 세션을 다시 찾지 않는다 */
  private sessionKey(results: LoadedResults, order: Order, childOrders: Order[]): string {
    const sessions = this.stageSessions();
    const stamp = this.sessions?.stamp ?? '-';
    if (this.sessionKeys?.results !== results || this.sessionKeys.stamp !== stamp) {
      this.sessionKeys = { results, stamp, byOrder: new Map() };
    }
    let key = this.sessionKeys.byOrder.get(order.id);
    if (key === undefined) {
      const places = this.placesOf(results);
      key = stageSessionKey(
        places.input(order),
        childOrders.filter((c) => c.planUnit).map((c) => places.input(c)),
        sessions,
      );
      this.sessionKeys.byOrder.set(order.id, key);
    }
    return key;
  }

  private view(): Folded {
    const sources = this.sourcesStamp();
    const stamp = this.stamp(sources);
    if (this.folded?.stamp === stamp) return this.folded;
    // 간격 안에서는 직전에 모은 결과를 그대로 돌려준다. stamp를 새 값으로 덮으면 화면이 204만 받고 갱신을 놓친다
    // 시계가 뒤로 가면 차이가 음수라 간격 안으로 읽힌다. 그때는 기다리지 않고 다시 모은다
    const sinceFold = Date.now() - this.foldedAt;
    if (this.folded && sinceFold >= 0 && sinceFold < (this.opts.minFoldMs ?? DEFAULT_MIN_FOLD_MS)) {
      return this.folded;
    }
    const results = this.results();
    this.foldCount++;
    this.foldedAt = Date.now();
    const list = renderOrderList(results, this.openDecisions(results));
    const hashes = detailHashes(
      results,
      (w) => this.workKey(w),
      (id) => this.stageKey(results, id, sources),
    );
    this.folded = { stamp, results, list, hashes, json: JSON.stringify({ stamp, list, hashes }) };
    return this.folded;
  }

  private openDecisions({ snapshot }: LoadedResults): OpenDecisions {
    const store = {
      dir: this.opts.stateDir,
      snapshot,
      workers: () => Object.values(snapshot.workers),
    };
    return readOpenDecisions(() => workerPlaces(store, this.opts.repoPaths ?? {}));
  }

  /** 작업 내용 탭이 읽는 파일들. 바뀌면 그 주문의 상세 해시가 바뀌어 화면이 작업 내용을 다시 받는다 */
  private workKey(w: Worker): string {
    if (w.kind === 'subagent') return '';
    const dir = this.opts.stateDir;
    const t = this.readers.get(w.id);
    return [
      statKey(workerInfoPath(dir, w.id)),
      statKey(workSummaryPath(dir, w.id)),
      t ? statKey(t.cursor.file) : '-',
    ].join('/');
  }

  /** 상세 조각은 열 때만 그린다. 해시가 같으면 앞서 그린 것을 돌려준다 */
  private detailTemplate(view: Folded, id: string): string | undefined {
    if (!Object.hasOwn(view.hashes, id)) return undefined;
    return this.details.getOrMake(id, view.hashes[id]!, (hash) =>
      this.renderTemplate(view.results, id, hash, this.opts.blickBase),
    );
  }

  /** 단계 캔버스 모델만 싣는 상세. 상세 조각과 같은 해시를 쓰고 해시가 같으면 앞서 만든 JSON을 돌려준다 */
  private stageJson(view: Folded, id: string): string | undefined {
    if (!Object.hasOwn(view.hashes, id)) return undefined;
    return this.stages.getOrMake(id, view.hashes[id]!, (hash) => {
      const order = view.results.snapshot.orders[id];
      if (!order) return undefined;
      const { canvas } = this.stageView(view.results, order, this.stageBase ?? this.opts.blickBase);
      return JSON.stringify({ hash, canvas });
    });
  }

  private renderTemplate(
    results: LoadedResults,
    id: string,
    hash: string,
    blickBase: string | undefined,
  ): string | undefined {
    const detail = getOrderDetail(results, id);
    if (!detail) return undefined;
    return renderDetailTemplate(
      id,
      renderOrderDetail(detail, this.stageView(results, detail.order, blickBase)),
      hash,
    );
  }

  /**
   * 파일 한 장에 실을 목록과 주문 상세 전부. 한 번 그리고 끝나는 자리라 상세 캐시를 채우지 않는다.
   * 남에게 넘기는 파일이라 상태 저장소 경로는 홈 아래면 ~로 줄인다.
   * sessionBase를 넘기면 실행 카드에 세션 링크를 단다. 같은 파일의 세션 탭을 가리키는 ''만 넘긴다
   */
  snapshotParts(home: string = homedir(), sessionBase?: string): OrderSnapshotParts {
    const view = this.view();
    const details: string[] = [];
    for (const [id, hash] of Object.entries(view.hashes)) {
      const html = this.renderTemplate(view.results, id, hash, sessionBase);
      if (html !== undefined) details.push(html);
    }
    return { stateDir: tildify(this.opts.stateDir, home), list: view.list, details };
  }

  /** 서버 없이 여는 결과 화면 한 장. 세션 탭이 없는 화면이라 실행 카드에 세션 링크를 달지 않는다 */
  snapshot(at: Date = new Date(), home: string = homedir()): string {
    const { stateDir, list, details } = this.snapshotParts(home);
    return renderBrowseSnapshot(stateDir, { list, details, at });
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    if (rejectLocalRequest(req, res)) return;
    const [rawPath, rawQuery = ''] = (req.url ?? '/').split('?', 2) as [string, string?];
    if (rawPath === '/') {
      const v = this.view();
      const nonce = randomBytes(16).toString('base64');
      return this.html(
        res,
        renderBrowsePage(nonce, this.opts.stateDir, { list: v.list, stamp: v.stamp }),
        nonce,
      );
    }
    if (!this.respond(rawPath, rawQuery, res)) this.notFound(res);
  }

  /**
   * `/` 밖의 API에 답한다. 이 서버 경로가 아니면 아무것도 안 보내고 false를 돌려준다.
   * 요청 거르기(Host, Sec-Fetch-Site, GET)는 부르는 쪽이 먼저 한다. 합친 뷰어 서버도 이 자리를 부른다
   */
  respond(rawPath: string, rawQuery: string, res: ServerResponse): boolean {
    try {
      return this.route(rawPath, rawQuery, res);
    } catch (err) {
      if (!(err instanceof BadRequest)) throw err;
      send(res, 400, TEXT, err.message);
      return true;
    }
  }

  private route(rawPath: string, rawQuery: string, res: ServerResponse): boolean {
    if (!rawPath.startsWith('/api/')) return false;
    // 경로 전체를 여기서 한 번 디코드해 본다. 아래 조각은 %가 없는 접두어를 떼거나 / 사이 한 칸만 잘라 %XX 묶음을 가르지 않는다.
    // 그래서 여기를 지나면 그 조각의 safeDecode도 null이 아니고 아래 safeDecode(...)!는 이 검사에 기댄다
    if (safeDecode(rawPath) === null) {
      send(res, 400, TEXT, 'Bad Request');
      return true;
    }
    const query = new URLSearchParams(rawQuery);

    if (rawPath === ORDER_VIEW_PATH || rawPath === LEGACY_VIEW_PATH) {
      const v = this.view();
      if (query.get('since') === v.stamp) {
        sendNoContent(res);
        return true;
      }
      send(res, 200, JSON_TYPE, v.json);
      return true;
    }
    const detailPrefix = [ORDER_DETAIL_PATH, LEGACY_DETAIL_PATH].find((p) => rawPath.startsWith(p));
    if (detailPrefix) {
      const id = safeDecode(rawPath.slice(detailPrefix.length))!;
      const tpl = this.detailTemplate(this.view(), id);
      if (tpl === undefined) this.notFound(res);
      // 조각에는 페이지의 CSP가 없다. 주소창으로 바로 열어도 HTML로 렌더되지 않게 text/plain으로 낸다
      else send(res, 200, TEXT, tpl);
      return true;
    }
    const stagePrefix = [ORDER_STAGE_PATH, LEGACY_STAGE_PATH].find((p) => rawPath.startsWith(p));
    if (stagePrefix) {
      const id = safeDecode(rawPath.slice(stagePrefix.length))!;
      const json = this.stageJson(this.view(), id);
      if (json === undefined) this.notFound(res);
      else send(res, 200, JSON_TYPE, json);
      return true;
    }
    if (rawPath === '/api/orders') return this.json(res, this.orders(query));
    if (rawPath === '/api/search') {
      const results = this.results();
      const found = searchResults(results, query.get('q') ?? '', {
        ...filtersOf(query),
        body: query.get('body') !== '0',
        limit: SEARCH_LIMIT,
      });
      // 서버가 푼 실제 경로는 싣지 않는다. 화면은 파일 키로 고른다
      const hits = found.hits.map(({ absPath: _absPath, ...h }) => h);
      return this.json(res, { ...found, hits });
    }
    if (rawPath === '/api/unlinked') {
      const results = this.results();
      return this.json(res, { files: results.files.filter((f) => !f.orderId).map(publicFile) });
    }
    if (rawPath === '/api/file') {
      const results = this.results();
      const key = query.get('id') ?? '';
      const file = results.fileByKey.get(key);
      const body = file ? readResultFile(results, key) : null;
      if (!file || !body) return this.notFound(res);
      return this.json(res, { ...publicFile(file), ...renderBody(file.path, body) });
    }

    const work = WORK_PATH.exec(rawPath);
    if (work) {
      // 트랜스크립트는 주문 id로 고른 워커의 워크트리와 시작 시각으로만 찾는다. 요청이 경로를 정하지 않는다
      const detail = getOrderDetail(this.results(), safeDecode(work[1]!)!);
      if (!detail) return this.notFound(res);
      return this.json(
        res,
        orderWork(this.opts.stateDir, detail.workers, this.readers, {
          misses: this.readerMisses,
          ...(this.opts.transcriptRoots ? { roots: this.opts.transcriptRoots } : {}),
        }),
      );
    }

    const ref = REF_PATH.exec(rawPath);
    if (ref) {
      const results = this.results();
      const id = safeDecode(ref[1]!)!;
      const detail = getOrderDetail(results, id);
      const r = detail?.refs[Number(ref[2]) - 1];
      if (!r) return this.notFound(res);
      const rawEntry = query.get('entry');
      if (rawEntry !== null && !/^\d{1,4}$/.test(rawEntry)) {
        send(res, 400, TEXT, 'Bad Request');
        return true;
      }
      const entry = rawEntry === null ? undefined : Number(rawEntry);
      const body = readRefBody(results, id, r, entry);
      if (!body) return this.notFound(res);
      const shown = entry === undefined ? r.display : (r.entries?.[entry]?.name ?? r.display);
      const path = entry === undefined ? (r.path ?? '') : (r.entries?.[entry]?.path ?? '');
      return this.json(res, { kind: r.kind, display: shown, ...renderBody(path, body) });
    }

    const order = ORDER_PATH.exec(rawPath);
    if (order) {
      const results = this.results();
      const detail = getOrderDetail(results, safeDecode(order[1]!)!);
      if (!detail) return this.notFound(res);
      return this.json(res, {
        order: {
          ...detail.order,
          ...(detail.order.description
            ? { descriptionHtml: renderMarkdown(detail.order.description) }
            : {}),
        },
        workers: detail.workers.map((w) => ({
          id: w.id,
          kind: w.kind,
          status: w.status,
          attempt: w.attempt,
          ...(w.agent ? { agent: w.agent } : {}),
          ...(w.branch ? { branch: w.branch } : {}),
          startedAt: w.startedAt,
          lastSeenAt: w.lastSeenAt,
          ...(w.stopReason ? { stopReason: w.stopReason } : {}),
        })),
        reports: detail.reports.map((r) => ({ ...r, summaryHtml: renderMarkdown(r.summary) })),
        gates: detail.gates,
        bypasses: detail.bypasses,
        // 서버가 푼 실제 경로는 싣지 않는다. 화면은 워커가 적은 값과 번호만 쓴다
        refs: detail.refs.map((r) => ({
          index: r.index,
          kind: r.kind,
          display: r.display,
          firstReport: r.firstReport,
          ...(r.size !== undefined ? { size: r.size } : {}),
          ...(r.entries
            ? { entries: r.entries.map((e, i) => ({ index: i, name: e.name, size: e.size })) }
            : {}),
          ...(r.entriesTotal !== undefined ? { entriesTotal: r.entriesTotal } : {}),
        })),
        related: detail.related.map(publicFile),
      });
    }

    return false;
  }

  private orders(query: URLSearchParams): unknown {
    const results = this.results();
    const { orders } = listOrders(results, filtersOf(query));
    const q = (query.get('q') ?? '').trim().toLowerCase();
    const shown = q
      ? orders.filter((o) =>
          [o.id, o.title, o.repo, o.issueKey ?? '', o.prRef ?? ''].some((v) =>
            v.toLowerCase().includes(q),
          ),
        )
      : orders;
    const all = Object.values(results.snapshot.orders);
    return {
      total: all.length,
      matched: shown.length,
      orders: shown,
      repos: [...new Set(all.map((o) => o.repo))].sort(),
      statuses: ORDER_STATUSES.filter((s) => all.some((o) => o.status === s)),
      unlinkedCount: results.files.filter((f) => !f.orderId).length,
    };
  }

  /**
   * HTML 응답. 페이지에 워커가 쓴 글이 실리니 이스케이프가 한 군데 빠져도 스크립트가 못 돌게
   * nonce를 단 인라인 스크립트만 허용한다. 바깥 출처는 하나도 열지 않는다.
   */
  private html(res: ServerResponse, body: string, nonce: string): void {
    send(res, 200, HTML_TYPE, body, {
      'Content-Security-Policy': buildCsp({
        'default-src': ["'none'"],
        'script-src': [cspNonce(nonce)],
        'style-src': ["'unsafe-inline'"],
        'img-src': ["'self'", 'data:'],
        'connect-src': ["'self'"],
        'frame-ancestors': ["'none'"],
        'base-uri': ["'none'"],
        'form-action': ["'none'"],
      }),
    });
  }

  /** CORS 헤더를 안 붙인다. 이 API는 같은 오리진의 자기 페이지만 부른다 */
  private json(res: ServerResponse, value: unknown): true {
    send(res, 200, JSON_TYPE, JSON.stringify(value));
    return true;
  }

  private notFound(res: ServerResponse): true {
    send(res, 404, TEXT, 'Not Found');
    return true;
  }

  private registerSigintHandler(): void {
    this.sigintHandler = () => {
      process.stderr.write('\n[conductor-web] SIGINT received — shutting down server...\n');
      void this.stop().finally(() => process.exit(0));
    };
    process.once('SIGINT', this.sigintHandler);
  }

  private removeSigintHandler(): void {
    if (this.sigintHandler) {
      process.off('SIGINT', this.sigintHandler);
      this.sigintHandler = null;
    }
  }
}

function filtersOf(query: URLSearchParams): ResultFilters {
  const pick = (k: string) => {
    const v = (query.get(k) ?? '').trim();
    return v || undefined;
  };
  const since = pick('since');
  if (since !== undefined) {
    try {
      parseSince(since);
    } catch (e) {
      throw new BadRequest(errorMessage(e));
    }
  }
  const repo = pick('repo');
  const status = pick('status');
  const issueKey = pick('issue');
  return {
    ...(repo ? { repo } : {}),
    ...(status ? { status } : {}),
    ...(since ? { since } : {}),
    ...(issueKey ? { issueKey } : {}),
  };
}

function publicFile(f: ResultFile): Omit<ResultFile, 'path'> {
  return {
    key: f.key,
    rel: f.rel,
    size: f.size,
    mtime: f.mtime,
    ...(f.orderId ? { orderId: f.orderId } : {}),
  };
}

/** 이보다 크거나 줄이 이보다 긴 마크다운은 렌더하지 않고 원문으로 보인다. 렌더 비용이 입력에 비례해 커지는 걸 끊는다 */
const MAX_RENDER_BYTES = 512 * 1024;
const MAX_RENDER_LINE = 10_000;

/**
 * 본문 캐시가 같은 파일이면 같은 FileBody 객체를 돌려준다. 그 객체를 키로 쓰면 렌더 캐시가 본문 캐시와 같은 키
 * (경로, mtime, 크기)를 따르고 본문 캐시에서 빠지면 함께 사라진다
 */
const renderCache = new WeakMap<FileBody, string>();

function renderable(text: string): boolean {
  if (Buffer.byteLength(text) > MAX_RENDER_BYTES) return false;
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    const end = nl < 0 ? text.length : nl;
    if (end - start > MAX_RENDER_LINE) return false;
    if (nl < 0) return true;
    start = nl + 1;
  }
}

/**
 * 마크다운이면 렌더한 html과 원문을 함께 보낸다. 화면은 html을 그리고 원문은 펼쳐 볼 수 있게 둔다.
 * 그 밖이나 너무 큰 마크다운은 원문만 보내고 화면이 textContent로 pre에 넣는다
 */
function renderBody(
  path: string,
  body: FileBody,
): FileBody & { html?: string; renderSkipped?: boolean } {
  const ext = extname(path).toLowerCase();
  if (ext !== '.md' && ext !== '.markdown') return body;
  let html = renderCache.get(body);
  if (html === undefined) {
    if (!renderable(body.text)) return { ...body, renderSkipped: true };
    html = renderMarkdown(body.text);
    renderCache.set(body, html);
  }
  return { ...body, html };
}
