import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildIosBuiltinTransport,
  findBuiltBuiltinTransport,
} from '#device/device/ios/builtin-build.js';
import { BuiltinTransport } from '#device/device/ios/builtin-transport.js';
import { type CommandRunner } from '#device/device/command.js';
import { DeviceError } from '#device/device/types.js';

const UDID = [8, 16].map((length) => 'A'.repeat(length)).join('-');
const SERVICE = 'com.apple.example';
const PAYLOAD = 'fixture bytes';

let temp: string;
let connections: BuiltinTransport[];

beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), 'builtin-transport-test-'));
  connections = [];
});

afterEach(async () => {
  await Promise.all(connections.map((connection) => connection.close()));
  vi.unstubAllEnvs();
  rmSync(temp, { recursive: true, force: true });
});

function fakeBridge(
  body: string,
  { version = 1, connect = 'send({ transport: "usb" });' } = {},
): string {
  const path = join(temp, 'bridge with space');
  writeFileSync(
    path,
    `#!/usr/bin/env node
const fs = require('node:fs');
const readline = require('node:readline');
const input = readline.createInterface({ input: process.stdin });
input.on('line', (line) => {
  const request = JSON.parse(line);
  const send = (result) => reply({ result });
  const fail = (code, unknown) => reply({ error: { code, unknown } });
  function reply(fields) {
    const data = JSON.stringify({ version: ${version}, id: request.id, ...fields }) + '\\n';
    process.stdout.write(data.slice(0, 7));
    setImmediate(() => process.stdout.write(data.slice(7)));
  }
  if (request.op === 'hello') return send(null);
  if (request.op === 'connect') { ${connect} return; }
  ${body}
});
`,
    { mode: 0o700 },
  );
  return path;
}

async function open(executable: string, timeoutMs?: number): Promise<BuiltinTransport> {
  const session = await BuiltinTransport.connect({ executable, udid: UDID, timeoutMs });
  connections.push(session);
  return session;
}

describe('iOS USB 브리지 통신', () => {
  it('버전을 맞추고 지정한 기기의 서비스에서 raw와 XPC 데이터를 주고받는다', async () => {
    const bridge = fakeBridge(
      `
      switch (request.op) {
        case 'services': send([{ name: '${SERVICE}', usesRemoteXpc: true }]); break;
        case 'open': send(request.service === '${SERVICE}' ? (request.mode === 'raw' ? 1 : 2) : 0); break;
        case 'write':
        case 'send_xpc': fs.writeFileSync(${JSON.stringify(join(temp, 'written'))}, JSON.stringify(request)); send(null); break;
        case 'read':
        case 'receive_xpc':
          fs.writeFileSync(${JSON.stringify(join(temp, 'received'))}, JSON.stringify(request));
          send(Buffer.from('${PAYLOAD}').toString('base64')); break;
        case 'close': send(null); break;
      }
      `,
      {
        connect: `send(request.udid === ${JSON.stringify(UDID)} ? { transport: 'usb' } : {});`,
      },
    );
    const connection = await open(bridge);
    expect(connection.transport).toBe('usb');
    expect(await connection.listServices()).toEqual([{ name: SERVICE, usesRemoteXpc: true }]);

    const raw = await connection.openService(SERVICE, 'raw');
    await connection.write(raw, Buffer.from(PAYLOAD));
    expect(JSON.parse(readFileSync(join(temp, 'written'), 'utf8'))).toMatchObject({
      op: 'write',
      channel: raw,
      data: Buffer.from(PAYLOAD).toString('base64'),
    });
    expect((await connection.read(raw, PAYLOAD.length)).toString()).toBe(PAYLOAD);
    expect(JSON.parse(readFileSync(join(temp, 'received'), 'utf8'))).toMatchObject({
      op: 'read',
      channel: raw,
      length: PAYLOAD.length,
    });
    await connection.closeService(raw);

    const xpc = await connection.openService(SERVICE, 'xpc');
    await connection.sendXpc(
      xpc,
      {
        type: 'dictionary',
        value: {
          usage: { type: 'unsigned', value: '4' },
          metadata: { type: 'null' },
        },
      },
      true,
    );
    expect(JSON.parse(readFileSync(join(temp, 'written'), 'utf8'))).toMatchObject({
      op: 'send_xpc',
      channel: xpc,
      reply: true,
      message: {
        type: 'dictionary',
        value: {
          usage: { type: 'unsigned', value: '4' },
          metadata: { type: 'null' },
        },
      },
    });
    for (const stream of ['reply', 'root'] as const) {
      expect((await connection.receiveXpc(xpc, stream)).toString()).toBe(PAYLOAD);
      expect(JSON.parse(readFileSync(join(temp, 'received'), 'utf8'))).toMatchObject({
        op: 'receive_xpc',
        channel: xpc,
        stream,
      });
    }
  });

  it('UDID가 없거나 유효하지 않으면 브리지를 시작하지 않는다', async () => {
    for (const udid of ['', ' ' + UDID, 'host.example:1234']) {
      await expect(
        BuiltinTransport.connect({ executable: join(temp, 'missing'), udid }),
      ).rejects.toMatchObject({
        code: 'invalid_request',
        outcome: 'not_sent',
      });
    }
  });

  it('지정한 기기가 USB에 없으면 그대로 실패한다', async () => {
    const bridge = fakeBridge('', { connect: "fail('usb_not_found', false);" });
    await expect(open(bridge)).rejects.toMatchObject({
      code: 'usb_not_found',
      outcome: 'rejected',
    });
  });

  it('프로토콜 버전이 어긋나면 기기 연결 요청을 보내지 않는다', async () => {
    const marker = join(temp, 'connected');
    const bridge = fakeBridge('', {
      version: 2,
      connect: `fs.writeFileSync(${JSON.stringify(marker)}, 'connect');`,
    });
    await expect(open(bridge)).rejects.toMatchObject({ code: 'version_mismatch' });
    expect(existsSync(marker)).toBe(false);
  });

  it('시간이 지나도 조작 요청을 다시 보내지 않고 이미 보냈는지 구분한다', async () => {
    const marker = join(temp, 'requests');
    const bridge = fakeBridge(`fs.appendFileSync(${JSON.stringify(marker)}, request.op + '\\n');`);
    const connection = await open(bridge, 500);
    const write = connection.write(1, Buffer.from(PAYLOAD));
    const timedOut = expect(write).rejects.toMatchObject({ code: 'timeout', outcome: 'unknown' });
    await expect(connection.write(1, Buffer.from(PAYLOAD))).rejects.toMatchObject({
      code: 'busy',
      outcome: 'not_sent',
    });
    await timedOut;
    await expect(connection.write(1, Buffer.from(PAYLOAD))).rejects.toMatchObject({
      code: 'timeout',
      outcome: 'not_sent',
    });
    expect(readFileSync(marker, 'utf8')).toBe('write\n');
  });

  it('USB 분리와 브리지 자체 종료를 구분한다', async () => {
    const disconnected = await open(fakeBridge("fail('usb_disconnected', true);"));
    await expect(disconnected.write(1, Buffer.from(PAYLOAD))).rejects.toMatchObject({
      code: 'usb_disconnected',
      outcome: 'unknown',
    });
    await disconnected.close();
    const crashed = await open(fakeBridge('process.exit(2);'));
    await expect(crashed.read(1, 4)).rejects.toMatchObject({
      code: 'bridge_exited',
      outcome: 'unknown',
    });
  });

  it('송신 뒤 다음 응답을 읽기 전에 USB가 끊겨도 실행 여부를 모른다고 돌려준다', async () => {
    const bridge = fakeBridge(`
      if (request.op === 'write' || request.op === 'send_xpc') send(null);
      else if (request.op === 'read' && request.length === 1) send('QQ==');
      else fail('usb_disconnected', false);
    `);
    const raw = await open(bridge);
    await raw.write(1, Buffer.from(PAYLOAD));
    await expect(raw.read(1, 1)).resolves.toEqual(Buffer.from('A'));
    await expect(raw.read(1, 4)).rejects.toMatchObject({
      code: 'usb_disconnected',
      outcome: 'unknown',
    });

    const xpc = await open(bridge);
    await xpc.sendXpc(1, { type: 'null' }, true);
    await expect(xpc.receiveXpc(1, 'reply')).rejects.toMatchObject({
      code: 'usb_disconnected',
      outcome: 'unknown',
    });
  });

  it('하위 USB 쓰기 실패는 unknown으로 보고 다음 요청은 브리지에 보내지 않는다', async () => {
    const trace = join(temp, 'tunnel-requests');
    const bridge = fakeBridge(`
      fs.appendFileSync(${JSON.stringify(trace)}, request.op + '\\n');
      fail('tunnel_write_failed', true);
    `);
    const connection = await open(bridge);
    await expect(connection.sendXpc(1, { type: 'null' }, true)).rejects.toMatchObject({
      code: 'tunnel_write_failed',
      outcome: 'unknown',
    });
    await expect(connection.write(1, Buffer.from(PAYLOAD))).rejects.toMatchObject({
      code: 'tunnel_write_failed',
      outcome: 'not_sent',
    });
    expect(readFileSync(trace, 'utf8')).toBe('send_xpc\n');
  });

  it('이전 송신의 응답을 잃은 경우와 고장 난 터널에 보내지 않은 다음 요청을 구분한다', async () => {
    const connection = await open(
      fakeBridge(`
      if (request.op === 'write') send(null);
      else fail('tunnel_write_failed', false);
    `),
    );
    await connection.write(1, Buffer.from(PAYLOAD));
    await expect(connection.read(1, 4)).rejects.toMatchObject({
      code: 'tunnel_write_failed',
      outcome: 'unknown',
    });
    await expect(connection.read(1, 4)).rejects.toMatchObject({
      code: 'tunnel_write_failed',
      outcome: 'not_sent',
    });
  });

  it('유효하지 않은 XPC 실수는 거절하고 연결을 유지한다', async () => {
    const connection = await open(
      fakeBridge(`
      if (request.op === 'send_xpc' && request.message.value === null) {
        fail('invalid_request', false);
      } else {
        send([]);
      }
    `),
    );
    await expect(
      connection.sendXpc(1, { type: 'double', value: Number.NaN }, true),
    ).rejects.toMatchObject({ code: 'invalid_request', outcome: 'rejected' });
    await expect(connection.listServices()).resolves.toEqual([]);
  });

  it('기기가 응답한 시간이 지났다는 오류도 실행 여부와 같이 돌려준다', async () => {
    const connection = await open(fakeBridge("fail('timeout', true);"));
    await expect(connection.read(1, 4)).rejects.toMatchObject({
      code: 'timeout',
      outcome: 'unknown',
    });
  });

  it('응답이 잘못되면 응답에 든 데이터를 오류에 싣지 않는다', async () => {
    const connection = await open(
      fakeBridge(`
      process.stderr.write('${PAYLOAD}');
      reply({ error: { code: '${PAYLOAD}', message: '${PAYLOAD}', unknown: true } });
    `),
    );
    const error = await connection.listServices().catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: 'protocol_error', outcome: 'unknown' });
    expect(String(error)).not.toContain(PAYLOAD);
  });

  it('한도를 넘은 요청은 보내지 않고 한도를 넘은 응답은 끊는다', async () => {
    const connection = await open(
      fakeBridge("process.stdout.write('a'.repeat(12 * 1024 * 1024 + 1));"),
    );
    await expect(connection.read(1, 8 * 1024 * 1024 + 1)).rejects.toMatchObject({
      code: 'invalid_request',
      outcome: 'not_sent',
    });
    await expect(connection.listServices()).rejects.toMatchObject({
      code: 'message_too_large',
      outcome: 'unknown',
    });
  });

  it('닫을 때 stdin을 닫고 브리지 프로세스가 정리될 때까지 기다린다', async () => {
    const marker = join(temp, 'exit');
    const bridge = fakeBridge(`send([{ name: String(process.pid), usesRemoteXpc: false }]);`, {
      connect: `input.on('close', () => fs.writeFileSync(${JSON.stringify(marker)}, 'stdin closed')); send({ transport: 'usb' });`,
    });
    const connection = await open(bridge);
    const services = await connection.listServices();
    const pid = Number(services[0]?.name);
    await connection.close();
    expect(readFileSync(marker, 'utf8')).toBe('stdin closed');
    expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
  });
});

describe('iOS USB 브리지 캐시', () => {
  const mockCargo: CommandRunner = async (_file, _args, options) => {
    const executable = join(options!.env!.CARGO_TARGET_DIR!, 'release', 'gestalt-ios-transport');
    mkdirSync(dirname(executable), { recursive: true });
    writeFileSync(executable, 'fixture executable', { mode: 0o700 });
    return {
      code: 0,
      stderr: '',
      stdout: Buffer.from(
        JSON.stringify({
          reason: 'compiler-artifact',
          target: { name: 'gestalt-ios-transport' },
          executable,
        }),
      ),
    };
  };

  function sources(): string {
    const source = join(temp, 'sources');
    mkdirSync(join(source, 'src'), { recursive: true });
    writeFileSync(join(source, 'Cargo.toml'), '[package]');
    writeFileSync(join(source, 'Cargo.lock'), 'locked');
    writeFileSync(join(source, 'src/main.rs'), 'fn main() {}');
    vi.stubEnv('GESTALT_HOME', join(temp, 'home'));
    return source;
  }

  it('소스와 잠금 파일을 해시하고 cargo 빌드와 결과를 패키지 밖에 둔다', async () => {
    const sourceDir = sources();
    const run = vi.fn(mockCargo);
    expect(findBuiltBuiltinTransport(sourceDir)).toBeNull();
    const [first, same] = await Promise.all([
      buildIosBuiltinTransport({ sourceDir, run }),
      buildIosBuiltinTransport({ sourceDir, run }),
    ]);
    expect(same).toEqual(first);
    expect(run).toHaveBeenCalledTimes(1);
    const invocation = run.mock.calls[0]!;
    expect(invocation[0]).toBe('cargo');
    expect(invocation[1]).toEqual(
      expect.arrayContaining(['build', '--locked', join(sourceDir, 'Cargo.toml')]),
    );
    expect(invocation[2]?.env?.['CARGO_TARGET_DIR']).toContain(
      '/cache/device/native/ios-transport/',
    );
    expect(existsSync(invocation[2]!.env!.CARGO_TARGET_DIR!)).toBe(false);
    expect(first.executable).toContain('/cache/device/native/ios-transport/');
    expect(findBuiltBuiltinTransport(sourceDir)).toEqual(first);
    expect(existsSync(join(sourceDir, 'target'))).toBe(false);

    writeFileSync(join(sourceDir, 'Cargo.lock'), 'new lock');
    const second = await buildIosBuiltinTransport({ sourceDir, run });
    expect(second.version).not.toBe(first.version);
    writeFileSync(join(sourceDir, 'src/main.rs'), 'fn main() { return; }');
    const third = await buildIosBuiltinTransport({ sourceDir, run });
    expect(third.version).not.toBe(second.version);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('cargo가 없거나 빌드에 실패하면 해결 방법을 돌려주고 캐시를 남기지 않는다', async () => {
    const sourceDir = sources();
    await expect(
      buildIosBuiltinTransport({
        sourceDir,
        run: async () => {
          throw new DeviceError('tool_missing', PAYLOAD);
        },
      }),
    ).rejects.toMatchObject({ code: 'tool_missing', message: expect.stringContaining('PATH') });
    await expect(
      buildIosBuiltinTransport({
        sourceDir,
        run: async () => ({
          code: 101,
          stdout: Buffer.alloc(0),
          stderr: 'failed to download: ' + PAYLOAD,
        }),
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining('crates.io') });
    expect(findBuiltBuiltinTransport(sourceDir)).toBeNull();
  });

  it('심볼릭 링크와 다른 사용자가 수정할 수 있는 캐시 실행 파일은 재사용하지 않는다', async () => {
    const sourceDir = sources();
    const run = vi.fn(mockCargo);
    const first = await buildIosBuiltinTransport({ sourceDir, run });
    const target = join(temp, 'outside');
    writeFileSync(target, 'untrusted fixture', { mode: 0o700 });
    rmSync(first.executable);
    symlinkSync(target, first.executable);
    expect(findBuiltBuiltinTransport(sourceDir)).toBeNull();
    const second = await buildIosBuiltinTransport({ sourceDir, run });
    expect(readFileSync(second.executable, 'utf8')).toBe('fixture executable');
    expect(readFileSync(target, 'utf8')).toBe('untrusted fixture');

    chmodSync(second.executable, 0o777);
    expect(findBuiltBuiltinTransport(sourceDir)).toBeNull();
    await buildIosBuiltinTransport({ sourceDir, run });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('다른 사용자가 캐시 폴더를 바꿔 넣을 수 있는 상위 경로에서 실행하지 않는다', async () => {
    const sourceDir = sources();
    const built = await buildIosBuiltinTransport({ sourceDir, run: mockCargo });
    chmodSync(join(temp, 'home'), 0o777);
    expect(() => findBuiltBuiltinTransport(sourceDir)).toThrow('상위 폴더');
    const run = vi.fn(mockCargo);
    await expect(buildIosBuiltinTransport({ sourceDir, run })).rejects.toThrow('상위 폴더');
    expect(run).not.toHaveBeenCalled();
    expect(existsSync(built.executable)).toBe(true);
  });

  it('소스 트리 안을 가리키는 캐시는 만들지 않는다', async () => {
    const sourceDir = sources();
    vi.stubEnv('GESTALT_HOME', sourceDir);
    const run = vi.fn(mockCargo);
    await expect(buildIosBuiltinTransport({ sourceDir, run })).rejects.toThrow('GESTALT_HOME');
    expect(run).not.toHaveBeenCalled();
    expect(existsSync(join(sourceDir, '.gestalt'))).toBe(false);
  });
});
