import { createServer } from 'node:net';

/** 요청 한 줄을 받아 `answer`가 돌려준 줄 하나로 답하고 연결을 닫는 가짜 peer 데몬 */
export async function startFakePeerDaemon(
  sock: string,
  answer: (req: { op: string }) => string,
): Promise<{ close(): Promise<void> }> {
  const server = createServer((c) => {
    c.setEncoding('utf8');
    let buf = '';
    c.on('data', (d: string) => {
      buf += d;
      const nl = buf.indexOf('\n');
      if (nl === -1) return;
      c.end(answer(JSON.parse(buf.slice(0, nl)) as { op: string }) + '\n');
    });
  });
  await new Promise<void>((r) => server.listen(sock, () => r()));
  return { close: () => new Promise<void>((r) => server.close(() => r())) };
}
