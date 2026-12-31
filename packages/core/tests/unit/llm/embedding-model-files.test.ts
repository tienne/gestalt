import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readModelFile } from '#core/llm/embedding-model-files.js';

const FILE = 'onnx/model.onnx';
const MODEL_PATH = 'Xenova/all-MiniLM-L6-v2';

describe('readModelFile', () => {
  let cacheDir: string;
  let cached: string;
  const fetchMock = vi.fn();

  beforeEach(() => {
    cacheDir = resolve(`.gestalt-test/model-files-${randomUUID()}`);
    cached = join(cacheDir, MODEL_PATH, FILE);
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('HF_ENDPOINT', '');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(cacheDir, { recursive: true, force: true });
  });

  it('캐시에 있으면 내려받지 않는다', async () => {
    mkdirSync(dirname(cached), { recursive: true });
    writeFileSync(cached, 'cached');

    expect((await readModelFile(FILE, cacheDir)).toString()).toBe('cached');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('없으면 내려받아 캐시에 두고 임시 파일은 남기지 않는다', async () => {
    fetchMock.mockResolvedValue(new Response('model'));

    expect((await readModelFile(FILE, cacheDir)).toString()).toBe('model');
    expect(fetchMock).toHaveBeenCalledWith(
      `https://huggingface.co/${MODEL_PATH}/resolve/main/${FILE}`,
    );
    expect(readFileSync(cached, 'utf8')).toBe('model');
    expect(readdirSync(dirname(cached))).toEqual(['model.onnx']);
  });

  it('HF_ENDPOINT를 주면 그 주소에서 받는다', async () => {
    vi.stubEnv('HF_ENDPOINT', 'https://mirror.example/');
    fetchMock.mockResolvedValue(new Response('model'));

    await readModelFile(FILE, cacheDir);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://mirror.example/${MODEL_PATH}/resolve/main/${FILE}`,
    );
  });

  it('받는 도중에 끊기면 실패하고 캐시에 아무것도 남기지 않는다', async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('mod'));
        controller.error(new Error('connection lost'));
      },
    });
    fetchMock.mockResolvedValue(new Response(body));

    await expect(readModelFile(FILE, cacheDir)).rejects.toThrow('connection lost');
    expect(() => readdirSync(cacheDir)).toThrow();
  });

  it('응답이 오류면 본문을 모델로 쓰지 않는다', async () => {
    fetchMock.mockResolvedValue(new Response('not found', { status: 404 }));

    await expect(readModelFile(FILE, cacheDir)).rejects.toThrow('HTTP 404');
    expect(() => readdirSync(cacheDir)).toThrow();
  });

  it('캐시에 못 써도 받은 내용은 돌려준다', async () => {
    mkdirSync(dirname(cacheDir), { recursive: true });
    writeFileSync(cacheDir, '폴더가 아니라 파일이라 아래에 못 쓴다');
    fetchMock.mockResolvedValue(new Response('model'));

    expect((await readModelFile(FILE, cacheDir)).toString()).toBe('model');
  });
});
