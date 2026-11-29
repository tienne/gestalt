import { spawn, type SpawnOptions } from 'node:child_process';

export interface SpawnResult {
  /** 종료 코드. 시그널로 끝났으면 null이다 */
  status: number | null;
  stdout: string;
  stderr: string;
}

/**
 * 하위 프로세스를 띄우고 끝날 때까지 기다린다. `spawnSync`와 같은 꼴의 결과를 돌려준다.
 *
 * 동기 호출만 연달아 하는 테스트 파일은 그동안 이벤트 루프가 한 번도 안 돌아서 vitest
 * 워커가 메인 프로세스의 응답을 읽지 못한다. 파일을 병렬로 돌려 하위 프로세스가 느려지고
 * 그 시간이 60초를 넘으면 `Timeout calling "onTaskUpdate"` 에러가 난다.
 *
 * stdin은 `execFileSync`에 `stdio: 'ignore'`를 줬을 때처럼 비워 둔다.
 */
export function spawnAsync(
  command: string,
  args: string[],
  options: Omit<SpawnOptions, 'stdio'> = {},
): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout!.setEncoding('utf-8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr!.setEncoding('utf-8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}
