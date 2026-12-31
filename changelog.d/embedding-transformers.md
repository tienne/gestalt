---
section: Security
---

- **임베딩 라이브러리와 sharp를 취약점이 고쳐진 버전으로 바꿨어요.** 이름이 바뀐 `@huggingface/transformers` 4.4로 옮기고 sharp를 0.35.6으로 올렸어요. 옛 `@xenova/transformers`가 끌어오던 protobufjs 6과 sharp 0.32의 high 이상 권고가 사라졌어요.
  - 새 라이브러리는 모델을 새 위치에 저장해서 처음 임베딩할 때 모델을 한 번 더 받아요.
  - 리눅스 x64에서는 하위 패키지 `onnxruntime-node`가 설치할 때 CUDA 파일을 245MB쯤 받아요. GPU를 안 쓰니 `ONNXRUNTIME_NODE_INSTALL=skip` 환경 변수를 주고 설치하면 건너뛰어요. nuget.org가 막힌 곳에서는 이 변수가 없으면 설치가 실패할 수 있어요.
  - Intel 맥에서는 `onnxruntime-node`에 바이너리가 없어서 WebAssembly로 임베딩해요. 다른 플랫폼보다 느릴 수 있어요.
