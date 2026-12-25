import { resolve } from 'node:path';
import type { Decision } from '#core/core/decision.js';
import type { AcCheckRun } from '#core/core/types.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { commandRepoKey } from '#engine/execute/command-trust/approvals.js';
import {
  listPendingCommands,
  pendingCommandDecision,
} from '#engine/execute/command-trust/pending.js';
import { blockedTaskDecision, listBlockedTasks } from '#engine/execute/blocked-task-pending.js';
import { humanEyeDecision, listHumanEyeChecks } from '#engine/execute/human-eye-pending.js';

/** 응답 하나에 싣는 결정 수. 명령 승인이 넘치면 `gestalt commands pending`으로 본다 */
const MAX_DECISIONS = 5;

export interface PendingDecisionFields {
  decisions?: Decision[];
  /** 상한에 걸려 안 실은 결정 수 */
  decisionsOmitted?: number;
  /** 대기 목록을 못 읽은 이유. 이 칸이 있으면 기다리는 결정이 더 있는지 모른다 */
  decisionsError?: string;
}

interface DatedDecision {
  /** 최근에 올라온 것부터 싣기 위한 시각 */
  at: string;
  decision: Decision;
}

/** 항목을 올린 폴더가 지워졌으면 git으로 레포를 못 찾는다. 하나 때문에 목록 전체를 잃지 않게 경로로 맞춘다 */
function repoKeyOrPath(repoRoot: string): string {
  try {
    return commandRepoKey(repoRoot);
  } catch (e) {
    log(`[decisions] could not resolve the repository, comparing paths: ${errorMessage(e)}`);
    return resolve(repoRoot);
  }
}

function waitingCommands(repoRoot: string): DatedDecision[] {
  return listPendingCommands({ repoRoot }).map((item) => ({
    at: item.updatedAt,
    decision: pendingCommandDecision(item),
  }));
}

/** 레포를 찾을 때마다 git을 띄운다. 같은 폴더에서 올린 항목이 여럿이어도 한 번만 찾는다 */
function inSameRepo<T extends { repoRoot: string }>(items: readonly T[], repoRoot: string): T[] {
  if (items.length === 0) return [];
  const keys = new Map(
    [...new Set([repoRoot, ...items.map((i) => i.repoRoot)])].map((r) => [r, repoKeyOrPath(r)]),
  );
  return items.filter((item) => keys.get(item.repoRoot) === keys.get(repoRoot));
}

function waitingHumanEyeChecks(repoRoot: string): DatedDecision[] {
  return inSameRepo(listHumanEyeChecks({ unansweredOnly: true }), repoRoot).map((item) => ({
    at: item.requestedAt,
    decision: humanEyeDecision(item),
  }));
}

function waitingBlockedTasks(repoRoot: string): DatedDecision[] {
  return inSameRepo(listBlockedTasks({ unansweredOnly: true }), repoRoot).map((item) => ({
    at: item.blockedAt,
    decision: blockedTaskDecision(item),
  }));
}

/**
 * 그 레포에서 사람을 기다리는 명령 승인과 눈 확인, 막힌 태스크를 응답에 실을 결정 칸으로 만든다. 최근에 올라온 것부터 싣는다.
 * 기다리는 게 없으면 칸을 안 만든다. 못 읽은 목록이 있으면 던지지 않고 이유를 싣고 나머지는 그대로 싣는다
 */
export function pendingDecisionFields(repoRoot: string = process.cwd()): PendingDecisionFields {
  const errors: string[] = [];
  const items = [waitingCommands, waitingHumanEyeChecks, waitingBlockedTasks].flatMap((list) => {
    try {
      return list(repoRoot);
    } catch (e) {
      errors.push(errorMessage(e));
      log(`[decisions] could not read a pending list: ${errorMessage(e)}`);
      return [];
    }
  });
  items.sort((a, b) => b.at.localeCompare(a.at));
  const omitted = Math.max(0, items.length - MAX_DECISIONS);
  return {
    ...(items.length > 0
      ? { decisions: items.slice(0, MAX_DECISIONS).map((i) => i.decision) }
      : {}),
    ...(omitted > 0 ? { decisionsOmitted: omitted } : {}),
    ...(errors.length > 0 ? { decisionsError: errors.join(' / ') } : {}),
  };
}

/** 끝 응답에 싣는 AC 검사 결과. 출력은 호스트가 이미 갖고 있어 뺀다 */
export function acCheckRunFields(runs: readonly AcCheckRun[] | undefined): {
  acCheckRuns?: Omit<AcCheckRun, 'output'>[];
} {
  if (!runs || runs.length === 0) return {};
  return { acCheckRuns: runs.map(({ output: _output, ...run }) => run) };
}
