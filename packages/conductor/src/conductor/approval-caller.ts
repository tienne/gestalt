import { errorMessage } from '#core/core/errors.js';
import { botCaller } from './bot-owner.js';
import { workerSession } from './conductor-session.js';
import type { Ctx } from './run-context.js';
import { resolveStateDir } from './state-dir.js';
import { readWorkers } from './store.js';

export interface ApprovalScope extends Pick<Ctx, 'env' | 'cwd'> {
  config: Pick<Ctx['config'], 'stateDir'>;
  /** 부른 쪽이 `--state-dir`로 고른 저장소 */
  stateDir?: string;
}

class BotApprovalError extends Error {
  constructor() {
    super(
      '봇 채팅에서는 명령 승인을 못 받아요. 운영자 터미널에서 gestalt commands pending으로 확인하고 답해 주세요',
    );
    this.name = 'BotApprovalError';
  }
}

/**
 * 명령 승인과 거절은 사람만 한다. 워커 세션이나 봇 채팅에서 부르면 던진다.
 * `gestalt commands approve`, `reject`와 `gestalt conductor decision resolve`가 같이 쓴다.
 *
 * 고른 저장소와 플래그 없이 정해지는 저장소를 함께 보는 건 워커 기록 때문이다. 고른 저장소만 보면
 * 빈 폴더를 `--state-dir`로 준 워커가 통과한다. 봇 채팅인지는 Orca에 묻는다. 그 확인이 실패하면
 * 두 저장소의 운영 봇 기록도 본다. 어느 하나라도 못 읽으면 통과시키지 않는다.
 *
 * @param retry 사람이 다시 부를 명령
 */
export async function assertHumanApprover(scope: ApprovalScope, retry: string): Promise<void> {
  const defaultDir = resolveStateDir(undefined, scope.config, scope.env);
  const dirs = [...new Set([scope.stateDir ?? defaultDir, defaultDir])];
  const session = workerSession(scope, () => {
    try {
      return dirs.flatMap(readWorkers);
    } catch (e) {
      throw new Error(
        `컨덕터 상태 저장소를 못 읽어서 여기가 워커 세션인지 확인할 수 없어요. 그래서 답을 안 받았어요: ${errorMessage(e)}`,
        { cause: e },
      );
    }
  });
  if (session) {
    const workerId = session.by === 'env' ? session.workerId : session.worker.id;
    throw new Error(
      `여기는 워커 ${workerId}의 세션이라 명령을 승인하거나 거절할 수 없어요. 사람이 쓰는 터미널이나 컨덕터 세션에서 \`${retry}\`를 불러 주세요`,
    );
  }
  if (await botCaller(scope.env, dirs)) throw new BotApprovalError();
}

/** 사람 확인에 쓰는 assertHumanApprover. 명령 승인 목록에는 사람 확인이 없어 봇 채팅의 안내를 바꾼다 */
export async function assertHumanEyeApprover(scope: ApprovalScope, retry: string): Promise<void> {
  try {
    await assertHumanApprover(scope, retry);
  } catch (e) {
    if (!(e instanceof BotApprovalError)) throw e;
    throw new Error(
      `봇 채팅에서는 사람 확인에 답할 수 없어요. 운영자 터미널에서 \`${retry}\`를 불러 주세요`,
      { cause: e },
    );
  }
}
