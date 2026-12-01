import type { ConductorConfig } from './scheduler.js';
import type { ConductorStore } from './store.js';

/**
 * 명령 하나가 도는 동안 패키지 로직이 보는 실행 환경. CLI가 조립해서 넘긴다.
 *
 * 패키지 로직은 프로세스의 환경 변수와 작업 디렉토리, 표준 출력을 직접 읽거나 쓰지 않고 이 값만 쓴다.
 * 결과는 반환값이나 예외로 올리고 종료 코드는 CLI가 정한다.
 */
export interface Ctx {
  store: ConductorStore;
  config: ConductorConfig;
  env: NodeJS.ProcessEnv;
  cwd: string;
  /**
   * 결과와 따로 사람에게 알릴 중간 경고 한 줄을 받는다. CLI는 stderr에 받은 순서대로 찍는다.
   * 명령의 결과로 내보낼 값은 여기로 보내지 않고 반환값에 싣는다.
   */
  warn: (line: string) => void;
}

/**
 * 명령 하나가 CLI에 돌려주는 출력. `--json`이면 `json`만, 아니면 stdout에 찍을 줄만 채운다.
 * CLI가 받은 그대로 찍는다.
 */
export type CommandOutput = { json: unknown } | { lines: string[] };
