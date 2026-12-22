import {
  approvePendingCommand,
  listPendingCommands,
  printableCommand,
  rejectPendingCommand,
} from '#engine/execute/command-trust/pending.js';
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
      console.log(`  레포: ${item.repo}`);
      console.log(`  명령: ${printableCommand(item.command)}`);
      console.log(`  AC:   ${item.acIds.join(', ')}`);
      if (item.riskPatterns.length > 0) {
        console.log(`  위험: ${item.riskPatterns.join(', ')}`);
      }
    }
    console.log('\ngestalt commands approve <id> 또는 gestalt commands reject <id>로 답해 주세요');
  });
}

export function commandsApproveCommand(id: string): void {
  run(() => {
    const { pending, record } = approvePendingCommand(id);
    console.log(`승인했어요: ${printableCommand(pending.command)} (${pending.repo})`);
    console.log(
      record.exact
        ? '이 레포에서 글자까지 똑같은 명령만 믿어요'
        : '이 레포에서 이 명령으로 시작하는 명령도 같이 믿어요',
    );
  });
}

export function commandsRejectCommand(id: string): void {
  run(() => {
    const { pending } = rejectPendingCommand(id);
    console.log(`거절했어요: ${printableCommand(pending.command)} (${pending.repo})`);
    console.log('이 레포에서는 대기 목록에 다시 안 올라와요');
  });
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
