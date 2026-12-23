import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLoader, prepareModel, type LoadOptions } from '../../scripts/ci-embedding-model.js';

let root: string;
let cacheDir: string;

beforeEach(() => {
  root = resolve('.gestalt-test', `embedding-model-${randomUUID()}`);
  cacheDir = join(root, '.cache');
  mkdirSync(root, { recursive: true });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function writeModel(dir: string, body: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'model.onnx'), body);
}

describe('prepareModel', () => {
  it('다 받고 네트워크 없이 다시 읽힌 뒤에만 캐시 디렉토리에 둔다', async () => {
    const calls: LoadOptions[] = [];
    await prepareModel(cacheDir, async (options) => {
      calls.push(options);
      expect(existsSync(cacheDir)).toBe(false);
      if (options.allowDownload) writeModel(options.cacheDir, 'whole');
    });

    expect(calls.map((call) => call.allowDownload)).toEqual([true, false]);
    expect(readFileSync(join(cacheDir, 'model.onnx'), 'utf8')).toBe('whole');
    expect(readdirSync(root)).toEqual(['.cache']);
  });

  it('받다가 끊기면 받던 파일을 남기지 않고 실패한다', async () => {
    const load = async ({ cacheDir: dir }: LoadOptions) => {
      writeModel(dir, 'half');
      throw new Error('Gateway timeout');
    };

    await expect(prepareModel(cacheDir, load)).rejects.toThrow('Gateway timeout');
    expect(readdirSync(root)).toEqual([]);
  });

  it('받은 파일을 다시 못 읽으면 실패한다', async () => {
    const load = async ({ cacheDir: dir, allowDownload }: LoadOptions) => {
      if (allowDownload) writeModel(dir, 'half');
      else throw new Error('file was not found locally');
    };

    await expect(prepareModel(cacheDir, load)).rejects.toThrow('not found locally');
    expect(readdirSync(root)).toEqual([]);
  });

  it('이미 있는 캐시는 건드리지 않는다', async () => {
    writeModel(cacheDir, 'mine');

    await expect(prepareModel(cacheDir, async () => {})).rejects.toThrow('덮어쓰지 않는다');
    expect(readFileSync(join(cacheDir, 'model.onnx'), 'utf8')).toBe('mine');
  });
});

describe('createLoader', () => {
  it('받을 자리와 네트워크를 쓸지를 임베딩하기 전에 transformers에 넘긴다', async () => {
    const env = { cacheDir: '', allowRemoteModels: true };
    const seen: unknown[] = [];
    const load = createLoader(env, async () => {
      seen.push({ ...env });
    });

    await load({ cacheDir: '/a', allowDownload: true });
    await load({ cacheDir: '/a', allowDownload: false });
    expect(seen).toEqual([
      { cacheDir: '/a', allowRemoteModels: true },
      { cacheDir: '/a', allowRemoteModels: false },
    ]);
  });
});
