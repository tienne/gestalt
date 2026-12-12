---
section: Changed
---

- **mock이 실제 계약과 어긋난 자리는 test-reviewer만 봐요.** correctness-reviewer와 test-reviewer가 같은 PR에서 같은 mock 줄에 같은 의견을 두 번 달던 문구를 나눴어요.
  - test-reviewer는 mock을 정의한 테스트 줄에 내요. 프로덕션 코드도 같은 틀린 모양을 가정하고 있으면 correctness-reviewer가 프로덕션 줄에 내고 test-reviewer는 따로 내지 않아요.
  - correctness-reviewer의 계약 항목은 프로덕션 코드끼리나 외부 API와의 타입, 필드, 옵셔널만 봐요.
