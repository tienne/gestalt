import { readWorkerInfo, worktreeOf } from '../conductor/activity.js';
import { nextWorkerStarts, workerPlace } from '../conductor/stage-sources.js';
import type { ConductorSnapshot, Order, Worker } from '../conductor/types.js';
import type { StageOrderInput } from './stage.js';

/**
 * 스냅샷 하나에 묶인 워커 자리. 워커별 워크트리 경로, 같은 워크트리를 다음에 쓴 워커의 시작 시각,
 * 주문별 워커 목록(최신이 앞)을 처음 물을 때 구해 둔다. 스냅샷이 바뀌면 통째로 새로 만든다.
 * browse 상세와 Blick의 '주문 보기' 링크가 같은 자리로 세션을 찾게 둘이 함께 쓴다
 */
export class OrderPlaces {
  private readonly byWorker = new Map<string, Set<string>>();
  private until: Map<string, string> | undefined;
  private byOrder: Map<string, Worker[]> | undefined;

  constructor(
    readonly snapshot: ConductorSnapshot,
    private readonly stateDir: string,
  ) {}

  /** 워커가 쓴 워크트리 경로(링크와 실경로) */
  worktree(w: Worker): Set<string> {
    let paths = this.byWorker.get(w.id);
    if (!paths) {
      paths = workerPlace(w, worktreeOf(w, readWorkerInfo(this.stateDir, w.id))).paths;
      this.byWorker.set(w.id, paths);
    }
    return paths;
  }

  /** 주문의 워커. 최신 워커가 앞이다. 돌려준 배열은 캐시라 고치지 않는다 */
  workers(order: Order): readonly Worker[] {
    if (!this.byOrder) {
      const byOrder = new Map<string, Worker[]>();
      for (const w of Object.values(this.snapshot.workers)) {
        const list = byOrder.get(w.orderId);
        if (list) list.push(w);
        else byOrder.set(w.orderId, [w]);
      }
      for (const list of byOrder.values())
        list.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      this.byOrder = byOrder;
    }
    return this.byOrder.get(order.id) ?? [];
  }

  input(order: Order): StageOrderInput {
    this.until ??= nextWorkerStarts(Object.values(this.snapshot.workers), (w) => this.worktree(w));
    const until = this.until;
    return {
      order,
      places: this.workers(order).map((w) => {
        const u = until.get(w.id);
        return { worker: w, paths: this.worktree(w), ...(u ? { until: u } : {}) };
      }),
      checkpoint: this.snapshot.checkpoints[order.id],
    };
  }
}
