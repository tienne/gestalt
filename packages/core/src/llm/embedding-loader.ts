import { inspect } from 'node:util';
import { log } from '../core/log.js';
import { EMBEDDING_MODEL_ID, type EmbedChunk } from './embedding-model.js';
import { endpointProblem } from './embedding-model-files.js';

export type EmbeddingEngine = 'native' | 'wasm';

export interface EmbeddingRuntime {
  platform: string;
  arch: string;
}

/** onnxruntime-node 1.31에는 Intel 맥 바이너리가 없어서 그 플랫폼만 wasm으로 추론한다 */
export function pickEmbeddingEngine({ platform, arch }: EmbeddingRuntime): EmbeddingEngine {
  return platform === 'darwin' && arch === 'x64' ? 'wasm' : 'native';
}

// 두 엔진 모두 import하는 순간 무거운 런타임을 읽는다. 정적으로 import하면 네이티브 바인딩을 못 읽는
// 환경에서 임베딩을 안 쓰는 MCP 서버까지 안 뜬다
async function loadEngine(engine: EmbeddingEngine): Promise<EmbedChunk> {
  log(`embedding: loading model ${EMBEDDING_MODEL_ID} (${engine})...`);
  const embedChunk =
    engine === 'wasm'
      ? await (await import('./embedding-wasm.js')).loadWasmEmbedder()
      : await (await import('./embedding-native.js')).loadNativeEmbedder();
  log('embedding: model loaded');
  return embedChunk;
}

// HF_ENDPOINT에 문제가 있으면 아래 catch가 원본 에러를 버려서 여기까지 안 온다.
// 여기서는 그 밖의 에러에 섞인 //user:pw@ 꼴만 가린다. 비밀번호에 '/'가 있으면 못 가린다
function describeError(e: unknown): string {
  return inspect(e).replace(/\/\/[^/\s]+@/g, '//***@');
}

function errorCode(e: unknown): string | undefined {
  const cause = e instanceof Error ? e.cause : undefined;
  return [e, cause]
    .map((x) => (x as { code?: unknown } | undefined)?.code)
    .find((code): code is string => typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code));
}

function hiddenErrorMessage(problem: string, e: unknown): string {
  const code = errorCode(e) ?? 'unknown';
  return `${problem}; original load error hidden because it may contain the address (code: ${code})`;
}

export type EmbedTexts = (texts: string[], batchSize: number) => Promise<number[][]>;

export function createEmbedder(runtime: EmbeddingRuntime): EmbedTexts {
  let loading: Promise<EmbedChunk> | null = null;

  return async (texts, batchSize) => {
    if (texts.length === 0) return [];
    const engine = pickEmbeddingEngine(runtime);
    // 로딩 중인 Promise를 들고 있어야 첫 로딩이 끝나기 전에 들어온 호출이 모델을 또 받지 않는다
    loading ??= loadEngine(engine).catch((e: unknown) => {
      loading = null;
      // 모델이 캐시에 있으면 주소를 안 쓰므로 로딩이 실패한 뒤에만 본다
      const problem = endpointProblem();
      // 원본 에러에는 주소가 비밀번호째 있을 수 있어서 코드만 옮기고 cause로도 넘기지 않는다
      const hidden = problem && hiddenErrorMessage(problem, e);
      // 코드 그래프의 검색과 색인은 임베딩 실패를 조용히 넘기므로 원인을 여기서 남긴다
      log(`embedding: failed to load model (${engine}): ${hidden ?? describeError(e)}`);
      throw hidden ? new Error(hidden) : e;
    });
    const embedChunk = await loading;
    const results: number[][] = [];
    for (let i = 0; i < texts.length; i += batchSize) {
      results.push(...(await embedChunk(texts.slice(i, i + batchSize))));
    }
    return results;
  };
}

export const embedTexts = createEmbedder(process);
