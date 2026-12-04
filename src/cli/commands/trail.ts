import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildTrailHtml } from '#viewer/trail/build.js';

export interface TrailCommandOptions {
  out?: string;
  all?: boolean;
}

/** `gestalt trail` — 실행 흐름 뷰어. events.db를 읽기만 한다 */
export function trailCommand(opts: TrailCommandOptions): void {
  if (!opts.out) {
    console.error('지금은 --out <파일>로 HTML을 뽑는 방식만 있어요.');
    process.exitCode = 1;
    return;
  }
  const out = resolve(opts.out);
  const html = buildTrailHtml({ ...(opts.all ? { all: true } : {}) });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html, 'utf8');
  console.log(out);
}
