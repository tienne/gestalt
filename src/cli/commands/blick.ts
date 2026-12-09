import { loadConfig } from '#core/core/config.js';
import { resolveStateDir } from '#conductor/conductor/state-dir.js';
import { blickDbPath } from '#viewer/blick/store.js';
import { browseOrderOptions } from './conductor-results.js';
import { portOf } from './port-flags.js';
import { writeViewerFile } from './viewer-file.js';
import {
  movedPortLine,
  startViewerServer,
  type ViewerServer,
  type ViewerSources,
} from './viewer-server.js';

export interface BlickCommandOptions {
  out?: string;
  all?: boolean;
  port?: string;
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
      console.log(writeViewerFile(opts.out, blickSources(opts, sources)));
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

let shared: Promise<ViewerServer> | undefined;

/**
 * 이 프로세스에 하나만 띄워 두는 뷰어. MCP의 open_projection이 그림을 열 때 쓴다.
 * 서버가 프로세스를 붙잡지 않게 unref로 띄운다. 띄우다 실패하면 다음 호출이 다시 띄운다
 */
export function sharedBlickServer(): Promise<ViewerServer> {
  shared ??= startViewerServer({ ...blickSources({}, {}), unref: true }).catch((e: unknown) => {
    shared = undefined;
    throw e;
  });
  return shared;
}

/**
 * 뷰어를 띄우고 그 주소로 run을 돌린다. run이 false를 내면 바로 내리고 true면 Ctrl+C까지 띄워 둔다.
 * `structure render --open`과 `structure bookmark open`이 그림을 열고 화면을 지키는 데 쓴다
 */
export async function holdBlickServer(run: (url: string) => Promise<boolean>): Promise<void> {
  let server: ViewerServer;
  try {
    server = await startViewerServer(blickSources({}, {}));
  } catch (e) {
    console.error(`blick 서버를 못 띄웠어요: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
    return;
  }
  let keep = false;
  try {
    keep = await run(server.url);
  } finally {
    if (!keep) await server.close();
  }
  if (!keep) return;
  console.log('Blick 화면을 띄워 뒀어요. Ctrl+C로 멈춰요.');
  process.once('SIGINT', () => {
    void server.close().finally(() => process.exit(0));
  });
  await new Promise<void>(() => {});
}
