/**
 * scripts/ 아래 명령 파일이 같이 쓰는 진입점 판정과 생성물 쓰기 틀.
 * 테스트가 import만 해서는 명령이 돌지 않게 진입점을 가른다. 생성 스크립트는 쓰기와 --check 처리를 finishGenerated 하나로 끝낸다.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 이 모듈이 `tsx <파일>`로 직접 실행됐는지 본다. import.meta.url을 넘긴다 */
export function isDirectRun(metaUrl: string, argv1: string | undefined = process.argv[1]): boolean {
  return argv1 !== undefined && argv1 !== '' && resolve(argv1) === fileURLToPath(metaUrl);
}

/** 파일이 없으면 undefined다. 생성물을 처음 뽑는 자리와 낡은 자리를 가를 때 쓴다 */
export function readIfExists(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, 'utf-8') : undefined;
}

export interface GeneratedOutput {
  /** --check로 돌았는지 */
  check: boolean;
  /** 디스크의 생성물이 원본과 어긋났는지 */
  outdated: boolean;
  /** 생성물을 쓰고 알릴 문구를 돌려준다. --check가 아닐 때만 부른다 */
  write: () => string;
  /** --check에서 어긋났을 때 문구 */
  staleMessage: string;
  /** --check에서 최신일 때 문구 */
  freshMessage: string;
}

/** --check면 어긋났을 때 1로 끝내고 맞으면 알리기만 한다. 아니면 쓴다 */
export function finishGenerated(output: GeneratedOutput): void {
  if (!output.check) {
    console.log(output.write());
    return;
  }
  if (output.outdated) {
    console.error(output.staleMessage);
    process.exit(1);
  }
  console.log(output.freshMessage);
}
