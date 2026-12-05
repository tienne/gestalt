import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildBlickHtml } from '#viewer/blick/build.js';
import { startBlickServer, type BlickServer } from '#viewer/blick/server.js';

export interface BlickCommandOptions {
  out?: string;
  all?: boolean;
  port?: string;
}

/** 127.0.0.1에 읽기 전용 서버를 띄우고 주소를 찍는다. 끝낼 때까지 기다리는 일은 부르는 쪽이 한다 */
export async function serveBlick(opts: BlickCommandOptions): Promise<BlickServer> {
  if (opts.port !== undefined && !/^\d{1,5}$/.test(opts.port)) {
    throw new Error(`--port는 0 이상의 정수여야 해요: ${opts.port}`);
  }
  const server = await startBlickServer({
    ...(opts.all ? { all: true } : {}),
    ...(opts.port !== undefined ? { port: Number(opts.port) } : {}),
  });
  console.log(`blick: ${server.url}`);
  console.log('1초마다 events.db를 다시 읽어요. Ctrl+C로 멈춰요.');
  return server;
}

/** `gestalt blick` — 실행 흐름 뷰어. events.db를 읽기만 한다 */
export async function blickCommand(opts: BlickCommandOptions): Promise<void> {
  if (opts.out) {
    const out = resolve(opts.out);
    const html = buildBlickHtml({ ...(opts.all ? { all: true } : {}) });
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
