import { lstatSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { renderViewerFile, type ViewerSources } from './viewer-server.js';
import { writeTextAtomic } from '#core/core/json-file.js';

/**
 * 두 탭을 다 실은 HTML 한 장을 그려 file에 쓰고 쓴 절대 경로를 돌려준다. `blick --out`과 `browse --out`이 함께 쓴다.
 * 다 그린 뒤에 쓰므로 읽다가 던지면 출력 자리에 아무것도 안 남는다. 종료 코드는 부르는 쪽이 정한다
 */
export function writeViewerFile(file: string, sources: ViewerSources): string {
  const out = resolve(file);
  const html = renderViewerFile(sources);
  mkdirSync(dirname(out), { recursive: true });
  writeSnapshotFile(out, html);
  return out;
}

// 상태 저장소 경로와 워커 보고가 실린 파일이라 남이 미리 걸어 둔 링크를 따라 다른 자리를 덮지 않는다.
// 같은 디렉토리에 새 이름으로 만든 뒤 옮겨서 쓰다 끊겨도 반쯤 쓴 파일이 출력 자리에 남지 않는다
export function writeSnapshotFile(out: string, html: string): void {
  if (lstatSync(out, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`출력 경로가 심링크라 쓰지 않아요: ${out}`);
  }
  writeTextAtomic(out, html, { mode: 0o600 });
}
