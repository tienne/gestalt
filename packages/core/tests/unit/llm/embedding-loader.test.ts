import { inspect } from 'node:util';
import { describe, it, expect, vi, beforeAll, afterAll, afterEach, beforeEach } from 'vitest';

// 네이티브 바인딩을 못 읽는 환경을 흉내 낸다
vi.mock('@huggingface/transformers', () => {
  throw new Error('바인딩 없음 https://user:s3cr@t@mirror.example/model');
});

import { EmbeddingService } from '#core/llm/embedding.js';
import { createEmbedder, pickEmbeddingEngine } from '#core/llm/embedding-loader.js';
import { LocalEmbeddingProvider } from '#core/llm/local-embedding.js';

// Intel 맥에서는 wasm 엔진을 골라 위 mock을 안 탄다. 어느 컴퓨터에서든 네이티브 경로를 보게 고정한다
const arch = Object.getOwnPropertyDescriptor(process, 'arch')!;
beforeAll(() => {
  Object.defineProperty(process, 'arch', { ...arch, value: 'arm64' });
});
afterAll(() => {
  Object.defineProperty(process, 'arch', arch);
});

describe('임베딩 라이브러리를 못 읽는 환경', () => {
  beforeEach(() => {
    vi.stubEnv('HF_ENDPOINT', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('클래스를 import하고 만드는 데는 문제가 없고 임베딩할 때 실패한다', async () => {
    const service = new EmbeddingService();
    const provider = new LocalEmbeddingProvider();

    const cause = { message: expect.stringContaining('바인딩 없음') as string };
    await expect(service.embed('a')).rejects.toMatchObject({ cause });
    await expect(provider.embed(['a'])).rejects.toMatchObject({ cause });
  });

  it('원인을 로그에 남기되 주소에 든 계정 정보는 가린다', async () => {
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
    const embed = createEmbedder({ platform: 'linux', arch: 'x64' });

    await expect(embed(['a'], 1)).rejects.toThrow();

    const logged = stderr.mock.calls.map((args) => args.join(' ')).join('\n');
    expect(logged).toContain('failed to load model (native)');
    expect(logged).toContain('바인딩 없음 https://***@mirror.example/model');
    expect(logged).not.toContain('s3cr');
  });

  it('HF_ENDPOINT에 계정 정보가 있으면 로그와 던지는 에러 모두 원본 에러를 싣지 않는다', async () => {
    vi.stubEnv('HF_ENDPOINT', 'https://user:s3cr@t@mirror.example');
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => {});
    const embed = createEmbedder({ platform: 'linux', arch: 'x64' });

    const error = await embed(['a'], 1).catch((e: unknown) => e);

    const logged = stderr.mock.calls.map((args) => args.join(' ')).join('\n');
    for (const text of [logged, inspect(error)]) {
      expect(text).toContain('HF_ENDPOINT must not contain credentials');
      expect(text).not.toContain('s3cr');
    }
  });
});

describe('pickEmbeddingEngine', () => {
  it.each([
    ['darwin', 'x64', 'wasm'],
    ['darwin', 'arm64', 'native'],
    ['linux', 'x64', 'native'],
    ['linux', 'arm64', 'native'],
    ['win32', 'x64', 'native'],
  ])('%s/%s는 %s 엔진을 쓴다', (platform, arch, engine) => {
    expect(pickEmbeddingEngine({ platform, arch })).toBe(engine);
  });
});
