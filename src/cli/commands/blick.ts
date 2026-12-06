import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadConfig } from '#core/core/config.js';
import { resolveStateDir } from '#conductor/conductor/state-dir.js';
import { DEFAULT_BROWSE_PORT } from '#conductor/conductor-web/server.js';
import { SessionOrderIndex } from '#conductor/conductor-web/session-orders.js';
import { buildBlickHtml } from '#viewer/blick/build.js';
import type { OrderLinkSource } from '#viewer/blick/list-model.js';
import { blickDbPath } from '#viewer/blick/store.js';
import { DEFAULT_BLICK_PORT, startBlickServer, type BlickServer } from '#viewer/blick/server.js';
import { linkPortOf, movedPortNotice, portOf } from './port-flags.js';

export interface BlickCommandOptions {
  out?: string;
  all?: boolean;
  port?: string;
  /** '주문 보기' 링크가 갈 컨덕터 browse 포트 */
  conductorPort?: string;
}

function conductorStateDir(): string {
  return resolveStateDir(undefined, loadConfig().conductor, process.env);
}

/**
 * 컨덕터가 띄운 세션 행에 browse의 그 주문 상세로 가는 링크를 단다. viewer와 conductor는 서로 못 불러서
 * 둘을 다 아는 CLI가 잇는다. 상태 저장소가 없으면(컨덕터를 안 쓰는 자리) 색인이 비어 칸을 안 그리고
 * 저장소가 나중에 생기면 다시 띄우지 않아도 다음 갱신부터 칸이 뜬다
 */
export function conductorOrderLinks(
  browsePort: number,
  opts: { stateDir?: string; eventsDb?: string } = {},
): OrderLinkSource {
  const stateDir = opts.stateDir ?? conductorStateDir();
  const index = new SessionOrderIndex({ stateDir, eventsDb: opts.eventsDb ?? blickDbPath() });
  // 서버가 요청마다 stamp()를 부르고 접을 때 resolver()를 부른다. 그 사이 스탬프를 다시 구하지 않게 들고 있는다
  let seen: string | undefined;
  return {
    stamp: () => (seen = index.stamp()),
    resolver: () => {
      const lookup = index.lookup(seen);
      return (kind, id) => {
        const order = lookup(kind, id);
        return order
          ? { href: `http://127.0.0.1:${browsePort}/#order/${encodeURIComponent(order)}` }
          : undefined;
      };
    },
  };
}

/**
 * 127.0.0.1에 읽기 전용 서버를 띄우고 주소를 찍는다. 끝낼 때까지 기다리는 일은 부르는 쪽이 한다.
 * sources는 시험이 컨덕터 저장소와 events.db 자리를 넘기는 곳이다
 */
export async function serveBlick(
  opts: BlickCommandOptions,
  sources: { stateDir?: string; eventsDb?: string } = {},
): Promise<BlickServer> {
  const port = portOf('--port', opts.port);
  const stateDir = sources.stateDir ?? conductorStateDir();
  const orderLinks = conductorOrderLinks(
    linkPortOf('--conductor-port', opts.conductorPort) ?? DEFAULT_BROWSE_PORT,
    { stateDir, ...(sources.eventsDb ? { eventsDb: sources.eventsDb } : {}) },
  );
  const server = await startBlickServer({
    ...(opts.all ? { all: true } : {}),
    ...(port !== undefined ? { port } : {}),
    ...(sources.eventsDb ? { dbPath: sources.eventsDb } : {}),
    orderLinks,
  });
  console.log(`blick: ${server.url}`);
  console.log('1초마다 events.db를 다시 읽어요. Ctrl+C로 멈춰요.');
  // 컨덕터를 안 쓰는 자리에서는 browse를 띄울 일이 없어서 알리지 않는다
  const moved = existsSync(stateDir)
    ? movedPortNotice(
        port,
        server.port,
        DEFAULT_BLICK_PORT,
        'browse 실행 카드의 Blick 링크가 여기로 오게 하려면 Blick 포트를 넘겨서',
        `gestalt conductor browse --blick-port ${server.port}`,
      )
    : undefined;
  if (moved) console.error(moved);
  return server;
}

/** `gestalt blick` — 실행 흐름 뷰어. events.db를 읽기만 한다 */
export async function blickCommand(opts: BlickCommandOptions): Promise<void> {
  if (opts.out) {
    // 파일에는 '주문 보기' 링크를 싣지 않아서 컨덕터 포트가 쓰일 자리가 없다
    if (opts.conductorPort !== undefined)
      console.error('--out에는 --conductor-port를 쓰지 않아요. 무시하고 파일만 뽑아요.');
    const out = resolve(opts.out);
    const html = buildBlickHtml(opts.all ? { all: true } : {});
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, html, 'utf8');
    console.log(out);
    return;
  }
  let server: BlickServer;
  try {
    server = await serveBlick(opts);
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
