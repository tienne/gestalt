import { afterEach, describe, expect, it } from 'vitest';
import {
  callLocal,
  PROTOCOL_VERSION,
  type LocalTransportError,
} from '#device/device/local-transport.js';
import { createSessionToken, isSessionProof, sessionProof } from '#device/device/session-token.js';
import { FakeCompanion, type CompanionHandler } from './fake-companion.js';

let companion: FakeCompanion | undefined;

async function start(token: string, handler: CompanionHandler): Promise<FakeCompanion> {
  companion = await FakeCompanion.start(token, handler);
  return companion;
}

async function failure(call: Promise<unknown>): Promise<LocalTransportError> {
  return call.then(
    () => {
      throw new Error('실패해야 하는 호출이 성공했다');
    },
    (e: unknown) => e as LocalTransportError,
  );
}

afterEach(async () => {
  await companion?.stop();
  companion = undefined;
});

describe('보조 프로그램 세션', () => {
  it('토큰이 틀리거나 로컬이 아닌 연결을 거절한다', async () => {
    const token = createSessionToken();
    const server = await start(token, () => ({ ok: true, result: '한글 응답' }));

    expect(await callLocal(server.endpoint, { token, method: 'tree' })).toBe('한글 응답');

    for (const wrong of ['', createSessionToken(), token.slice(1), `${token}0`]) {
      const error = await failure(callLocal(server.endpoint, { token: wrong, method: 'tree' }));
      expect(error).toMatchObject({ code: 'unverified', mayHaveRun: false });
    }
    expect(server.handled).toHaveLength(1);

    const { port } = server.endpoint;
    for (const host of ['0.0.0.0', '192.168.0.10', 'localhost', '127.0.0.1.example.com', '']) {
      const error = await failure(callLocal({ host, port }, { token, method: 'tree' }));
      expect(error).toMatchObject({ code: 'not_local', mayHaveRun: false });
    }
    expect(server.handled).toHaveLength(1);
  });

  it('토큰을 모르는 상대에게는 토큰도 요청도 보내지 않는다', async () => {
    const token = createSessionToken();
    let nonce = '';
    companion = await FakeCompanion.start(token, () => ({ ok: true }), {
      prove: (received) => {
        nonce = received;
        return sessionProof(createSessionToken(), received);
      },
    });
    const request = { token, method: 'input', params: { text: '비밀 글' } };
    const error = await failure(callLocal(companion.endpoint, request));
    expect(error).toMatchObject({ code: 'unverified', mayHaveRun: false });
    expect(companion.received.map((line) => JSON.parse(line) as unknown)).toEqual([
      { v: PROTOCOL_VERSION, nonce },
    ]);
  });

  it.each([
    [
      '거절이면',
      JSON.stringify({ ok: false, error: { code: 'internal', message: 'x' } }),
      'internal',
    ],
    ['깨진 줄이면', '{"ok":tr', 'bad_response'],
  ])(
    '상대 확인의 답이 %s 요청을 보내지 않고 처리되지 않았다고 알린다',
    async (_, greeting, code) => {
      const token = createSessionToken();
      companion = await FakeCompanion.start(token, () => ({ ok: true }), { greeting });
      const error = await failure(callLocal(companion.endpoint, { token, method: 'input' }));
      expect(error).toMatchObject({ code, mayHaveRun: false });
      expect(companion.received).toHaveLength(1);
    },
  );

  // 가짜 보조 앱도 sessionProof를 쓰므로 계산이 바뀌면 여기서만 드러난다. Java 쪽 계산과 같은 값이다
  it('증명은 토큰 글자를 키로 쓴 HMAC-SHA256의 소문자 16진수다', () => {
    expect(sessionProof('0'.repeat(64), 'nonce-1')).toBe(
      '1c9ce8a287c0c7ab303600868d4ebfe7ae4e421b9af204ce247b8924d1f5a2e4',
    );
  });

  it('토큰은 세션마다 다르고 전에 받은 증명은 다시 통하지 않는다', () => {
    const token = createSessionToken();
    expect(createSessionToken()).not.toBe(token);
    const proof = sessionProof(token, 'nonce-1');
    expect(isSessionProof(proof, token, 'nonce-1')).toBe(true);
    expect(isSessionProof(proof, token, 'nonce-2')).toBe(false);
    expect(isSessionProof(undefined, token, 'nonce-1')).toBe(false);
  });

  it('보낸 뒤 답이 없으면 처리됐을 수도 있다고 알린다', async () => {
    const token = createSessionToken();
    const server = await start(token, () => undefined);
    const dropped = await failure(callLocal(server.endpoint, { token, method: 'input' }));
    expect(dropped).toMatchObject({ code: 'connection_failed', mayHaveRun: true });
    expect(server.handled).toHaveLength(1);

    const { endpoint } = server;
    await server.stop();
    companion = undefined;
    const refused = await failure(callLocal(endpoint, { token, method: 'input' }));
    expect(refused).toMatchObject({ code: 'connection_failed', mayHaveRun: false });
  });

  it('하던 중에 난 에러만 처리됐을 수도 있다고 본다', async () => {
    const token = createSessionToken();
    let code = 'rejected';
    const server = await start(token, () => ({ ok: false, error: { code, message: '안 됨' } }));
    const call = (): Promise<unknown> => callLocal(server.endpoint, { token, method: 'input' });
    expect(await failure(call())).toMatchObject({ code: 'rejected', mayHaveRun: false });
    code = 'internal';
    expect(await failure(call())).toMatchObject({ code: 'internal', mayHaveRun: true });
    code = '처음 보는 코드';
    expect(await failure(call())).toMatchObject({ code: 'internal', mayHaveRun: true });
  });
});
