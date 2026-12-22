---
section: Added
---

- **고위험 PR은 결함이 없어도 리뷰가 바로 승인하지 않아요(#355).** GitHub PR 리뷰에서 `APPROVE`가 나오면 `gestalt review-loop approve-gate --pr`이 PR의 base와 head를 비교해 위험 등급을 매겨요. `high`거나 등급을 못 구했으면(`unknown`) `COMMENT`로 내리고 이유를 남겨요. approve를 명시하면 그대로 나가요.
  - 레포마다 민감 경로를 `.gestalt-structure/rules.yaml`의 `sensitivePaths` 절에 적을 수 있어요. 기본값은 없어요. 이 절을 넣은 레포는 팀원 모두 이 버전 이상을 써야 해요. 옛 버전은 모르는 절을 오류로 봐요.
  - 리뷰와 게이트는 규칙을 PR이 갈라진 커밋에서 읽어요. PR이 자기 규칙을 지우거나 낮춰도 등급이 안 바뀌어요.
  - 리뷰 리포트의 판정 줄 아래에 등급과 걸린 규칙이 한 줄로 나와요. 구조 비교가 실패했으면 그 원인이 나와요.
