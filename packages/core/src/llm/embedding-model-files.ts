import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { log } from '../core/log.js';
import { EMBEDDING_MODEL_ID } from './embedding-model.js';

const DEFAULT_HOST = 'https://huggingface.co';

// transformers.js가 쓰는 캐시 폴더다. import하면 네이티브 바인딩까지 읽으므로 경로만 구한다
function transformersCacheDir(): string {
  const entry = createRequire(import.meta.url).resolve('@huggingface/transformers');
  return join(dirname(dirname(entry)), '.cache');
}

async function download(file: string): Promise<Buffer> {
  const host = (process.env['HF_ENDPOINT'] || DEFAULT_HOST).replace(/\/+$/, '');
  const response = await fetch(`${host}/${EMBEDDING_MODEL_ID}/resolve/main/${file}`);
  if (!response.ok) {
    throw new Error(`embedding: failed to download ${file} (HTTP ${response.status})`);
  }
  return Buffer.from(await response.arrayBuffer());
}

// 받다가 죽거나 두 프로세스가 같이 받아도 잘린 파일이 캐시에 남지 않게 다 쓴 뒤에 이름을 바꾼다
async function save(path: string, bytes: Buffer): Promise<void> {
  const tmp = `${path}.tmp.${process.pid}.${randomUUID()}`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(tmp, bytes);
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
}

export async function readModelFile(
  file: string,
  cacheDir = transformersCacheDir(),
): Promise<Buffer> {
  const path = join(cacheDir, EMBEDDING_MODEL_ID, file);
  try {
    return await readFile(path);
  } catch (e) {
    log(`embedding: ${file} not in cache, downloading (${(e as NodeJS.ErrnoException).code})`);
  }
  const bytes = await download(file);
  try {
    await save(path, bytes);
  } catch (e) {
    // 전역 설치처럼 쓰기 권한이 없는 폴더면 캐시 없이 쓴다
    log(`embedding: could not cache ${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
  return bytes;
}
