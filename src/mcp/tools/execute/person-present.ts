import { loadConfig } from '#core/core/config.js';
import type { ExecuteSession } from '#core/core/types.js';
import { assertHumanApprover, BotApprovalError } from '#conductor/conductor/approval-caller.js';
import { workerSession } from '#conductor/conductor/conductor-session.js';
import { resolveStateDir } from '#conductor/conductor/state-dir.js';
import { readWorkers } from '#conductor/conductor/store.js';

/**
 * 사람 확인에 답할 사람이 있는 세션인지 본다. 워커나 봇 채팅이면 던진다. `gestalt conductor decision resolve`와
 * 같은 판정에 세션이 적어 둔 폴더를 더 본다. MCP 서버의 작업 폴더가 워커 워크트리와 다를 수 있어서다
 */
export async function assertPersonPresent(
  session: Pick<ExecuteSession, 'codeGraphRepoRoot' | 'origin'>,
  cwd: string | undefined,
  retry: string,
): Promise<void> {
  const { env } = process;
  const config = loadConfig().conductor;
  try {
    await assertHumanApprover({ env, cwd: process.cwd(), config }, retry);
  } catch (e) {
    if (!(e instanceof BotApprovalError)) throw e;
    throw new Error(
      `봇 채팅에서는 사람 확인에 답할 수 없어요. 운영자 터미널에서 \`${retry}\`를 불러 주세요`,
      { cause: e },
    );
  }
  const folders = [cwd, session.codeGraphRepoRoot, session.origin?.worktreePath].filter(
    (folder) => folder !== undefined,
  );
  const workers = readWorkers(resolveStateDir(undefined, config, env));
  if (folders.some((folder) => workerSession({ env, cwd: folder }, () => workers)))
    throw new Error(
      `워커가 쓰는 워크트리의 세션이라 사람 답으로 받을 수 없어요. 사람이 쓰는 터미널이나 컨덕터 세션에서 \`${retry}\`를 불러 주세요`,
    );
}
