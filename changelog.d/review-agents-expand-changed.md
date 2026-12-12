---
section: Changed
---

- **기존 리뷰어 범위를 다시 나눴어요.**
  - `quality-reviewer`는 로직 결함, 테스트, 계약을 새 리뷰어에게 넘기고 에러를 어떻게 처리하는지 볼 항목을 구체적으로 적었어요. README와 `docs/`가 바뀐 코드와 어긋난 자리도 이쪽이 봐요.
  - `frontend-reviewer`에 늦은 응답 가드, 언마운트 뒤 setState, 재마운트로 생기는 중복 호출, inert와 포커스 트랩, 모달 쌓임과 백버튼 순서를 더하고 접근성과 레이아웃 항목을 구체적으로 적었어요.
  - `performance-reviewer`는 스스로 "지금은 조치 불필요"라고 결론 낸 의견을 이슈로 올리지 않아요.
  - `security-reviewer`는 노출 범위(인터넷, 사내망과 tailnet, 로컬 전용)를 먼저 정하고 근거 없이 원격 공격자를 가정한 의견을 올리지 않아요.
- **review 스킬의 기본 리뷰어 순서가 보안, 정확성, 테스트, 성능, 품질, 주석으로 바뀌었어요.** 코드 파일이 바뀐 PR이면 `correctness-reviewer`와 `test-reviewer`가 기본으로 들어가고 `correctness-reviewer`는 effort high로 돌아요. 테스트 파일만 바뀐 PR에서는 `correctness-reviewer`를, import 순서나 주석만 바뀐 PR에서는 `test-reviewer`를 빼요.
- **review 스킬이 fetch할 remote를 `baseRemote` 한 곳에서 정해요.** GitHub PR이면 PR이 열린 base 저장소를 가리키는 remote를 쓰고 로컬 PR과 브랜치 리뷰는 `origin`을 써요. 1.03단계 재리뷰에서 직전 리뷰 커밋을 받아 올 때도 `origin` 대신 이 값을 써서 포크에서 리뷰해도 커밋을 찾아요.
