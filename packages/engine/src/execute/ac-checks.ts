import type {
  AcCheckCommand,
  AcCheckDowngradeReason,
  AcCheckReport,
  AcCheckRun,
  AcHumanVerdict,
  EvaluationResult,
  EvidenceFailure,
  ExecuteSession,
  ScoreAdjustmentReason,
  Spec,
} from '#core/core/types.js';
import type { UnfinishedAc } from './task-breaker.js';
import { findAc } from '#core/core/ac-refs.js';
import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';
import { judgeCommands, type CommandJudgement } from './command-trust/judge.js';
import { syncPendingCommands } from './command-trust/pending.js';
import { canHideFailure } from './command-trust/shell-split.js';

/**
 * command AC를 어떻게 판정할지 정하고 호스트가 보고한 결과를 AC id로 기록한다.
 *
 * 명령은 호스트가 돌린다. 여기서는 믿는 명령만 골라 요청하고 보고를 요청과 대조한다.
 */

export interface PlanAcChecksInput {
  sessionId: string;
  /** 명령을 돌릴 레포 루트 */
  repoRoot: string;
  /** 실행 시작 커밋. 못 잡은 세션이면 null이다 */
  baseCommit: string | null;
  /** 결과를 보고 판정할 사람이 있는지 */
  humanPresent: boolean;
}

export interface AcCheckPlan {
  runs: AcCheckRun[];
  /**
   * 판정은 했지만 사람이 알아야 할 문제. 믿는 명령 출처나 대기 목록을 못 읽은 이유와
   * 시작 커밋이 없어 레포에 적힌 명령을 못 본 사실이 들어간다
   */
  warnings: string[];
}

function commandAcs(spec: Spec): AcCheckCommand[] {
  return spec.acceptanceCriteria.flatMap((ac) =>
    ac.verifyBy === 'command' ? [{ acId: ac.id, run: ac.check.run, judge: ac.check.judge }] : [],
  );
}

function downgradeReason(
  ac: AcCheckCommand,
  judgement: CommandJudgement,
  humanPresent: boolean,
): AcCheckDowngradeReason | undefined {
  if (judgement.rejected) return 'rejected-command';
  if (judgement.verdict === 'dangerous') return 'risky-command';
  if (judgement.verdict !== 'trusted') return 'unknown-command';
  if (ac.judge === 'human') return humanPresent ? undefined : 'human-judge-unattended';
  // 같은 문자열을 승인한 사람은 그 종료 코드로 판정하는 것까지 받아들였다고 본다
  if (canHideFailure(ac.run) && !judgement.approvedExactly) return 'masked-exit-code';
  return undefined;
}

/**
 * 지금 스펙의 command AC를 하나씩 판정한다. 앞 평가의 판정은 안 본다.
 * 믿지 못한 명령은 이번 평가에서만 manual로 낮추고 승인 대기 목록에 올린다.
 */
export function planAcChecks(spec: Spec, input: PlanAcChecksInput): AcCheckPlan {
  const acs = commandAcs(spec);
  if (acs.length === 0) return { runs: [], warnings: [] };
  const judgements = judgeCommands(
    acs.map((ac) => ac.run),
    { repoRoot: input.repoRoot, baseCommit: input.baseCommit },
  );
  const warnings = judgements[0]!.sourceErrors.map((e) => `믿는 명령 출처를 못 읽었어요: ${e}`);

  const judged = acs.map((ac, i) => ({
    ac,
    judgement: judgements[i]!,
    reason: downgradeReason(ac, judgements[i]!, input.humanPresent),
  }));
  if (input.baseCommit === null && judged.some((j) => j.reason === 'unknown-command')) {
    warnings.push(
      '실행 시작 커밋을 쓸 수 없어 레포에 적힌 믿는 명령을 확인하지 못했어요. 로컬에서 승인한 명령만 돌려요',
    );
  }
  const pendingIds = recordPending(judged, input, warnings);
  for (const w of warnings) log(`[evaluate] ${w}`);
  const runs = judged.map(({ ac, judgement, reason }): AcCheckRun => {
    if (!reason) {
      return { acId: ac.acId, run: ac.run, effectiveVerifyBy: 'command', judgedBy: ac.judge };
    }
    const pendingId = pendingIds.get(judgement.command);
    return {
      acId: ac.acId,
      run: ac.run,
      effectiveVerifyBy: 'manual',
      downgradeReason: reason,
      ...(pendingId ? { pendingId } : {}),
      result: 'manual',
    };
  });
  return { runs, warnings };
}

function recordPending(
  judged: {
    ac: AcCheckCommand;
    judgement: CommandJudgement;
    reason?: AcCheckDowngradeReason;
  }[],
  input: PlanAcChecksInput,
  warnings: string[],
): Map<string, string> {
  try {
    const items = syncPendingCommands(input.repoRoot, {
      add: judged
        .filter(({ reason }) => reason && reason !== 'human-judge-unattended')
        .map(({ ac, judgement }) => ({
          command: judgement.command,
          acId: ac.acId,
          sessionId: input.sessionId,
          segments: judgement.unknownFragments,
          riskPatterns: [...new Set(judgement.dangers.map((d) => d.pattern))],
        })),
      settled: judged
        .filter(({ judgement }) => judgement.verdict === 'trusted')
        .map(({ judgement }) => judgement.command),
    });
    return new Map(items.map((i) => [i.command, i.id]));
  } catch (e) {
    // 대기 목록을 못 써도 명령은 이미 manual로 낮췄다. 무인 실행을 멈추지 않는다
    warnings.push(`승인 대기 목록에 못 올렸어요: ${errorMessage(e)}`);
    return new Map();
  }
}

/** 호스트에게 돌리라고 요청할 검사 */
export function requestedAcChecks(runs: readonly AcCheckRun[]): AcCheckCommand[] {
  return runs.flatMap((r) =>
    r.effectiveVerifyBy === 'command' && r.judgedBy
      ? [{ acId: r.acId, run: r.run, judge: r.judgedBy }]
      : [],
  );
}

/** 요청한 검사와 보고를 AC id로 맞춰본다. 빠졌거나 다른 명령이거나 요청에 없으면 사유를 돌려준다 */
export function findAcCheckMismatches(
  requested: readonly AcCheckCommand[],
  reports: readonly AcCheckReport[],
): string[] {
  const mismatches: string[] = [];
  const expected = new Map(requested.map((r) => [r.acId, r.run.trim()]));
  const seen = new Set<string>();
  for (const report of reports) {
    const run = expected.get(report.acId);
    if (run === undefined) {
      mismatches.push(`${report.acId}: not requested (got "${report.run}")`);
    } else if (seen.has(report.acId)) {
      mismatches.push(`${report.acId}: reported more than once`);
    } else if (report.run.trim() !== run) {
      mismatches.push(`${report.acId}: expected "${run}", got "${report.run}"`);
    }
    seen.add(report.acId);
  }
  for (const [acId, run] of expected) {
    if (!seen.has(acId)) mismatches.push(`${acId}: missing (expected "${run}")`);
  }
  return mismatches;
}

/** 보고를 기록에 붙인다. 종료 코드로 판정하는 검사만 여기서 결과가 정해진다 */
export function applyAcCheckReports(
  runs: readonly AcCheckRun[],
  reports: readonly AcCheckReport[],
): AcCheckRun[] {
  const byId = new Map(reports.map((r) => [r.acId, r]));
  return runs.map((run) => {
    const report = run.effectiveVerifyBy === 'command' ? byId.get(run.acId) : undefined;
    if (!report) return run;
    const reported = { ...run, exitCode: report.exitCode, output: report.output };
    if (run.judgedBy === 'human') return reported;
    return { ...reported, result: report.exitCode === 0 ? 'passed' : 'failed' };
  });
}

/**
 * 사람이 답하기 전에는 결과가 안 나오는 검사. 명령 승인이나 사람 판정을 기다린다.
 * 거절된 명령은 이미 답이 나온 것이라 뺀다
 */
export function waitsForPerson(run: AcCheckRun): boolean {
  return run.effectiveVerifyBy === 'manual' && run.downgradeReason !== 'rejected-command';
}

/** 돌리기는 했고 사람 판정을 기다리는 검사 */
export function awaitingHumanVerdict(runs: readonly AcCheckRun[]): AcCheckRun[] {
  return runs.filter((r) => r.judgedBy === 'human' && r.result === undefined);
}

/** 사람 판정을 기다리는 검사와 답이 하나씩 맞는지 본다 */
export function findHumanVerdictMismatches(
  runs: readonly AcCheckRun[],
  verdicts: readonly AcHumanVerdict[],
): string[] {
  const waiting = new Set(awaitingHumanVerdict(runs).map((r) => r.acId));
  const seen = new Set<string>();
  const mismatches: string[] = [];
  for (const v of verdicts) {
    if (!waiting.has(v.acId)) mismatches.push(`${v.acId}: not waiting for a human verdict`);
    else if (seen.has(v.acId)) mismatches.push(`${v.acId}: judged more than once`);
    seen.add(v.acId);
  }
  for (const acId of waiting) {
    if (!seen.has(acId)) mismatches.push(`${acId}: missing human verdict`);
  }
  return mismatches;
}

export function applyHumanVerdicts(
  runs: readonly AcCheckRun[],
  verdicts: readonly AcHumanVerdict[],
): AcCheckRun[] {
  const byId = new Map(verdicts.map((v) => [v.acId, v.passed]));
  return runs.map((run) => {
    const passed = byId.get(run.acId);
    if (passed === undefined) return run;
    return { ...run, result: passed ? 'passed' : 'failed' };
  });
}

function failureGap(run: AcCheckRun): string {
  return run.judgedBy === 'human'
    ? `${run.acId}: 사람이 검사 결과를 보고 실패로 판정했다(${run.run})`
    : `${run.acId}: 검사 명령이 exit ${run.exitCode}로 실패했다(${run.run})`;
}

function evidenceGap(f: EvidenceFailure): string {
  const which = f.itemIndex === undefined ? '' : ` ${f.itemIndex + 1}번째 항목`;
  return `${f.acId}: 근거${which} 확인에 실패했다(${f.message})`;
}

/**
 * 실패한 명령 검사와 틀린 근거, 막히거나 건너뛰어 못 끝낸 태스크를 호스트의 평가에 반영한다. 그 AC의 satisfied를
 * false로 내리고 총점을 충족한 AC 비율로 막는다. 한 AC가 여러 사유에 걸려도 한 번만 센다.
 * 통과한 검사로 satisfied를 올리지는 않는다. 명령이 못 보는 빈틈을 호스트가 찾았을 수 있다.
 */
export function enforceAcCheckResults(
  spec: Spec,
  result: EvaluationResult,
  runs: readonly AcCheckRun[],
  evidenceFailures: readonly EvidenceFailure[] = [],
  unfinished: readonly Pick<UnfinishedAc, 'acId' | 'gap'>[] = [],
): EvaluationResult {
  // 이 칸은 서버가 만든다. 호스트가 실어 보낸 값은 버린다
  const { scoreAdjustment: _reported, ...submitted } = result;
  const gapsById = new Map<string, string[]>();
  const reasons: Record<string, ScoreAdjustmentReason[]> = {};
  const lower = (acId: string, reason: ScoreAdjustmentReason, gap: string) => {
    gapsById.set(acId, [...(gapsById.get(acId) ?? []), gap]);
    const recorded = (reasons[acId] ??= []);
    if (!recorded.includes(reason)) recorded.push(reason);
  };
  for (const run of runs) if (run.result === 'failed') lower(run.acId, 'ac_check', failureGap(run));
  for (const f of evidenceFailures) lower(f.acId, 'evidence', evidenceGap(f));
  for (const u of unfinished) lower(u.acId, 'unfinished_task', u.gap);
  if (gapsById.size === 0) return submitted;

  const overridden = new Set<string>();
  const unsatisfied = new Set<string>();
  const verifications = submitted.verifications.map((v) => {
    const acId = findAc(spec, v)?.ac.id;
    if (acId === undefined) return v;
    const gaps = gapsById.get(acId);
    if (gaps || !v.satisfied) unsatisfied.add(acId);
    if (!gaps) return v;
    if (v.satisfied) overridden.add(acId);
    return { ...v, satisfied: false, gaps: [...gaps, ...v.gaps] };
  });
  const total = spec.acceptanceCriteria.length;
  const satisfied = spec.acceptanceCriteria.filter((ac) => !unsatisfied.has(ac.id)).length;
  const appliedScore = Math.min(submitted.overallScore, satisfied / total);
  return {
    ...submitted,
    verifications,
    overallScore: appliedScore,
    scoreAdjustment: {
      reportedScore: submitted.overallScore,
      appliedScore,
      overriddenAcIds: [...overridden],
      reasons,
    },
  };
}

/**
 * 가장 최근 평가에서 명령 검사에 실패한 AC가 있는지 본다. 있으면 점수가 기준을 넘어도 성공이 아니다.
 *
 * 재평가를 시작하면 acCheckRuns가 새 판정으로 바뀌어 결과 칸이 비고 evaluationResult는 앞 평가 것이 남는다.
 * 그사이 앞 평가의 점수만 보고 성공으로 끝나지 않게 scoreAdjustment도 본다. 틀린 근거로만 내렸으면 성공을 막지 않는다.
 * reasons가 없는 옛 기록은 명령 검사 실패만 내리던 때의 것이다.
 */
export function hasFailedAcCheck(
  session: Pick<ExecuteSession, 'acCheckRuns' | 'evaluationResult'>,
): boolean {
  if ((session.acCheckRuns ?? []).some((r) => r.result === 'failed')) return true;
  const adjustment = session.evaluationResult?.scoreAdjustment;
  if (!adjustment) return false;
  return (
    !adjustment.reasons || Object.values(adjustment.reasons).some((r) => r.includes('ac_check'))
  );
}
