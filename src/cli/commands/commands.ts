import { isExactOnly } from '#engine/execute/command-trust/approvals.js';
import {
  approvalScopeNote,
  approvePendingCommand,
  listPendingCommands,
  printableCommand,
  rejectPendingCommand,
} from '#engine/execute/command-trust/pending.js';
import { workerSession } from '#conductor/conductor/conductor-session.js';
import { resolveStateDir } from '#conductor/conductor/state-dir.js';
import { readWorkers } from '#conductor/conductor/store.js';
import { loadConfig } from '#core/core/config.js';
import { GestaltError, errorMessage } from '#core/core/errors.js';

/** `gestalt commands`. 평가가 믿지 못해 안 돌린 명령을 사람이 보고 승인하거나 거절한다 */

export function commandsPendingCommand(opts: { json?: boolean }): void {
  run(() => {
    const items = listPendingCommands();
    if (opts.json) {
      console.log(JSON.stringify(items, null, 2));
      return;
    }
    if (items.length === 0) {
      console.log('승인을 기다리는 명령이 없어요');
      return;
    }
    for (const item of items) {
      console.log(item.id);
      console.log(`  레포: ${printableCommand(item.repo)}`);
      console.log(`  명령: ${printableCommand(item.command)}`);
      console.log(`  AC:   ${item.acIds.join(', ')}`);
      if (item.riskPatterns.length > 0) {
        console.log(`  위험: ${item.riskPatterns.join(', ')}`);
      }
      const exact = isExactOnly(item.command, item.repoRoot);
      console.log(`  범위: ${approvalScopeNote(item.command, exact)}`);
    }
    console.log('\ngestalt commands approve <id> 또는 gestalt commands reject <id>로 답해 주세요');
  });
}

export function commandsApproveCommand(id: string): void {
  run(() => {
    assertNotWorker('approve', id);
    const { pending, record } = approvePendingCommand(id);
    console.log(
      `승인했어요: ${printableCommand(pending.command)} (${printableCommand(pending.repo)})`,
    );
    console.log(approvalScopeNote(record.command, record.exact));
  });
}

export function commandsRejectCommand(id: string): void {
  run(() => {
    assertNotWorker('reject', id);
    const { pending } = rejectPendingCommand(id);
    console.log(
      `거절했어요: ${printableCommand(pending.command)} (${printableCommand(pending.repo)})`,
    );
    console.log('이 레포에서는 대기 목록에 다시 안 올라와요');
  });
}

/**
 * 컨덕터 워커가 제 명령을 스스로 승인하거나 거절하는 사고를 막는다. 판별 기준은 컨덕터 전용 명령과 같다.
 * 워커 여부를 확인할 수 없으면 통과시키지 않는다.
 */
function assertNotWorker(action: 'approve' | 'reject', id: string): void {
  const scope = { env: process.env, cwd: process.cwd() };
  const session = workerSession(scope, () => {
    try {
      return readWorkers(resolveStateDir(undefined, loadConfig().conductor, process.env));
    } catch (e) {
      throw new Error(
        `컨덕터 상태 저장소를 못 읽어서 여기가 워커 세션인지 확인할 수 없어요. 그래서 답을 안 받았어요: ${errorMessage(e)}`,
        { cause: e },
      );
    }
  });
  if (!session) return;
  const workerId = session.by === 'env' ? session.workerId : session.worker.id;
  throw new Error(
    `여기는 워커 ${workerId}의 세션이라 명령을 승인하거나 거절할 수 없어요. 사람이 쓰는 터미널이나 컨덕터 세션에서 \`gestalt commands ${action} ${id}\`를 불러 주세요`,
  );
}

function run(body: () => void): void {
  try {
    body();
  } catch (e) {
    console.error(errorMessage(e));
    if (e instanceof GestaltError && e.recoveryHint) console.error(e.recoveryHint);
    process.exitCode = 1;
  }
}
