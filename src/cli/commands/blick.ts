import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadConfig } from '#core/core/config.js';
import { resolveStateDir } from '#conductor/conductor/state-dir.js';
import { blickDbPath } from '#viewer/blick/store.js';
import { browseOrderOptions, writeSnapshotFile } from './conductor-results.js';
import { portOf } from './port-flags.js';
import {
  movedPortLine,
  renderViewerFile,
  startViewerServer,
  type ViewerServer,
  type ViewerSources,
} from './viewer-server.js';

export interface BlickCommandOptions {
  out?: string;
  all?: boolean;
  port?: string;
  /** 합치기 전 '주문 보기' 링크가 갈 browse 포트. 이제 같은 페이지 주문 탭으로 가서 받기만 하고 안 쓴다 */
  conductorPort?: string;
}

/** 세션 탭으로 여는 합친 뷰어 자리. sources는 시험이 컨덕터 저장소와 events.db 자리를 넘기는 곳이다 */
function blickSources(
  opts: BlickCommandOptions,
  sources: { stateDir?: string; eventsDb?: string },
): ViewerSources {
  const stateDir =
    sources.stateDir ?? resolveStateDir(undefined, loadConfig().conductor, process.env);
  const eventsDb = sources.eventsDb ?? blickDbPath();
  return {
    first: 's',
    sessionAll: opts.all === true,
    eventsDb,
    order: browseOrderOptions(stateDir, eventsDb),
  };
}

/**
 * 127.0.0.1에 합친 뷰어를 세션 탭으로 띄우고 주소를 찍는다. 끝낼 때까지 기다리는 일은 부르는 쪽이 한다
 */
export async function serveBlick(
  opts: BlickCommandOptions,
  sources: { stateDir?: string; eventsDb?: string } = {},
): Promise<ViewerServer> {
  const port = portOf('--port', opts.port);
  const server = await startViewerServer({
    ...blickSources(opts, sources),
    ...(port !== undefined ? { port } : {}),
  });
  console.log(`blick: ${server.url}`);
  console.log('1초마다 events.db를 다시 읽어요. Ctrl+C로 멈춰요.');
  const moved = movedPortLine(server);
  if (moved) console.error(moved);
  return server;
}

/** `gestalt blick` — 실행 흐름 뷰어. events.db와 컨덕터 저장소를 읽기만 한다 */
export async function blickCommand(
  opts: BlickCommandOptions,
  sources: { stateDir?: string; eventsDb?: string } = {},
): Promise<void> {
  if (opts.out) {
    try {
      const out = resolve(opts.out);
      const html = renderViewerFile(blickSources(opts, sources));
      mkdirSync(dirname(out), { recursive: true });
      writeSnapshotFile(out, html);
      console.log(out);
    } catch (e) {
      console.error(`blick 파일을 못 뽑았어요: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    }
    return;
  }
  let server: ViewerServer;
  try {
    server = await serveBlick(opts, sources);
  } catch (e) {
    console.error(`blick 서버를 못 띄웠어요: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
    return;
  }
  process.once('SIGINT', () => {
    void server.close().finally(() => process.exit(0));
  });
  await new Promise<void>(() => {});
}
