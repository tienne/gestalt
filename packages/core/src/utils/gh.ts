import { execFileSync, type StdioOptions } from 'node:child_process';

export interface RunGhOptions {
  cwd?: string;
  timeoutMs?: number;
  /** 기본은 execFileSync 기본값(1MB)이다. PR 스레드처럼 출력이 큰 호출만 올린다 */
  maxBuffer?: number;
  /** 기본은 'pipe'다. gh가 쓰는 오류 글을 부모 stderr로 안 흘리려면 stderr를 'ignore'로 준다 */
  stdio?: StdioOptions;
  /** 기본은 부모 프로세스 env다. GH_TOKEN도 여기로만 넘긴다 */
  env?: NodeJS.ProcessEnv;
  /** true면 env에 GH_PROMPT_DISABLED=1을 얹어 인증이 없을 때 대화형 프롬프트로 멈추지 않게 한다 */
  promptDisabled?: boolean;
}

/**
 * gh CLI를 돌려 stdout을 문자열로 돌려준다. 실패하면 execFileSync 예외를 그대로 던진다.
 * 옵션을 안 주면 execFileSync 기본 동작과 같다.
 */
export function runGh(args: readonly string[], opts: RunGhOptions = {}): string {
  const env = opts.promptDisabled
    ? { ...(opts.env ?? process.env), GH_PROMPT_DISABLED: '1' }
    : opts.env;
  return execFileSync('gh', [...args], {
    encoding: 'utf-8',
    ...(opts.cwd === undefined ? {} : { cwd: opts.cwd }),
    ...(opts.timeoutMs === undefined ? {} : { timeout: opts.timeoutMs }),
    ...(opts.maxBuffer === undefined ? {} : { maxBuffer: opts.maxBuffer }),
    ...(opts.stdio === undefined ? {} : { stdio: opts.stdio }),
    ...(env === undefined ? {} : { env }),
  });
}
