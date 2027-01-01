import { mkdtempSync, rmSync } from 'node:fs';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { callLocal, type LocalTransportError } from '#device/device/local-transport.js';
import { createSessionToken } from '#device/device/session-token.js';
import { decodeUsbmux } from '#device/device/usbmux.js';
import { FakeCompanion } from './fake-companion.js';

const UDID = '00000000-0000000000000001';
const PORT = 50_123;
const HEADER_BYTES = 16;

const device = (id: number, serial: string, connection: string) =>
  `<dict><key>DeviceID</key><integer>${id}</integer><key>MessageType</key><string>Attached</string>
  <key>Properties</key><dict><key>ConnectionType</key><string>${connection}</string>
  <key>EscapedFullServiceName</key><string>a &amp; b</string><key>Trusted</key><true/>
  <key>NetworkAddress</key><data>
  AAEC
  </data><key>SerialNumber</key><string>${serial}</string></dict></dict>`;
const devices = (...items: string[]) =>
  `<dict><key>DeviceList</key>${items.length === 0 ? '<array/>' : `<array>${items.join('')}</array>`}</dict>`;
const result = (code: number) =>
  `<dict><key>MessageType</key><string>Result</string><key>Number</key><integer>${code}</integer></dict>`;

function encode(body: string): Buffer {
  const xml = Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "x">\n<plist version="1.0">${body}</plist>`,
  );
  const header = Buffer.alloc(HEADER_BYTES);
  [HEADER_BYTES + xml.length, 1, 8, 1].forEach((v, i) => header.writeUInt32LE(v, i * 4));
  return Buffer.concat([header, xml]);
}

let dir: string;
let mux: Server;
let companion: FakeCompanion;
let token: string;
let asked: string[];
let list: string;
let connectCode: number;
let silent: boolean;

/** 이은 뒤에는 소켓을 기기의 포트에 그대로 잇는 usbmuxd처럼 군다 */
function serve(socket: Socket): void {
  socket.on('error', () => {});
  socket.once('data', (chunk) => {
    if (silent) return;
    const message = chunk.subarray(HEADER_BYTES).toString('utf8');
    asked.push(message);
    const reply = encode(message.includes('ListDevices') ? list : result(connectCode));
    // 응답은 나뉘어 올 수 있다
    socket.write(reply.subarray(0, 10));
    setTimeout(() => socket.write(reply.subarray(10)), 5);
    if (message.includes('ListDevices') || connectCode !== 0) return;
    const phone = connect(companion.endpoint.port, companion.endpoint.host);
    phone.on('error', () => {});
    socket.pipe(phone).pipe(socket);
  });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'mux-'));
  asked = [];
  list = devices(device(3, 'OTHER', 'USB'), device(7, UDID, 'USB'));
  connectCode = 0;
  silent = false;
  token = createSessionToken();
  companion = await FakeCompanion.start(token, () => ({ ok: true, result: '한글 응답' }));
  mux = createServer(serve);
  await new Promise<void>((resolve) => mux.listen(join(dir, 's'), resolve));
});
afterEach(async () => {
  await companion.stop();
  await new Promise((resolve) => mux.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});

function call(timeoutMs = 3_000): Promise<unknown> {
  const endpoint = { udid: UDID, port: PORT, socketPath: join(dir, 's') };
  return callLocal(endpoint, { token, method: 'read_tree' }, { timeoutMs });
}

async function failure(): Promise<LocalTransportError> {
  return call().then(
    () => {
      throw new Error('실패해야 하는 호출이 성공했다');
    },
    (e: unknown) => e as LocalTransportError,
  );
}

it('USB로 꽂은 기기의 포트에 이어 토큰을 확인하고 요청한다', async () => {
  expect(await call()).toBe('한글 응답');
  expect(asked).toHaveLength(2);
  expect(asked[1]).toContain('<key>DeviceID</key><integer>7</integer>');
  // 50123(0xC3CB)을 네트워크 바이트 순서로 적은 0xCBC3이다
  expect(asked[1]).toContain('<key>PortNumber</key><integer>52163</integer>');
  expect(asked.join()).not.toContain(token);
  expect(companion.handled).toEqual([{ method: 'read_tree', params: {} }]);
});

it('도구가 UDID의 하이픈을 빼고 알려줘도 같은 기기로 본다', async () => {
  list = devices(device(7, UDID.replace('-', ''), 'USB'));
  expect(await call()).toBe('한글 응답');
});

it.each([
  ['꽂힌 기기가 없으면', devices(), 'USB로 꽂힌 기기를 못 찾았어요'],
  ['Wi-Fi로만 보이면', devices(device(7, UDID, 'Network')), 'Wi-Fi로만'],
  ['목록이 없으면', result(1), '기기 목록을 안'],
  ['plist가 끊겼으면', '<dict><key>DeviceList</key><array>', '중간에 끊겼어요'],
])('%s 다른 기기로 보내지 않고 이유를 알린다', async (_, reply, message) => {
  list = reply;
  expect(await failure()).toMatchObject({
    code: 'connection_failed',
    message: expect.stringContaining(message),
    mayHaveRun: false,
  });
  expect(asked).toHaveLength(1);
});

it.each([
  [3, '아직 요청을 받지 않아요'],
  [2, '잇지 못했어요 (2)'],
])('기기의 포트에 못 이으면(%i) 처리되지 않았다고 알린다', async (code, message) => {
  connectCode = code;
  expect(await failure()).toMatchObject({
    code: 'connection_failed',
    message: expect.stringContaining(message),
    mayHaveRun: false,
  });
  expect(companion.received).toEqual([]);
});

it('usbmuxd가 답하지 않으면 제한 시간에 그만둔다', async () => {
  silent = true;
  await expect(call(100)).rejects.toMatchObject({ code: 'timeout', mayHaveRun: false });
});

it.each([8, 4 * 1024 * 1024 + 1])(
  '길이가 %i바이트라는 메시지는 기다리지 않고 거절한다',
  (length) => {
    const header = Buffer.alloc(HEADER_BYTES);
    header.writeUInt32LE(length);
    expect(() => decodeUsbmux(header)).toThrow('읽을 수 없어요');
  },
);
