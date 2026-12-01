import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runEditMain } from '#conductor/conductor/bot-handoff-edit-main.js';
import { cleanupStateDirs, tempStateDir } from './fixtures.js';

const GUARD = 'Orca 편집은 운영자 인계 요청에서 실행해 주세요';
const REQUEST = '11111111-2222-4333-8444-555555555555';
const ATTEMPT = '66666666-7777-4888-9999-000000000000';
const APPROVAL = 'a'.repeat(64);

/** 가드를 통과하는 인자. 저장소에 인계 요청이 없어서 편집 본문은 아무것도 안 하고 끝난다 */
function validArgv(): string[] {
  const store = resolve(tempStateDir());
  return [store, join(resolve(tempStateDir()), 'coordination'), REQUEST, APPROVAL, ATTEMPT];
}

afterEach(() => {
  vi.unstubAllEnvs();
  cleanupStateDirs();
});

describe('runEditMain', () => {
  it('인자가 모자라거나 세션 ID 형식이 아니면 거절한다', async () => {
    const argv = validArgv();

    await expect(runEditMain({ argv: [], env: {} })).rejects.toThrow(GUARD);
    await expect(runEditMain({ argv: argv.slice(0, 4), env: {} })).rejects.toThrow(GUARD);
    await expect(
      runEditMain({ argv: [argv[0]!, argv[1]!, 'req/1', APPROVAL, ATTEMPT], env: {} }),
    ).rejects.toThrow(GUARD);
  });

  it('넘겨받은 env에 워커 ID가 있으면 거절하고 프로세스에만 있으면 본문으로 넘어간다', async () => {
    vi.stubEnv('GESTALT_CONDUCTOR_WORKER_ID', 'wrk-process');

    await expect(
      runEditMain({ argv: validArgv(), env: { GESTALT_CONDUCTOR_WORKER_ID: 'wrk-ctx' } }),
    ).rejects.toThrow(GUARD);
    await expect(runEditMain({ argv: validArgv(), env: {} })).resolves.toBeUndefined();
  });

  it('넘겨받은 env가 봇 세션이면 본문으로 넘어가지 않고 프로세스에만 있으면 넘어간다', async () => {
    vi.stubEnv('ORCA_AGENT_SESSION_ID', 'process-session');
    const env = { ORCA_AGENT_SESSION_ID: 'bot-session', PATH: resolve(tempStateDir()) };

    await expect(runEditMain({ argv: validArgv(), env })).rejects.toThrow();
    await expect(runEditMain({ argv: validArgv(), env: {} })).resolves.toBeUndefined();
  });
});
