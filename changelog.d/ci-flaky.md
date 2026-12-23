---
section: Changed
---

- **PR CI가 코드와 상관없이 실패하는 일을 줄였어요.** 배포되는 동작은 그대로예요.
  - native 잡의 macOS 두 칸은 의존성, Node 버전, 네이티브 모듈을 쓰는 코드, `tests/native`, CI 설정이 바뀐 PR에서만 돌아요. main push와 nightly는 지금처럼 macOS까지 전체를 돌아요.
  - 테스트가 쓰는 임베딩 모델을 CI에서 캐시해요. 다 받아서 다시 읽히는 것까지 확인한 모델만 저장해요.
