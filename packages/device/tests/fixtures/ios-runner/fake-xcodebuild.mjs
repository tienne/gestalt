// xcodebuild test-without-building을 흉내 낸다. xctestrun 파일에 적힌 말대로 움직인다.
import console from 'node:console';
import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { setInterval } from 'node:timers';

const after = (name) => process.argv[process.argv.indexOf(name) + 1];
const mode = readFileSync(after('-xctestrun'), 'utf8').trim();
const token = process.env.TEST_RUNNER_GESTALT_TOKEN;
const port = Number(process.env.TEST_RUNNER_GESTALT_PORT);

// 진짜 xcodebuild도 결과 묶음 안의 로그에 환경변수를 적는다
const bundle = after('-resultBundlePath');
mkdirSync(bundle, { recursive: true });
writeFileSync(join(bundle, 'Staging.log'), `GESTALT_TOKEN=${token}`);

if (mode === 'fail') {
  console.log(`xcodebuild: error: 러너를 못 깔았다 GESTALT_TOKEN=${token}`);
  process.exit(65);
}
if (mode === 'deaf') {
  console.log(`xcodebuild: error: 기기가 잠겨 있다 GESTALT_TOKEN=${token}`);
  process.on('SIGTERM', () => {});
  setInterval(() => {}, 1000);
} else {
  const server = createServer((socket) => {
    socket.on('error', () => {});
    createInterface({ input: socket }).on('line', (line) => {
      const { nonce, token: given, method } = JSON.parse(line);
      const reply = (value) => socket.write(`${JSON.stringify(value)}\n`);
      if (nonce !== undefined) {
        const proof = createHmac('sha256', token).update(nonce).digest('hex');
        reply({ ok: true, result: { proof } });
        return;
      }
      if (given !== token) {
        reply({ ok: false, error: { code: 'unauthorized', message: '토큰이 달라요' } });
        return;
      }
      if (method === 'close') {
        writeFileSync(`${after('-xctestrun')}.closed`, '');
        socket.once('finish', () => process.exit(0));
      }
      reply({ ok: true, result: {} });
      if (method === 'close') socket.end();
    });
  });
  server.listen(port, '127.0.0.1');
}
