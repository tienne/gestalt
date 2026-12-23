import { NestedSpawnRefused, WORKER_ENV, workerAt } from './launcher.js';
import type { Ctx } from './run-context.js';
import type { Worker } from './types.js';

export type WorkerSession = { by: 'env'; workerId: string } | { by: 'worktree'; worker: Worker };

/**
 * 지금 세션이 워커인지 본다. 워커면 무엇으로 알았는지와 함께 돌려준다.
 *
 * 환경 변수에 워커 id가 있으면 저장소를 안 읽는다. 저장소가 깨졌어도 워커인 건 이미 알기 때문이다.
 */
export function workerSession(
  scope: Pick<Ctx, 'env' | 'cwd'>,
  workers: () => readonly Worker[],
): WorkerSession | undefined {
  const workerId = scope.env[WORKER_ENV];
  if (workerId) return { by: 'env', workerId };
  const worker = workerAt(scope.cwd, workers());
  return worker && { by: 'worktree', worker };
}

/**
 * 컨덕터 전용 명령(tick, gate resolve, order add, order remove, deploy report, queue add 등)을 워커 안에서 부르면 거절한다.
 *
 * 환경 변수는 호스트가 git 워크트리 세션을 열 때 넣어 준 경우에만 있다. 오르카 워커는 환경이
 * 컨덕터와 같아서 작업 디렉토리가 살아 있는 워커의 워크트리 안인지로 가른다. 서브에이전트는
 * 컨덕터와 같은 자리, 같은 환경이라 여기서 못 막고 지시서 규칙에만 기댄다. 사고를 막는 장치이지
 * 적대적인 워커를 막는 경계는 아니다.
 */
export function assertConductorSession(
  ctx: Pick<Ctx, 'store' | 'env' | 'cwd'>,
  command: string,
): void {
  const session = workerSession(ctx, () => ctx.store.workers());
  if (!session) return;
  if (session.by === 'env') throw new NestedSpawnRefused(session.workerId);
  const w = session.worker;
  throw new Error(
    `여기는 워커 ${w.id}(${w.orderId})의 워크트리라 \`gestalt conductor ${command}\`를 못 불러요. 컨덕터 세션에서 불러 주세요`,
  );
}

/**
 * 워커 세션에서 다른 워커 이름으로 보고나 체크포인트를 남기면 거절한다.
 *
 * `GESTALT_CONDUCTOR_WORKER_ID`는 git 워크트리 런처가 세션을 열 때만 넣는다. 오르카와 서브에이전트
 * 워커는 이 값이 없어서 여기서 못 막는다. 실수로 남의 id를 적는 걸 막는 장치다.
 */
export function assertOwnWorkerId(ctx: Pick<Ctx, 'env'>, worker: string): void {
  const self = ctx.env['GESTALT_CONDUCTOR_WORKER_ID'];
  if (self && self !== worker) {
    throw new Error(`이 세션은 워커 ${self}라 ${worker} 이름으로 못 남겨요`);
  }
}
