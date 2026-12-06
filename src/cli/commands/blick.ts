import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadConfig } from '#core/core/config.js';
import { resolveStateDir } from '#conductor/conductor/state-dir.js';
import { DEFAULT_BROWSE_PORT } from '#conductor/conductor-web/server.js';
import { SessionOrderIndex } from '#conductor/conductor-web/session-orders.js';
import { buildBlickHtml } from '#viewer/blick/build.js';
import type { OrderLinkSource } from '#viewer/blick/list-model.js';
import { blickDbPath } from '#viewer/blick/store.js';
import { startBlickServer, type BlickServer } from '#viewer/blick/server.js';

export interface BlickCommandOptions {
  out?: string;
  all?: boolean;
  port?: string;
  /** '주문 보기' 링크가 갈 컨덕터 browse 포트 */
  conductorPort?: string;
}

/** 포트 플래그 값을 읽는다. 0은 아무 빈 포트다. 비었으면 undefined라 부르는 쪽이 기본 포트를 고른다 */
export function portOf(flag: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d{1,5}$/.test(value) || Number(value) > 65535) {
    throw new Error(`${flag}는 0부터 65535 사이의 정수여야 해요: ${value}`);
  }
  return Number(value);
}

/**
 * 컨덕터가 띄운 세션 행에 browse의 그 주문 상세로 가는 링크를 단다. viewer와 conductor는 서로 못 불러서
 * 둘을 다 아는 CLI가 잇는다. 상태 저장소가 없으면(컨덕터를 안 쓰는 자리) 칸을 아예 안 그린다
 */
export function conductorOrderLinks(
  browsePort: number,
  opts: { stateDir?: string; eventsDb?: string } = {},
): OrderLinkSource | undefined {
  const stateDir = opts.stateDir ?? resolveStateDir(undefined, loadConfig().conductor, process.env);
  if (!existsSync(stateDir)) return undefined;
  const index = new SessionOrderIndex({ stateDir, eventsDb: opts.eventsDb ?? blickDbPath() });
  return {
    stamp: () => index.stamp(),
    resolver: () => {
      const lookup = index.lookup();
      return (kind, id) => {
        const order = lookup(kind, id);
        return order
          ? { href: `http://127.0.0.1:${browsePort}/#order/${encodeURIComponent(order)}` }
          : undefined;
      };
    },
  };
}

function linksOf(opts: BlickCommandOptions): OrderLinkSource | undefined {
  return conductorOrderLinks(portOf('--conductor-port', opts.conductorPort) ?? DEFAULT_BROWSE_PORT);
}

/** 127.0.0.1에 읽기 전용 서버를 띄우고 주소를 찍는다. 끝낼 때까지 기다리는 일은 부르는 쪽이 한다 */
export async function serveBlick(opts: BlickCommandOptions): Promise<BlickServer> {
  const port = portOf('--port', opts.port);
  const orderLinks = linksOf(opts);
  const server = await startBlickServer({
    ...(opts.all ? { all: true } : {}),
    ...(port !== undefined ? { port } : {}),
    ...(orderLinks ? { orderLinks } : {}),
  });
  console.log(`blick: ${server.url}`);
  console.log('1초마다 events.db를 다시 읽어요. Ctrl+C로 멈춰요.');
  return server;
}

/** `gestalt blick` — 실행 흐름 뷰어. events.db를 읽기만 한다 */
export async function blickCommand(opts: BlickCommandOptions): Promise<void> {
  if (opts.out) {
    let orderLinks: OrderLinkSource | undefined;
    try {
      orderLinks = linksOf(opts);
    } catch (e) {
      console.error(`blick 파일을 못 뽑았어요: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
      return;
    }
    const out = resolve(opts.out);
    const html = buildBlickHtml({
      ...(opts.all ? { all: true } : {}),
      ...(orderLinks ? { orderLinks } : {}),
    });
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
