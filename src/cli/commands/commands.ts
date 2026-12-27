import { isExactOnly } from '#engine/execute/command-trust/approvals.js';
import {
  approvalScopeNote,
  approvePendingCommand,
  listPendingCommands,
  printableCommand,
  rejectionScopeNote,
  rejectPendingCommand,
} from '#engine/execute/command-trust/pending.js';
import { assertHumanApprover } from '#conductor/conductor/approval-caller.js';
import { loadConfig } from '#core/core/config.js';
import { GestaltError, errorMessage } from '#core/core/errors.js';

/** `gestalt commands`. 평가나 컨덕터의 배포 뒤 확인이 믿지 못해 안 돌린 명령을 사람이 보고 승인하거나 거절한다 */

export function commandsPendingCommand(opts: { json?: boolean }): Promise<void> {
  return run(() => {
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

export function commandsApproveCommand(id: string): Promise<void> {
  return run(async () => {
    await assertApprover('approve', id);
    const { pending, record } = approvePendingCommand(id);
    console.log(
      `승인했어요: ${printableCommand(pending.command)} (${printableCommand(pending.repo)})`,
    );
    console.log(approvalScopeNote(record.command, record.exact));
  });
}

export function commandsRejectCommand(id: string): Promise<void> {
  return run(async () => {
    await assertApprover('reject', id);
    const { pending } = rejectPendingCommand(id);
    console.log(
      `거절했어요: ${printableCommand(pending.command)} (${printableCommand(pending.repo)})`,
    );
    console.log(rejectionScopeNote(pending.command));
  });
}

function assertApprover(action: 'approve' | 'reject', id: string): Promise<void> {
  return assertHumanApprover(
    { env: process.env, cwd: process.cwd(), config: loadConfig().conductor },
    `gestalt commands ${action} ${id}`,
  );
}

async function run(body: () => void | Promise<void>): Promise<void> {
  try {
    await body();
  } catch (e) {
    console.error(errorMessage(e));
    if (e instanceof GestaltError && e.recoveryHint) console.error(e.recoveryHint);
    process.exitCode = 1;
  }
}
