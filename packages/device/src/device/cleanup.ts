import { errorMessage } from '#core/core/errors.js';
import { log } from '#core/core/log.js';

/** 끊긴 기기에 보낸 정리 명령이 안 끝나도 작업이 붙잡히지 않게 하는 상한 */
const RELEASE_TIMEOUT_MS = 10_000;

/** 정리하지 못하고 남은 것 */
export interface Leftover {
  label: string;
  reason: string;
}

export interface TrackedResource {
  /** 지금 정리한다. 실패하면 던지고 작업이 끝날 때 한 번 더 시도한다 */
  release(): Promise<void>;
}

/** 이번 작업이 만든 세션과 임시 파일만 등록한다. 사용자가 미리 띄워 둔 것은 넣지 않는다 */
export interface CleanupRegistrar {
  track(label: string, release: () => Promise<void>): TrackedResource;
}

export interface CleanupScopeOptions {
  releaseTimeoutMs?: number;
}

interface Entry {
  label: string;
  release: () => Promise<void>;
}

export class CleanupScope implements CleanupRegistrar {
  private readonly entries = new Set<Entry>();
  private readonly timeoutMs: number;
  private closed = false;

  constructor(options: CleanupScopeOptions = {}) {
    this.timeoutMs = options.releaseTimeoutMs ?? RELEASE_TIMEOUT_MS;
  }

  track(label: string, release: () => Promise<void>): TrackedResource {
    const entry: Entry = { label, release };
    this.entries.add(entry);
    // 중단한 뒤에 늦게 끝난 호출이 등록한 것이다. 더 정리할 사람이 없어 바로 푼다
    if (this.closed) {
      this.releaseEntry(entry).catch((e: unknown) => {
        log(`${label} 정리를 못 했어요 (${errorMessage(e)})`);
      });
    }
    return { release: () => this.releaseEntry(entry) };
  }

  /** 나중에 만든 것부터 정리한다. 하나가 실패해도 나머지를 계속 정리하고 남은 것을 돌려준다 */
  async close(): Promise<Leftover[]> {
    this.closed = true;
    const leftovers: Leftover[] = [];
    for (const entry of [...this.entries].reverse()) {
      try {
        await this.releaseEntry(entry);
      } catch (e) {
        leftovers.push({ label: entry.label, reason: errorMessage(e) });
      }
    }
    return leftovers;
  }

  private async releaseEntry(entry: Entry): Promise<void> {
    if (!this.entries.has(entry)) return;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${this.timeoutMs}ms 안에 안 끝났어요`)),
        this.timeoutMs,
      );
    });
    try {
      await Promise.race([entry.release(), timeout]);
      this.entries.delete(entry);
    } finally {
      clearTimeout(timer);
    }
  }
}

export type WorkOutcome<T> =
  | { status: 'success'; value: T; leftovers: Leftover[] }
  | { status: 'aborted'; leftovers: Leftover[] }
  | { status: 'failed'; error: unknown; leftovers: Leftover[] };

export interface RunWithCleanupOptions extends CleanupScopeOptions {
  signal?: AbortSignal;
}

/**
 * 작업을 돌리고 성공, 중단, 실패 어느 쪽이든 등록된 것을 정리한 뒤 결과를 돌려준다.
 * 작업이 던진 에러는 failed에 싣는다. 다시 던지면 못 치운 것을 함께 알릴 수 없다.
 */
export async function runWithCleanup<T>(
  work: (scope: CleanupRegistrar) => Promise<T>,
  options: RunWithCleanupOptions = {},
): Promise<WorkOutcome<T>> {
  const { signal } = options;
  if (signal?.aborted) return { status: 'aborted', leftovers: [] };

  const scope = new CleanupScope(options);
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<{ status: 'aborted' }>((resolve) => {
    onAbort = () => resolve({ status: 'aborted' });
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  // work가 동기로 던져도 정리를 건너뛰지 않게 then 안에서 부른다
  const finished = Promise.resolve()
    .then(() => work(scope))
    .then(
      (value) => ({ status: 'success' as const, value }),
      (error: unknown) => ({ status: 'failed' as const, error }),
    );

  const outcome = await Promise.race([finished, aborted]);
  if (onAbort) signal?.removeEventListener('abort', onAbort);
  return { ...outcome, leftovers: await scope.close() };
}
