---
section: Fixed
---

- **Evaluate의 계획 대비 구조 대조가 `evolve_fix`로 낸 산출물과 계획한 심볼의 시그니처 타입을 계획한 것으로 봐요.** PR 여러 개로 낸 세션은 산출물이 비어서 남의 공개 API까지 계획에 없던 것으로 걸렸고 계획한 함수의 옵션 타입도 따로 걸렸어요.
  - `fixTasks[].artifacts`를 세션 산출물 경로에 합쳐요. `evolve_fix` 이벤트에서 다시 읽어서 이어 받은 세션도 같아요.
  - 계획한 함수나 타입의 매개변수, 반환 타입, 필드 타입에 이름이 나오는 export interface와 type alias는 안 세고 판정의 `signatureTypes`와 `structure-verdict` 줄에 이름을 남겨요. 함수나 값 export는 그대로 세요.
  - 계획에 없던 공개 API가 있을 때도 작업 트리의 공개 API를 한 번 더 추출해요(이 레포에서 0.4~0.6초).
