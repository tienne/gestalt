---
section: Added
---

- **확정한 계획에 공개 API를 더하는 `plan_amend` 액션을 더했어요.** `plan_complete` 뒤에 꼭 공개해야 하는 이름을 알게 되면 이유와 함께 `plannedStructure.publicApi` 대조 목록에 더해요.
  - 원래 계획은 그대로 두고 더하기만 해요. 와일드카드나 묶음은 받지 않고, 더한 이름은 그 항목 하나만 덮어요.
  - 구조 검사에서 떨어진 응답에 `unplannedPublicApi`가 실리고, 더한 이름과 이유는 통과한 평가와 `status` 응답에도 남아요.
