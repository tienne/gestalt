import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { pickEmbeddingEngine } from '#core/llm/embedding-loader.js';
import { transformersCacheDir } from '#core/llm/embedding-model-files.js';

// transformers는 import하는 순간 onnxruntime-node와 sharp의 네이티브 바인딩을 로드하므로 둘 중 하나라도
// 아키텍처에서 깨지면 임베딩을 못 쓴다. 단위 테스트는 transformers를 vi.mock으로 막고 실제 추론은
// embedding-compat.test.ts가 본다. 여기서는 모델을 받지 않는다. Intel 맥은 이 라이브러리를 import하지 않는다
describe.skipIf(pickEmbeddingEngine(process) === 'wasm')(
  '@huggingface/transformers 네이티브 의존',
  () => {
    it('onnxruntime-node 바인딩을 로드하며 import된다', async () => {
      const transformers = await import('@huggingface/transformers');

      expect(typeof transformers.pipeline).toBe('function');
      expect(transformers.env.backends.onnx).toBeDefined();
    });

    it('wasm 엔진이 라이브러리와 같은 캐시 폴더를 쓴다', async () => {
      const { env } = await import('@huggingface/transformers');

      expect(transformersCacheDir()).toBe(resolve(env.cacheDir!));
    });

    it('sharp로 raw 이미지를 PNG로 바꾼다', async () => {
      const { RawImage } = await import('@huggingface/transformers');
      const pixels = new Uint8ClampedArray(2 * 2 * 3).fill(128);

      const png = await new RawImage(pixels, 2, 2, 3).toSharp().png().toBuffer();

      // PNG 시그니처 앞 4바이트
      expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    });
  },
);
