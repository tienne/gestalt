import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Decision, DecisionKind } from '#core/core/decision.js';
import { errorMessage, GestaltError } from '#core/core/errors.js';
import { GIT_READ_CONFIG, tryGit } from '#core/utils/git.js';
import { remoteMatches } from '#core/utils/parent-worktree.js';
import { findRepoPath } from '#core/utils/repo-paths.js';
import {
  BLOCKED_TASK_CHOICES,
  blockedTaskDecision,
  blockedTasksPath,
  listBlockedTasks,
} from '#engine/execute/blocked-task-pending.js';
import {
  listPendingCommands,
  pendingCommandDecision,
  pendingCommandsPath,
} from '#engine/execute/command-trust/pending.js';
import {
  type HumanEyeCheck,
  humanEyeBackups,
  humanEyeChecksPath,
  humanEyeDecision,
  listHumanEyeChecks,
} from '#engine/execute/human-eye-pending.js';
import { readWorkerInfo, worktreeOf } from './activity.js';
import { humanEyeHold } from './gates.js';
import { InputError } from './input-error.js';
import type { Ctx } from './run-context.js';
import type { ConductorStore } from './store.js';
import type { Gate, GateDecision } from './types.js';

/**
 * 게이트가 아닌 결정. 평가나 배포 뒤 확인이 믿지 못해 안 돌린 명령의 승인과 사람이 눈으로 볼 AC의
 * 확인, 연속 실패로 막힌 태스크를 어떻게 할지다.
 *
 * `~/.gestalt` 대기 목록을 부를 때마다 읽고 컨덕터 저장소에는 옮겨 적지 않는다. 그래서
 * 다른 자리에서 먼저 답한 항목은 다음 tick에서 저절로 빠진다.
 */

export interface OpenDecision {
  decision: Decision;
  /** 대기 목록에 올라온 시각 */
  createdAt: string;
}

/** 대기 항목이 올라온 자리. 이 값으로 주문을 찾는다 */
export type DecisionPlace = Pick<HumanEyeCheck, 'repoRoot' | 'worktreePath' | 'branch'>;

/** 대기 항목을 주문과 이을 때 보는 워커의 자리 */
export interface WorkerPlace {
  orderId: string;
  startedAt: string;
  /** 주문의 `owner/name` */
  repo?: string;
  /** 설정에 적힌 그 레포의 체크아웃 */
  repoPath?: string;
  worktreePath?: string;
  branch?: string;
}

/** 저장소에 남은 워커마다 작업 폴더와 레포, 브랜치를 모은다 */
export function workerPlaces(
  store: Pick<ConductorStore, 'dir' | 'snapshot' | 'workers'>,
  repoPaths: Readonly<Record<string, string>>,
): WorkerPlace[] {
  return store.workers().map((w) => {
    const repo = store.snapshot.orders[w.orderId]?.repo;
    const repoPath = repo === undefined ? undefined : findRepoPath(repoPaths, repo);
    const worktreePath = worktreeOf(w, readWorkerInfo(store.dir, w.id));
    return {
      orderId: w.orderId,
      startedAt: w.startedAt,
      ...(repo !== undefined ? { repo } : {}),
      ...(repoPath !== undefined ? { repoPath } : {}),
      ...(worktreePath !== undefined ? { worktreePath } : {}),
      ...(w.branch !== undefined ? { branch: w.branch } : {}),
    };
  });
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    // 정리된 워크트리는 폴더가 없다. 적힌 경로끼리는 그대로 맞춰 볼 수 있다
    return resolve(path);
  }
}

function sameBranch(item: DecisionPlace, workers: readonly WorkerPlace[]): WorkerPlace[] {
  const named = workers.filter((w) => w.branch !== undefined && w.branch === item.branch);
  if (named.length === 0) return [];
  const root = realPath(item.repoRoot);
  const origin = tryGit(root, ['remote', 'get-url', 'origin'], { config: GIT_READ_CONFIG })?.trim();
  return named.filter(
    ({ repo, repoPath }) =>
      (repoPath !== undefined && realPath(repoPath) === root) ||
      (repo !== undefined && Boolean(origin) && remoteMatches(origin!, repo)),
  );
}

/**
 * 사람 확인이나 막힌 태스크가 어느 주문의 것인지 찾는다. 작업 폴더로 먼저 찾고 없으면 레포와 브랜치로 찾는다.
 * 한 폴더를 여러 주문이 이어 썼으면 나중에 띄운 워커의 주문이다. 못 찾으면 null이다
 */
export function orderOfDecision(
  item: DecisionPlace,
  workers: readonly WorkerPlace[],
): string | null {
  const folder = realPath(item.worktreePath);
  const inFolder = workers.filter(
    (w) => w.worktreePath !== undefined && realPath(w.worktreePath) === folder,
  );
  const found = inFolder.length > 0 ? inFolder : sameBranch(item, workers);
  const [first, ...rest] = found;
  if (!first) return null;
  return rest.reduce((a, b) => (Date.parse(b.startedAt) > Date.parse(a.startedAt) ? b : a), first)
    .orderId;
}

export interface BlockingHumanEyeChecks {
  checks: HumanEyeCheck[];
  /** 목록을 못 읽었거나 깨진 목록을 옮겨 둔 이유. 있으면 막는 확인이 더 없다고 볼 수 없다 */
  unreadable?: string;
}

/** 이 주문의 머지를 막는 사람 확인. 답이 없거나 사람이 거절한 항목이다 */
export function blockingHumanEyeChecksForOrder(
  orderId: string,
  workers: readonly WorkerPlace[],
): BlockingHumanEyeChecks {
  try {
    const checks = listHumanEyeChecks().filter(
      (item) => item.answer !== 'approved' && orderOfDecision(item, workers) === orderId,
    );
    const backups = humanEyeBackups();
    if (backups.length === 0) return { checks };
    return {
      checks,
      unreadable: `깨진 사람 확인 목록을 옮겨 둔 파일이 있어 빠진 확인이 있을 수 있어요: ${backups.join(', ')}. 내용을 보고 남은 확인이 없으면 파일을 지우거나 다른 폴더로 옮겨 주세요`,
    };
  } catch (e) {
    return { checks: [], unreadable: withHint(e) };
  }
}

/**
 * merge 게이트를 승인하기 전에 그 주문의 사람 확인을 본다. 막는 확인이 있으면 던져서 게이트를 열어 둔다.
 * 목록을 못 읽었으면 사람이 직접 승인하는 자리라 막지 않고 경고만 한다
 */
export function assertHumanEyeClear(
  ctx: Pick<Ctx, 'store' | 'config' | 'warn'>,
  gate: Gate,
  decision: GateDecision,
): void {
  if (gate.type !== 'merge' || decision !== 'approved' || !gate.orderId) return;
  const { checks, unreadable } = blockingHumanEyeChecksForOrder(
    gate.orderId,
    workerPlaces(ctx.store, ctx.config.repoPaths),
  );
  if (unreadable) ctx.warn(`사람 확인이 남았는지 확인하지 못한 채 승인했어요: ${unreadable}`);
  const hold = humanEyeHold(checks);
  if (hold) throw new InputError(hold.gate);
}

function withHint(e: unknown): string {
  const hint = e instanceof GestaltError && e.recoveryHint ? `. ${e.recoveryHint}` : '';
  return `${errorMessage(e)}${hint}`;
}

/** 결정을 읽는 파일들. 화면이 다시 읽을 때를 가르는 스탬프에 쓴다 */
export function decisionSourcePaths(): string[] {
  return [pendingCommandsPath(), humanEyeChecksPath(), blockedTasksPath()];
}

export interface OpenDecisions {
  decisions: OpenDecision[];
  /** 못 읽은 목록과 이유. 있으면 decisions에 빠진 결정이 있을 수 있다 */
  warning?: string;
}

/**
 * 지금 답을 기다리는 결정. 한쪽 목록을 못 읽어도 다른 쪽은 돌려준다. tick은 끝나야 해서 이유를
 * warning으로 돌려준다.
 * 워커 자리를 모으려면 워커마다 파일을 읽어야 해서 함수로 넘기면 주문을 찾을 결정이 있을 때만 부른다
 */
export function readOpenDecisions(
  workers: readonly WorkerPlace[] | (() => readonly WorkerPlace[]) = [],
): OpenDecisions {
  const warnings: string[] = [];
  let places: readonly WorkerPlace[] | undefined;
  const ownerOf = (item: DecisionPlace): string | null => {
    places ??= typeof workers === 'function' ? workers() : workers;
    return orderOfDecision(item, places);
  };
  const read = (what: string, list: () => OpenDecision[]): OpenDecision[] => {
    try {
      return list();
    } catch (e) {
      warnings.push(`${what} 목록을 못 읽었어요: ${withHint(e)}`);
      return [];
    }
  };
  const decisions = [
    ...read('승인을 기다리는 명령', () =>
      listPendingCommands().map((item) => ({
        decision: pendingCommandDecision(item),
        createdAt: item.createdAt,
      })),
    ),
    ...read('답을 기다리는 사람 확인', () =>
      listHumanEyeChecks({ unansweredOnly: true }).map((item) => ({
        decision: { ...humanEyeDecision(item), owner: ownerOf(item) },
        // 다시 평가하면 앞 답이 무효라 새 결정으로 깨워야 한다
        createdAt: item.requestedAt,
      })),
    ),
    ...read('막힌 태스크', () =>
      listBlockedTasks({ unansweredOnly: true }).map((item) => ({
        decision: { ...blockedTaskDecision(item), owner: ownerOf(item) },
        createdAt: item.blockedAt,
      })),
    ),
  ];
  return { decisions, ...(warnings.length > 0 ? { warning: warnings.join(' / ') } : {}) };
}

const SEEN_KEY_PREFIX = 'decision:';

/**
 * wait가 이미 보여 준 결정인지 가르는 값. 승인 기록을 지운 뒤 같은 명령이 다시 올라오면 id가 같아서
 * 올라온 시각을 함께 쓴다. updatedAt은 같은 항목을 평가할 때마다 바뀌어서 쓰지 않는다
 */
export function decisionSeenKey({ decision, createdAt }: OpenDecision): string {
  return `${SEEN_KEY_PREFIX}${decision.id}@${createdAt}`;
}

export function isDecisionSeenKey(line: string): boolean {
  return line.startsWith(SEEN_KEY_PREFIX);
}

export const DECISION_KIND_LABEL: Record<DecisionKind, string> = {
  'command-approval': '명령 승인',
  'human-eye-check': '사람 확인',
  'blocked-task': '막힌 태스크',
};

function decisionLabel({ id, kind, owner }: Decision): string {
  // 명령 승인은 질문에 명령이 그대로 적혀 있고 주문에도 안 이어져서 종류를 덧붙이지 않는다
  if (kind === 'command-approval') return id;
  const label = DECISION_KIND_LABEL[kind];
  return owner === null ? `${id} [${label}]` : `${id} [${label}, 주문 ${owner}]`;
}

function answerFlags({ kind }: Decision): string {
  return kind === 'blocked-task'
    ? `--choose <${BLOCKED_TASK_CHOICES.join('|')}>`
    : '--approve 또는 --reject';
}

/** 결정을 사람이 읽을 줄로 편다. seen에 있는 결정은 질문 없이 id만 한 줄에 모은다 */
export function decisionLines(
  decisions: readonly OpenDecision[],
  seen: ReadonlySet<string> = new Set(),
): string[] {
  const lines: string[] = [];
  const waiting: string[] = [];
  for (const d of decisions) {
    const { id, question } = d.decision;
    if (seen.has(decisionSeenKey(d))) waiting.push(id);
    else
      lines.push(
        `결정: ${decisionLabel(d.decision)} ${question} (gestalt conductor decision resolve ${id} ${answerFlags(d.decision)})`,
      );
  }
  if (waiting.length > 0) lines.push(`답을 기다리는 결정: ${waiting.join(', ')}`);
  return lines;
}
