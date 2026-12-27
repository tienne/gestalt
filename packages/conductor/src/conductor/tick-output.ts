import { decisionLines } from './decisions.js';
import { rateLimitLine } from './engine.js';
import { handoffNotice } from './handoff.js';
import { handoffCloseLine } from './handoff-close.js';
import type { JsonOption } from './order-commands.js';
import type { HumanOwnedChange } from './ownership.js';
import type { CommandOutput } from './run-context.js';
import { tickJson } from './tick.js';
import type { WaitTickOutcome } from './wait.js';
import type { WaitReport } from './wait-run.js';

const HUMAN_OWNED_TO: Record<HumanOwnedChange['to'], string> = {
  merged: '사람이 머지했어요. 머지 뒤 처리를 이어요',
  cancelled: 'PR이 머지 없이 닫혀 취소했어요',
  parked: '오래 안 움직여 parked로 내렸어요',
};

export function humanOwnedLine(h: HumanOwnedChange): string {
  return `${h.orderId}${h.prRef ? ` (${h.prRef})` : ''}: ${HUMAN_OWNED_TO[h.to]}`;
}

/** tick 결과를 사람이 읽을 줄로 편다. tick 명령과 wait의 짧은 결과가 같이 쓴다. seen은 wait가 이미 보여 준 결정이다 */
export function tickLines(
  { report, decisions = [], handoff, handoffClose }: WaitTickOutcome,
  seen?: ReadonlySet<string>,
): string[] {
  const lines: string[] = [];
  const handoffLine = handoffNotice(handoff);
  if (report.skipped) {
    lines.push(`건너뛰었어요${report.errors[0] ? `: ${report.errors[0]}` : ' (감시 간격 안)'}`);
    lines.push(...decisionLines(decisions, seen));
    // 대기 목록을 못 읽었다는 경고가 빠지면 기다리는 결정이 없는 것처럼 보인다
    for (const w of report.warnings) lines.push(`경고: ${w}`);
    for (const r of handoffClose) lines.push(handoffCloseLine(r));
    if (handoffLine) lines.push(handoffLine);
    return lines;
  }
  const c = report.counts;
  lines.push(
    `대기 ${c.queued}, 진행 ${c.running}, 게이트 ${c.openGates}, 새 주문 ${report.created.length}, 띄움 ${report.launched.length}`,
  );
  for (const a of report.hostActions) lines.push(`할 일: ${JSON.stringify(a)}`);
  lines.push(...decisionLines(decisions, seen));
  for (const l of report.rateLimited) lines.push(`${l.orderId} ${rateLimitLine(l)}`);
  for (const h of report.humanOwned) lines.push(humanOwnedLine(h));
  for (const d of report.deployTargets)
    lines.push(
      d.outcome === 'recorded'
        ? `배포 성공 기록: ${d.orderId} (배포 주문 ${d.deployOrderId})`
        : `배포 기록 건너뜀: ${d.orderId} (${d.reason ?? '-'})`,
    );
  for (const p of report.postDeployNotChecked)
    lines.push(`운영 상태 확인 안 함: ${p.orderId} ${p.environment} (${p.reason})`);
  for (const w of report.warnings) lines.push(`경고: ${w}`);
  for (const e of report.errors) lines.push(`오류: ${e}`);
  if (report.idleTicks > 0) lines.push(`변화 없는 tick ${report.idleTicks}번째`);
  for (const r of handoffClose) lines.push(handoffCloseLine(r));
  if (handoffLine) lines.push(handoffLine);
  return lines;
}

/** tick 명령의 출력 */
export function tickOutput(outcome: WaitTickOutcome, opts: JsonOption): CommandOutput {
  if (opts.json) return { json: tickJson(outcome) };
  return { lines: tickLines(outcome) };
}

/** wait가 끝났을 때의 출력. 결과가 짧으면 마지막 tick 결과를 싣고 길면 보고서 파일 자리만 알린다 */
export function waitOutput(
  opts: JsonOption,
  { result, full, inline, seen, reportFile }: WaitReport,
): CommandOutput {
  const minutes = Math.round(result.elapsedMs / 60_000);
  if (opts.json)
    return {
      json: {
        reason: result.reason,
        reasons: result.reasons,
        ticks: result.ticks,
        elapsedSec: Math.round(result.elapsedMs / 1000),
        ...(full ? { reportFile } : {}),
        ...(inline ? { tick: tickJson(result.last!, seen) } : {}),
      },
    };
  if (result.reason === 'superseded')
    return { lines: ['다른 wait가 이어받아 이 wait는 끝났어요. 다시 띄우지 않아요'] };
  if (result.reason === 'timeout')
    return {
      lines: [`할 일 없이 ${minutes}분 지나 끝났어요(tick ${result.ticks}번). 다시 띄워 주세요`],
    };
  const head = `할 일이 생겨 끝났어요: ${result.reasons.join(', ')} (tick ${result.ticks}번, ${minutes}분)`;
  if (!inline) return { lines: [head, `결과가 길어 파일로 뒀어요: ${reportFile}`] };
  return { lines: [head, ...tickLines(result.last!, seen)] };
}
