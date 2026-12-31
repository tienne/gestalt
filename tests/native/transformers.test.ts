import { describe, it, expect } from 'vitest';

// MCP 서버는 generate-kb 도구를 거쳐 @huggingface/transformers를 정적으로 불러온다. transformers는
// import하는 순간 onnxruntime-node와 sharp의 네이티브 바인딩을 로드하므로 둘 중 하나라도
// 아키텍처에서 깨지면 서버가 아예 안 뜬다. 다른 테스트는 transformers를 vi.mock으로 막아서
// 이 로드를 보는 자리가 여기뿐이다. 모델은 받지 않는다
describe('@huggingface/transformers 네이티브 의존', () => {
  it('onnxruntime-node 바인딩을 로드하며 import된다', async () => {
    const transformers = await import('@huggingface/transformers');

    expect(typeof transformers.pipeline).toBe('function');
    expect(transformers.env.backends.onnx).toBeDefined();
  });

  it('sharp로 raw 이미지를 PNG로 바꾼다', async () => {
    const { RawImage } = await import('@huggingface/transformers');
    const pixels = new Uint8ClampedArray(2 * 2 * 3).fill(128);

    const png = await new RawImage(pixels, 2, 2, 3).toSharp().png().toBuffer();

    // PNG 시그니처 앞 4바이트
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});
