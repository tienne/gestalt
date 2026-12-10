---
section: Removed
---

- **디자인 시스템의 옛 토큰 이름과 옛 모션 값을 지웠어요.** 모서리, 글자 크기, 굵기, 자간, 그림자, 모션의 옛 이름(`--gestalt-radius-control`, `--gestalt-weight-medium`, `--gestalt-shadow-overlay`, `--gestalt-motion-slow` 등)이 테마 CSS에서 빠졌어요. 사용처는 앞선 PR들에서 새 토큰으로 다 옮겼어요. 그만큼 아키텍처 뷰가 내보내는 웹 페이지 HTML이 1.5KB쯤 가벼워졌어요.
  - MotionId 일곱 개가 새 모션 단계를 가리켜요. 예를 들어 `motion-data`와 `motion-live`는 800ms에서 `duration-fade-up` 400ms로 짧아졌어요.
  - `--gestalt-radius-tile`(20px)을 `--gestalt-radius-card`로 이름을 바꿨어요. 옛 card(12px)와 겹쳐서 잠깐 다른 이름을 쓰던 자리예요.
  - 테마 CSS의 그림자 변수를 따로 붙이던 블록 세 개를 기존 테마 블록에 합쳤어요.
