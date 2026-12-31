import { registerHooks } from 'node:module';

// onnxruntime-node에 바이너리가 없는 Intel 맥을 흉내 낸다. 하위 프로세스에 --import로 넣는다.
// tsx를 함께 쓰면 require로 읽는 파일은 load 훅을 안 거쳐서 resolve에서 막는다
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'onnxruntime-node') throw new Error('blocked: onnxruntime-node');
    return nextResolve(specifier, context);
  },
});
