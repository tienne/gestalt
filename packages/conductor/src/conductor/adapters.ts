import { randomUUID } from 'node:crypto';
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { log } from '#core/core/log.js';
import { findRepoPath, matchByRepo } from '#core/utils/repo-paths.js';
import { ambiguousAccountReason, isAccountName } from './account-name.js';
import { parseQueueBody, type ExternalQueue, type QueueMessage } from './intake.js';
import {
  DEPLOY_SIGNAL_ENVIRONMENTS,
  type DeploySignal,
  type DeploySignalEnvironment,
  type DeploySource,
  type JiraClient,
} from './jira.js';
import {
  execRunner,
  type AccountSwitcher,
  type CommandOptions,
  type CommandRunner,
  type HostAction,
} from './launcher.js';
import type { PrState, PrStateSource } from './ownership.js';
import { normalizePrRef } from './pr-ref.js';
import type { PrWatchSource, WatchedPr } from './pr-watch.js';
import type { SlackClient } from './slack.js';
import { isSlackChannelId } from './slack-state.js';
import type { Order } from './types.js';

/**
 * CLI가 tick을 돌릴 때 쓰는 어댑터 실물.
 *
 * 지라와 슬랙 쓰기는 사람 계정의 MCP 연결이 필요해 이 프로세스가 직접 못 한다. 그래서 할 일을
 * HostAction으로 모아 돌려주고 컨덕터 호스트 세션이 실행한다. 배포 결과도 호스트가 확인해
 * `gestalt conductor deploy report`로 넘긴다. gh로 읽을 수 있는 PR과 계정, 큐 디렉토리의 파일만
 * 여기서 직접 읽는다.
 */

export function hostJiraClient(actions: HostAction[]): JiraClient {
  return {
    transition: async (issueKey, to) => {
      actions.push({ type: 'jira-transition', issueKey, to });
    },
  };
}

/** 승인된 초안을 호스트에 넘긴다. 게시 기록은 넘긴 시점에 남아 같은 초안을 두 번 넘기지 않는다 */
export function hostSlackClient(actions: HostAction[]): SlackClient {
  return {
    post: async (m, delivery) => {
      if (!isSlackChannelId(m.channel))
        throw new Error('Slack 게시를 승인하려면 채널 ID를 사용해야 해요');
      return {
        enqueue: () =>
          actions.push({
            type: 'slack-post',
            ...delivery,
            channel: m.channel,
            text: m.text,
            ...(m.threadTs ? { threadTs: m.threadTs } : {}),
          }),
      };
    },
  };
}

const DEPLOY_STATUSES: ReadonlySet<DeploySignal['status']> = new Set([
  'success',
  'failed',
  'pending',
  'unknown',
]);

const isSignalEnvironment = (value: unknown): value is DeploySignalEnvironment =>
  (DEPLOY_SIGNAL_ENVIRONMENTS as readonly unknown[]).includes(value);

function writeSignalFile(dir: string, name: string, signal: DeploySignal): void {
  const tmp = join(dir, `.${name}.json`);
  writeFileSync(tmp, JSON.stringify(signal));
  renameSync(tmp, join(dir, `${name}.json`));
}

/**
 * 배포 신호를 `<주문 id>.json`에 쓴다. 환경이 있으면 `<주문 id>.<환경>.json`에도 써서 다른 환경의
 * 보고가 덮지 않게 한다. 주문 정산은 앞 파일을 보고 시작하므로 환경별 파일을 먼저 쓴다
 */
export function writeDeploySignal(dir: string, orderId: string, signal: DeploySignal): void {
  if (!/^[\w-]+$/.test(orderId)) throw new Error(`주문 id 형식이 아니에요: ${orderId}`);
  if (!DEPLOY_STATUSES.has(signal.status))
    throw new Error(`배포 상태를 모르겠어요: ${signal.status}`);
  const { environment } = signal;
  if (environment !== undefined && !isSignalEnvironment(environment))
    throw new Error(`모르는 배포 환경이에요: ${String(environment)}`);
  mkdirSync(dir, { recursive: true });
  if (environment === undefined) {
    writeSignalFile(dir, orderId, signal);
    return;
  }
  const stamped = { ...signal, at: signal.at ?? new Date().toISOString() };
  writeSignalFile(dir, `${orderId}.${environment}`, stamped);
  writeSignalFile(dir, orderId, stamped);
}

/** 신호 파일 하나를 읽는다. 파일이 없으면 undefined, 깨졌거나 모르는 꼴이면 unknown이다 */
function readSignalFile(file: string, orderId: string): DeploySignal | undefined {
  if (!existsSync(file)) return undefined;
  let raw: Partial<DeploySignal>;
  try {
    raw = JSON.parse(readFileSync(file, 'utf-8')) as Partial<DeploySignal>;
  } catch (err) {
    // 깨진 파일 하나가 매 tick 정산 전체를 끊지 않게 이 주문만 건너뛴다
    log(`배포 결과 파일을 못 읽어 ${orderId}는 이번에 건너뛰어요: ${String(err)}`);
    return { status: 'unknown' };
  }
  if (!raw || typeof raw !== 'object' || !raw.status || !DEPLOY_STATUSES.has(raw.status))
    return { status: 'unknown' };
  return {
    status: raw.status,
    ...(raw.ref ? { ref: raw.ref } : {}),
    ...(isSignalEnvironment(raw.environment) ? { environment: raw.environment } : {}),
    ...(typeof raw.at === 'string' ? { at: raw.at } : {}),
  };
}

/** 쓰는 중인 파일(점으로 시작)과 환경을 안 적은 신호 파일은 걸리지 않는다 */
const ENV_SIGNAL_FILE_RE = new RegExp(
  `^([\\w-]+)\\.(?:${DEPLOY_SIGNAL_ENVIRONMENTS.join('|')})\\.json$`,
);

/** 호스트가 남긴 배포 결과 파일을 읽는다. 아직 없으면 기다리는 중으로 본다 */
export function fileDeploySource(dir: string): DeploySource {
  const envFile = (orderId: string, environment: DeploySignalEnvironment) =>
    join(dir, `${orderId}.${environment}.json`);
  return {
    record: (orderId, signal) => writeDeploySignal(dir, orderId, signal),
    status: async (order: Order) =>
      readSignalFile(join(dir, `${order.id}.json`), order.id) ?? { status: 'pending' },
    envSignals: async (orderId) =>
      DEPLOY_SIGNAL_ENVIRONMENTS.flatMap((environment) => {
        const signal = readSignalFile(envFile(orderId, environment), orderId);
        return signal ? [{ ...signal, environment }] : [];
      }),
    envSignalOrders: async () => {
      if (!existsSync(dir)) return [];
      const ids = readdirSync(dir).flatMap((name) => ENV_SIGNAL_FILE_RE.exec(name)?.[1] ?? []);
      return [...new Set(ids)];
    },
    clearEnvSignal: (orderId, { environment, at }) => {
      if (!environment) return;
      const file = envFile(orderId, environment);
      if (readSignalFile(file, orderId)?.at === at) rmSync(file, { force: true });
    },
  };
}

/** 컨덕터 저장소에서 배포 신호를 두는 자리. 쓰는 쪽과 읽는 쪽이 같은 경로를 봐야 한다 */
export const deploySignalDir = (storeDir: string) => join(storeDir, 'deploy');

export const storeDeploySource = (storeDir: string): DeploySource =>
  fileDeploySource(deploySignalDir(storeDir));

/** 큐 파일 하나의 상한. 주문 설명은 접수에서 4000자로 잘리니 이보다 클 일이 없다 */
export const QUEUE_FILE_MAX_BYTES = 256 * 1024;
/** 못 읽은 큐 파일을 옮겨 두는 하위 디렉토리. 사람이 보고 지운다 */
export const FAILED_QUEUE_DIR = 'failed';
/** 메시지 id는 파일 이름이자 sourceRef(`queue:<id>`)에 그대로 들어간다 */
const QUEUE_ID_RE = /^[\w-][\w.-]{0,127}$/;

export interface FileQueue extends ExternalQueue {
  /** 이번 tick에 못 읽어 failed로 옮긴 파일. CLI가 tick 결과의 errors에 싣는다 */
  readonly errors: string[];
}

/**
 * 디렉토리에 떨군 JSON 파일을 외부 큐로 읽는다.
 *
 * 웹훅 수신기나 슬랙 봇처럼 tick 밖에서 도는 쪽이 `<id>.json`을 쓰면 tick이 주문으로 받는다.
 * 반쯤 쓴 파일을 읽지 않게 점으로 시작하는 이름은 건너뛴다. 쓰는 쪽은 `.<id>.json`에 다 쓴 뒤
 * 이름을 바꾸거나 `gestalt conductor queue add`를 쓴다. ack는 파일을 지운다.
 */
export function fileQueue(dir: string): FileQueue {
  const errors: string[] = [];
  const fail = (f: string, why: string) => {
    let where = `${FAILED_QUEUE_DIR}/${f}로 옮겼어요`;
    try {
      mkdirSync(join(dir, FAILED_QUEUE_DIR), { recursive: true });
      renameSync(join(dir, f), join(dir, FAILED_QUEUE_DIR, f));
    } catch (err) {
      where = `옮기지도 못했어요: ${String(err)}`;
    }
    errors.push(`큐 파일 ${f}: ${why} (${where})`);
  };
  return {
    errors,
    receive: async (max) => {
      if (!existsSync(dir)) return [];
      const files = readdirSync(dir)
        .filter((f) => f.endsWith('.json') && !f.startsWith('.'))
        .sort();
      const out: QueueMessage[] = [];
      for (const f of files) {
        if (out.length >= max) break;
        const id = f.slice(0, -'.json'.length);
        const path = join(dir, f);
        if (!QUEUE_ID_RE.test(id)) {
          fail(f, '파일 이름에 쓸 수 없는 글자가 있어요');
          continue;
        }
        // 심볼릭 링크를 따라가면 큐 밖 파일 내용이 주문 설명으로 들어온다
        const st = lstatSync(path);
        if (!st.isFile()) {
          fail(f, '일반 파일이 아니에요');
          continue;
        }
        if (st.size > QUEUE_FILE_MAX_BYTES) {
          fail(f, `${QUEUE_FILE_MAX_BYTES}바이트를 넘어요`);
          continue;
        }
        let body: unknown;
        try {
          body = JSON.parse(readFileSync(path, 'utf-8'));
        } catch (err) {
          fail(f, `JSON이 아니에요: ${String(err)}`);
          continue;
        }
        out.push({ id, body });
      }
      return out;
    },
    ack: async (id) => {
      if (!QUEUE_ID_RE.test(id)) throw new Error(`큐 메시지 id 형식이 아니에요: ${id}`);
      try {
        unlinkSync(join(dir, `${id}.json`));
      } catch (err) {
        // 이미 지워졌으면 끝난 것이다. 못 지운 파일은 다음 tick에 다시 와도 sourceRef로 걸러진다
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
    },
  };
}

/** 큐에 메시지를 넣는다. 꼴은 tick이 읽을 때와 같은 규칙으로 미리 보고 걸리면 던진다 */
export function writeQueueMessage(dir: string, body: unknown, id?: string): string {
  const parsed = parseQueueBody(body);
  if (typeof parsed === 'string') throw new Error(`큐 메시지로 못 읽어요: ${parsed}`);
  const name = id ?? `${Date.now()}-${randomUUID().slice(0, 8)}`;
  if (!QUEUE_ID_RE.test(name)) throw new Error(`큐 메시지 id 형식이 아니에요: ${name}`);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${name}-${randomUUID().slice(0, 8)}.json`);
  writeFileSync(tmp, JSON.stringify(body));
  try {
    // tick이 반쯤 쓴 파일을 읽지 않게 다 쓴 뒤 건다. rename과 달리 같은 id가 있으면 덮지 않고 실패한다
    linkSync(tmp, join(dir, `${name}.json`));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST')
      throw new Error(`같은 id의 메시지가 아직 큐에 있어요: ${name}`, { cause: err });
    throw err;
  } finally {
    unlinkSync(tmp);
  }
  return name;
}

interface GhActivity {
  id?: string;
  author?: { login?: string };
  createdAt?: string;
  submittedAt?: string;
  commit?: { oid?: string };
}

interface GhPr {
  number: number;
  title: string;
  headRefOid: string;
  comments?: GhActivity[];
  reviews?: GhActivity[];
}

const PR_FIELDS = 'number,title,headRefOid,comments,reviews';
/** 열린 PR이 이보다 많으면 뒤가 잘린다. 잘렸는지는 truncatedRepos로 알린다 */
export const PR_LIST_LIMIT = 200;
/** 큰 레포의 PR 목록은 코멘트까지 내려받아 기본 시간보다 오래 걸린다 */
const PR_LIST_TIMEOUT_MS = 180_000;

/**
 * 레포마다 쓸 gh 계정의 토큰을 꺼낸다.
 *
 * `gh auth switch`는 머신 전역 계정을 바꿔서 다른 레포에서 도는 워커까지 계정이 바뀐다. 그래서
 * 전환하지 않고 `gh auth token --user`로 받은 토큰을 그 호출의 GH_TOKEN으로만 넘긴다.
 * 인스턴스는 tick 하나 동안만 쓴다. 토큰과 로그인 계정을 그 안에서만 캐시한다.
 */
export class GhAccounts {
  private readonly runner: CommandRunner;
  private readonly tokens = new Map<string, Promise<string>>();
  private readonly logins = new Map<string, Promise<string>>();

  constructor(
    private readonly accounts: Record<string, string> = {},
    opts: { runner?: CommandRunner } = {},
  ) {
    this.runner = opts.runner ?? execRunner;
  }

  /** 계정의 토큰. 그 계정으로 로그인한 적이 없으면 던진다 */
  token(account: string): Promise<string> {
    if (!isAccountName(account))
      return Promise.reject(new Error(`gh 계정 이름 꼴이 아니에요: ${JSON.stringify(account)}`));
    let t = this.tokens.get(account);
    if (!t) {
      t = this.runner('gh', ['auth', 'token', '--user', account]).then((r) => {
        if (r.code !== 0 || !r.stdout.trim())
          throw new Error(
            `gh 계정 ${account}의 토큰을 못 꺼냈어요: ${r.stderr.trim().split('\n')[0] ?? ''}`,
          );
        return r.stdout.trim();
      });
      t.catch(() => this.tokens.delete(account));
      this.tokens.set(account, t);
    }
    return t;
  }

  /** 계정이 정해진 레포면 그 토큰을 env로, 아니면 전역 계정을 그대로 쓴다 */
  async envFor(repo: string, account = this.accountOf(repo)): Promise<CommandOptions['env']> {
    return account ? { GH_TOKEN: await this.token(account) } : undefined;
  }

  /** 그 env로 부를 때 gh가 보는 로그인 계정. 전역 계정은 빈 키로 한 번만 묻는다 */
  login(account?: string): Promise<string> {
    const key = account ?? '';
    let l = this.logins.get(key);
    if (!l) {
      l = (async () => {
        const env = account ? { GH_TOKEN: await this.token(account) } : undefined;
        const r = await this.runner('gh', ['api', 'user', '--jq', '.login'], env ? { env } : {});
        if (r.code !== 0)
          throw new Error(`gh 로그인 계정을 못 읽었어요: ${r.stderr.trim().split('\n')[0] ?? ''}`);
        return r.stdout.trim();
      })();
      l.catch(() => this.logins.delete(key));
      this.logins.set(key, l);
    }
    return l;
  }

  /** 설정에 적힌 계정. 없으면 undefined고 대소문자만 다른 키들의 계정이 갈리면 던진다 */
  accountOf(repo: string): string | undefined {
    const match = matchByRepo(this.accounts, repo);
    if (match.kind === 'ambiguous') throw new Error(ambiguousAccountReason(repo, match.keys));
    return match.kind === 'found' ? match.value : undefined;
  }
}

const OWNER_NAME = /^[^/\s]+\/[^/\s]+$/;

/**
 * PR 감시 대상은 `prWatchRepos`에 적은 레포만이다. 그중 `repoPaths`에 경로가 없는 레포는
 * gh를 부를 자리가 없어 빼고 이유를 돌려준다. 계정을 못 정한 레포도 여기서 뺀다. 감시는 레포들을
 * 한꺼번에 읽어서 한 레포가 던지면 나머지도 못 본다.
 */
export function prWatchTargets(
  prWatchRepos: readonly string[],
  repoPaths: Record<string, string>,
  accounts: Record<string, string> = {},
): { repoPaths: Record<string, string>; errors: string[] } {
  const targets: Record<string, string> = {};
  const errors: string[] = [];
  // 대소문자만 다른 항목은 같은 레포라 한 번만 감시한다. 두 철자가 다 있으면 repoPaths와 같은 철자를 쓴다
  const picked = new Map<string, string>();
  for (const repo of prWatchRepos) {
    const first = picked.get(repo.toLowerCase());
    if (first === undefined || (!Object.hasOwn(repoPaths, first) && Object.hasOwn(repoPaths, repo)))
      picked.set(repo.toLowerCase(), repo);
  }
  for (const repo of picked.values()) {
    if (!OWNER_NAME.test(repo)) {
      errors.push(
        `${JSON.stringify(repo)}: prWatchRepos 항목이 owner/name 꼴이 아니라 PR 감시에서 뺐어요`,
      );
      continue;
    }
    const path = findRepoPath(repoPaths, repo);
    const account = matchByRepo(accounts, repo);
    if (path && account.kind === 'ambiguous')
      errors.push(`${ambiguousAccountReason(repo, account.keys)}. 그때까지 PR 감시에서 빼요`);
    else if (path) targets[repo] = path;
    else
      errors.push(
        `${repo}: prWatchRepos에는 있지만 repoPaths에 경로가 없어 PR 감시에서 뺐어요. ~/.gestalt/conductor.json의 repoPaths에 적어 주세요. 이미 적었다면 철자를 확인해 주세요. 대소문자만 다른 키 여럿이 서로 다른 경로를 가리켜도 빼요`,
      );
  }
  return { repoPaths: targets, errors };
}

/**
 * 레포마다 gh로 열린 PR을 읽는다. 대상 레포와 gh를 부를 경로는 `repoPaths`로 받는다.
 * 어느 레포를 넘길지는 `prWatchTargets`가 고른다.
 * 코멘트와 리뷰는 누가 언제 남겼는지만 쓴다. gh pr list가 필드를 좁혀 주지 않아 본문도 내려오지만
 * 결과에는 싣지 않는다.
 *
 * `unansweredThreads`는 채우지 않는다. 스레드 해결 여부는 gh pr list로 안 나오고 graphql을 따로
 * 불러야 한다. 값을 비워 둬서 "답 없는 스레드 0개"와 구분되게 한다.
 */
export class GhPrWatchSource implements PrWatchSource {
  private readonly runner: CommandRunner;
  private readonly accounts: GhAccounts;
  /** 이번 tick에 PR_LIST_LIMIT에 닿아 뒤가 잘린 레포 */
  readonly truncatedRepos = new Set<string>();

  constructor(
    private readonly opts: {
      repoPaths: Record<string, string>;
      runner?: CommandRunner;
      accounts?: GhAccounts;
    },
  ) {
    this.runner = opts.runner ?? execRunner;
    this.accounts = opts.accounts ?? new GhAccounts({}, { runner: this.runner });
  }

  async authored(): Promise<WatchedPr[]> {
    const out: WatchedPr[] = [];
    for (const [repo, me, prs] of await this.list(['--author', '@me'])) {
      for (const pr of prs) {
        const activity = [...(pr.comments ?? []), ...(pr.reviews ?? [])];
        const mine = latest(activity.filter((a) => a.author?.login === me));
        const other = latest(activity.filter((a) => a.author?.login && a.author.login !== me));
        out.push({
          ...base(repo, pr),
          // 내가 마지막으로 답한 뒤에 남은 것만 새 코멘트로 본다
          ...(other?.id && (!mine || at(other) > at(mine))
            ? { latestOtherCommentId: other.id }
            : {}),
        });
      }
    }
    return out;
  }

  async reviewing(): Promise<WatchedPr[]> {
    const out: WatchedPr[] = [];
    for (const [repo, me, prs] of await this.list(['--search', 'reviewed-by:@me -author:@me'])) {
      for (const pr of prs) {
        const myReview = latest((pr.reviews ?? []).filter((r) => r.author?.login === me));
        const reviewedHeadSha = myReview?.commit?.oid;
        if (!myReview || !reviewedHeadSha) continue;
        const replies = [...(pr.comments ?? []), ...(pr.reviews ?? [])].filter(
          (a) => a.author?.login && a.author.login !== me && at(a) > at(myReview),
        ).length;
        out.push({ ...base(repo, pr), reviewedHeadSha, repliesSinceReview: replies });
      }
    }
    return out;
  }

  /** 레포별로 [레포, 그 레포에서의 내 로그인, PR 목록]. 레포끼리는 함께 부른다 */
  private list(filter: string[]): Promise<[string, string, GhPr[]][]> {
    return Promise.all(
      Object.entries(this.opts.repoPaths).map(async ([repo, cwd]) => {
        const account = this.accounts.accountOf(repo);
        const env = await this.accounts.envFor(repo, account);
        const [me, r] = await Promise.all([
          this.accounts.login(account),
          this.runner(
            'gh',
            [
              'pr',
              'list',
              '--repo',
              repo,
              '--state',
              'open',
              ...filter,
              '--json',
              PR_FIELDS,
              '--limit',
              String(PR_LIST_LIMIT),
            ],
            { cwd, timeoutMs: PR_LIST_TIMEOUT_MS, ...(env ? { env } : {}) },
          ),
        ]);
        if (r.code !== 0)
          throw new Error(`${repo} PR 목록을 못 읽었어요: ${r.stderr.trim().split('\n')[0] ?? ''}`);
        const prs = JSON.parse(r.stdout) as GhPr[];
        if (prs.length >= PR_LIST_LIMIT) {
          this.truncatedRepos.add(repo);
          log(`${repo} 열린 PR이 ${PR_LIST_LIMIT}개 상한에 닿아 뒤쪽은 이번에 못 봤어요`);
        }
        return [repo, me, prs] as [string, string, GhPr[]];
      }),
    );
  }
}

function base(repo: string, pr: GhPr): WatchedPr {
  return { ref: `${repo}#${pr.number}`, repo, title: pr.title, headSha: pr.headRefOid };
}

function at(a: GhActivity): number {
  return Date.parse(a.submittedAt ?? a.createdAt ?? '') || 0;
}

function latest(list: GhActivity[]): GhActivity | undefined {
  return list.reduce<GhActivity | undefined>(
    (best, a) => (!best || at(a) > at(best) ? a : best),
    undefined,
  );
}

/**
 * gh 계정을 레포 단위로 맞춘다. 전역 계정은 바꾸지 않는다. 맞춘다는 건 그 계정 토큰을 꺼낼 수
 * 있는지 확인하고 이 tick의 그 레포 호출에 묶는 것이다. 워커는 지시서대로 명령마다 GH_TOKEN을 넘긴다.
 */
export class GhAccountSwitcher implements AccountSwitcher {
  private readonly accounts: GhAccounts;
  private readonly bound = new Map<string, string>();

  constructor(opts: { runner?: CommandRunner; accounts?: GhAccounts } = {}) {
    this.accounts = opts.accounts ?? new GhAccounts({}, opts.runner ? { runner: opts.runner } : {});
  }

  async current(repo?: string): Promise<string | undefined> {
    const bound = repo ? this.bound.get(repo) : undefined;
    if (bound) return bound;
    return this.accounts.login().catch(() => undefined);
  }

  async switchTo(repo: string, account: string): Promise<void> {
    await this.accounts.token(account);
    this.bound.set(repo, account);
  }
}

const PR_STATES: ReadonlySet<string> = new Set(['OPEN', 'MERGED', 'CLOSED']);

/**
 * 사람이 넘겨받은 주문의 PR 상태를 gh로 읽는다. 계정은 PR 감시와 같은 GhAccounts로 레포마다 고른다.
 * 회사 레포는 회사 계정 토큰이어야 보인다. `--repo`로 부르니 레포 경로가 없어도 된다.
 */
export class GhPrStateSource implements PrStateSource {
  private readonly runner: CommandRunner;
  private readonly accounts: GhAccounts;

  constructor(opts: { runner?: CommandRunner; accounts?: GhAccounts } = {}) {
    this.runner = opts.runner ?? execRunner;
    this.accounts = opts.accounts ?? new GhAccounts({}, { runner: this.runner });
  }

  async state(prRef: string): Promise<PrState> {
    const ref = normalizePrRef(prRef);
    if (!ref) throw new Error(`PR 꼴이 아니에요: ${prRef}`);
    const hash = ref.indexOf('#');
    const repo = ref.slice(0, hash);
    const env = await this.accounts.envFor(repo);
    const r = await this.runner(
      'gh',
      ['pr', 'view', ref.slice(hash + 1), '--repo', repo, '--json', 'state,mergedAt'],
      env ? { env } : {},
    );
    if (r.code !== 0)
      throw new Error(`${ref} 상태를 못 읽었어요: ${r.stderr.trim().split('\n')[0] ?? ''}`);
    const body = JSON.parse(r.stdout) as { state?: unknown; mergedAt?: unknown };
    const state = typeof body.state === 'string' ? body.state : '';
    if (!PR_STATES.has(state)) throw new Error(`${ref}의 상태를 모르겠어요: ${state || '빈 값'}`);
    return {
      state: state as PrState['state'],
      ...(typeof body.mergedAt === 'string' && body.mergedAt ? { mergedAt: body.mergedAt } : {}),
    };
  }
}
