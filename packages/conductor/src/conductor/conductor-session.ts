import { assertCanSpawn, workerAt } from './launcher.js';
import type { Ctx } from './run-context.js';

/**
 * 컨덕터 전용 명령(tick, gate resolve, order add, order remove, deploy report, queue add)을 워커 안에서 부르면 거절한다.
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
  assertCanSpawn(ctx.env);
  const w = workerAt(ctx.cwd, ctx.store.workers());
  if (w)
    throw new Error(
      `여기는 워커 ${w.id}(${w.orderId})의 워크트리라 \`gestalt conductor ${command}\`를 못 불러요. 컨덕터 세션에서 불러 주세요`,
    );
}
