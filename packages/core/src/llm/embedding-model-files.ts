import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { log } from '../core/log.js';
import { EMBEDDING_MODEL_ID } from './embedding-model.js';

const DEFAULT_HOST = 'https://huggingface.co';

// 두 엔진이 같이 쓴다. main을 받으면 원격 파일이 바뀐 뒤에 새로 받는 쪽부터 네이티브는 저장된 벡터와
// 어긋날 수 있고 wasm은 아래 해시와 안 맞아 실패한다. 커밋을 바꾸면 해시도 같이 바꾼다
export const MODEL_REVISION = '751bff37182d3f1213fa05d7196b954e230abad9';
const MODEL_SHA256 = {
  'tokenizer.json': 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
  'tokenizer_config.json': '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
  'onnx/model_quantized.onnx': 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1',
} as const;

export type ModelFile = keyof typeof MODEL_SHA256;

// transformers.js가 쓰는 캐시 폴더다. import하면 네이티브 바인딩까지 읽으므로 경로만 구한다
export function transformersCacheDir(): string {
  const entry = createRequire(import.meta.url).resolve('@huggingface/transformers');
  return join(dirname(dirname(entry)), '.cache');
}

function matches(bytes: Buffer, sha256: string): boolean {
  return createHash('sha256').update(bytes).digest('hex') === sha256;
}

// URL 파싱 에러와 fetch 에러에는 주소가 비밀번호째 담기므로 값을 넣지 않은 문구로 대신한다.
// 비밀번호에 '/'가 있거나 scheme이 빠지면 파싱한 username으로는 못 가려서 '@'가 있는지로 본다
export function endpointProblem(): string | null {
  const endpoint = process.env['HF_ENDPOINT']?.trim();
  if (!endpoint) return null;
  if (endpoint.includes('@')) {
    return 'embedding: HF_ENDPOINT must not contain credentials (write @ in a path as %40)';
  }
  return URL.canParse(endpoint) ? null : 'embedding: HF_ENDPOINT is not a valid URL';
}

async function download(file: ModelFile, sha256: string): Promise<Buffer> {
  const problem = endpointProblem();
  if (problem) throw new Error(problem);
  const endpoint = (process.env['HF_ENDPOINT']?.trim() || DEFAULT_HOST).replace(/\/+$/, '');
  const url = new URL(`${endpoint}/${EMBEDDING_MODEL_ID}/resolve/${MODEL_REVISION}/${file}`);
  const failed = `embedding: failed to download ${file} from ${url.host}`;
  let response: Response;
  let bytes: Buffer;
  try {
    response = await fetch(url);
    bytes = Buffer.from(await response.arrayBuffer());
  } catch (e) {
    throw new Error(`${failed}: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
  if (!response.ok) throw new Error(`${failed} (HTTP ${response.status})`);
  // 프록시 안내 페이지처럼 200으로 온 엉뚱한 내용을 캐시에 남기지 않는다
  if (!matches(bytes, sha256)) throw new Error(`${failed}: unexpected content (sha256 mismatch)`);
  return bytes;
}

async function readCache(path: string, file: ModelFile, sha256: string): Promise<Buffer | null> {
  try {
    const bytes = await readFile(path);
    if (matches(bytes, sha256)) return bytes;
    log(`embedding: cached ${file} has unexpected content, downloading again`);
  } catch (e) {
    log(`embedding: ${file} not in cache, downloading (${(e as NodeJS.ErrnoException).code})`);
  }
  return null;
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
  file: ModelFile,
  cacheDir = transformersCacheDir(),
  sha256: string = MODEL_SHA256[file],
): Promise<Buffer> {
  // transformers.js가 커밋을 고정해 받은 파일을 두는 자리다
  const path = join(cacheDir, EMBEDDING_MODEL_ID, MODEL_REVISION, file);
  const cached = await readCache(path, file, sha256);
  if (cached) return cached;
  const bytes = await download(file, sha256);
  try {
    await save(path, bytes);
  } catch (e) {
    // 전역 설치처럼 쓰기 권한이 없는 폴더면 캐시 없이 쓴다
    log(`embedding: could not cache ${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
  return bytes;
}
