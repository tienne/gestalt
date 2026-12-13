/**
 * 그 pid의 프로세스가 아직 있는가. 신호 0은 아무것도 안 보내고 존재만 묻는다.
 * 남의 프로세스라 신호 권한이 없으면(EPERM) 프로세스는 있는 것으로 본다.
 */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** 이벤트 루프를 막고 ms만큼 기다린다. 동기 경로에서만 쓴다 */
export function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
