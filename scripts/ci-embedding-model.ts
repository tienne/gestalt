/**
 * 메모리 검색과 지식베이스가 쓰는 임베딩 모델을 받아 transformers의 캐시 디렉토리에 둔다 (.github/workflows/ci.yml의 test, matrix-full 잡).
 *
 * transformers는 받은 파일을 캐시 디렉토리에 바로 쓴다. 쓰다가 끊기면 잘린 파일이 남고 다음 실행이 그걸 읽는다.
 * 그래서 옆 디렉토리에 받아 네트워크 없이 다시 읽히는지 본 다음에 이름을 바꾼다. 실패하면 캐시 디렉토리를 안 만들고
 * 0이 아닌 코드로 끝난다. CI는 이 명령이 성공했을 때만 캐시를 저장한다.
 */
import { existsSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDirectRun } from './lib/cli-entry.js';

export interface LoadOptions {
  cacheDir: string;
  /** false면 cacheDir에 있는 파일만 쓴다 */
  allowDownload: boolean;
}

/** 모델을 올려 문장 하나를 임베딩한다. 실패하면 throw한다 */
export type ModelLoader = (options: LoadOptions) => Promise<void>;

export async function prepareModel(cacheDir: string, load: ModelLoader): Promise<void> {
  const target = resolve(cacheDir);
  if (existsSync(target)) throw new Error(`이미 있는 캐시는 덮어쓰지 않는다: ${target}`);
  const partial = `${target}.partial-${process.pid}`;
  try {
    await load({ cacheDir: partial, allowDownload: true });
    // transformers는 캐시에 못 쓰면 경고만 남긴다. 디스크에 다 있는지는 다시 읽어 봐야 안다
    await load({ cacheDir: partial, allowDownload: false });
    renameSync(partial, target);
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
}

/** transformers의 env에서 여기서 바꾸는 값 */
export interface ModelEnv {
  cacheDir: string;
  allowRemoteModels: boolean;
}

export function createLoader(env: ModelEnv, embed: () => Promise<unknown>): ModelLoader {
  return async ({ cacheDir, allowDownload }) => {
    env.cacheDir = cacheDir;
    env.allowRemoteModels = allowDownload;
    await embed();
  };
}

async function main(): Promise<void> {
  const { env } = await import('@xenova/transformers');
  const { LocalEmbeddingProvider } = await import('#core/llm/local-embedding.js');
  // provider는 올린 모델을 들고 있다. 두 번째에 디스크에서 다시 읽게 부를 때마다 새로 만든다
  const embed = () => new LocalEmbeddingProvider().embed(['warm up']);
  await prepareModel(env.cacheDir, createLoader(env, embed));
  console.error('[ci-embedding-model] 모델을 받았다');
}

if (isDirectRun(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error('[ci-embedding-model] 모델을 못 받았다', error);
    process.exit(1);
  });
}
