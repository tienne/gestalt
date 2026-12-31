import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MODEL_REVISION, readModelFile } from '#core/llm/embedding-model-files.js';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof fsPromises>();
  return { ...actual, writeFile: vi.fn(actual.writeFile) };
});

const FILE = 'onnx/model_quantized.onnx';
const MODEL_SHA256 = createHash('sha256').update('model').digest('hex');
const MODEL_PATH = 'Xenova/all-MiniLM-L6-v2';

describe('readModelFile', () => {
  let cacheDir: string;
  let cached: string;
  const fetchMock = vi.fn();
  const read = () => readModelFile(FILE, cacheDir, MODEL_SHA256);
  const urlOf = (host: string) =>
    new URL(`${host}/${MODEL_PATH}/resolve/${MODEL_REVISION}/${FILE}`);

  beforeEach(() => {
    cacheDir = resolve(`.gestalt-test/model-files-${randomUUID()}`);
    cached = join(cacheDir, MODEL_PATH, MODEL_REVISION, FILE);
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('HF_ENDPOINT', '');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(cacheDir, { recursive: true, force: true });
  });

  it('받는 리비전은 브랜치가 아니라 커밋이다', () => {
    expect(MODEL_REVISION).toMatch(/^[0-9a-f]{40}$/);
  });

  it('캐시에 있으면 내려받지 않는다', async () => {
    mkdirSync(dirname(cached), { recursive: true });
    writeFileSync(cached, 'model');

    expect((await read()).toString()).toBe('model');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('캐시에 있으면 HF_ENDPOINT에 계정 정보가 있어도 읽는다', async () => {
    vi.stubEnv('HF_ENDPOINT', 'https://user:s3cret@mirror.example');
    mkdirSync(dirname(cached), { recursive: true });
    writeFileSync(cached, 'model');

    expect((await read()).toString()).toBe('model');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('없으면 내려받아 캐시에 두고 임시 파일은 남기지 않는다', async () => {
    fetchMock.mockResolvedValue(new Response('model'));

    expect((await read()).toString()).toBe('model');
    expect(fetchMock).toHaveBeenCalledWith(urlOf('https://huggingface.co'));
    expect(readFileSync(cached, 'utf8')).toBe('model');
    expect(readdirSync(dirname(cached))).toEqual(['model_quantized.onnx']);
  });

  it('HF_ENDPOINT를 주면 그 주소에서 받는다', async () => {
    vi.stubEnv('HF_ENDPOINT', 'https://mirror.example/');
    fetchMock.mockResolvedValue(new Response('model'));

    await read();
    expect(fetchMock).toHaveBeenCalledWith(urlOf('https://mirror.example'));
  });

  it('캐시 내용이 다르면 다시 받아 덮어쓴다', async () => {
    mkdirSync(dirname(cached), { recursive: true });
    writeFileSync(cached, '<html>');
    fetchMock.mockResolvedValue(new Response('model'));

    expect((await read()).toString()).toBe('model');
    expect(readFileSync(cached, 'utf8')).toBe('model');
  });

  it('200으로 엉뚱한 내용이 오면 실패하고 캐시에 남기지 않는다', async () => {
    fetchMock.mockResolvedValue(new Response('<html>로그인이 필요합니다</html>'));

    await expect(read()).rejects.toThrow(
      `failed to download ${FILE} from huggingface.co: unexpected content`,
    );
    expect(() => readdirSync(cacheDir)).toThrow();
  });

  it('네트워크가 끊겨 있으면 파일과 호스트를 알리고 원인을 붙인다', async () => {
    const cause = new TypeError('fetch failed');
    fetchMock.mockRejectedValue(cause);

    await expect(read()).rejects.toMatchObject({
      message: `embedding: failed to download ${FILE} from huggingface.co: fetch failed`,
      cause,
    });
  });

  it.each([
    ['https://user:s3cret@mirror.example', 'must not contain credentials'],
    ['https://user:s3cret/x@mirror.example', 'must not contain credentials'],
    ['https://user:12/s3cret@mirror.example', 'must not contain credentials'],
    ['user:s3cret@mirror.example', 'must not contain credentials'],
    ['mirror.example/s3cret', 'is not a valid URL'],
  ])('HF_ENDPOINT가 %s면 값을 드러내지 않고 거절한다', async (endpoint, reason) => {
    vi.stubEnv('HF_ENDPOINT', endpoint);

    const error = await read().catch((e: unknown) => e);
    expect(inspect(error)).toContain(`HF_ENDPOINT ${reason}`);
    expect(inspect(error)).not.toContain('s3cret');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('HF_ENDPOINT 앞뒤 공백은 떼고 경로의 %40은 받아들인다', async () => {
    vi.stubEnv('HF_ENDPOINT', ' https://mirror.example/%40team/ ');
    fetchMock.mockResolvedValue(new Response('model'));

    await read();
    expect(fetchMock).toHaveBeenCalledWith(urlOf('https://mirror.example/%40team'));
  });

  it('쓰다가 실패하면 받은 내용은 돌려주고 잘린 파일은 남기지 않는다', async () => {
    fetchMock.mockResolvedValue(new Response('model'));
    vi.mocked(fsPromises.writeFile).mockImplementationOnce((path) => {
      writeFileSync(path as string, 'mo');
      return Promise.reject(new Error('ENOSPC'));
    });

    expect((await read()).toString()).toBe('model');
    expect(readdirSync(dirname(cached))).toEqual([]);
  });

  it('받는 도중에 끊기면 실패하고 캐시에 아무것도 남기지 않는다', async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('mod'));
        controller.error(new Error('connection lost'));
      },
    });
    fetchMock.mockResolvedValue(new Response(body));

    await expect(read()).rejects.toThrow('connection lost');
    expect(() => readdirSync(cacheDir)).toThrow();
  });

  it('응답이 오류면 본문을 모델로 쓰지 않는다', async () => {
    fetchMock.mockResolvedValue(new Response('not found', { status: 404 }));

    await expect(read()).rejects.toThrow('HTTP 404');
    expect(() => readdirSync(cacheDir)).toThrow();
  });

  it('캐시에 못 써도 받은 내용은 돌려준다', async () => {
    mkdirSync(dirname(cacheDir), { recursive: true });
    writeFileSync(cacheDir, '폴더가 아니라 파일이라 아래에 못 쓴다');
    fetchMock.mockResolvedValue(new Response('model'));

    expect((await read()).toString()).toBe('model');
  });
});
