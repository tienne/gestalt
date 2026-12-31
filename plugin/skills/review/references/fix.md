요청을 받으면 `review_fix`로 수정 컨텍스트를 받아 critical/high 이슈를 수정합니다:

```
ges_execute {
  action: "review_fix",
  reviewSessionId: "<reviewSessionId>"
}
```

PR이 있으면 파일을 고치기 전에 `git rev-parse HEAD`를 받아 두고 `gestalt run-consent check`로 답을 봅니다. `no`이고 우리 저장소가 아니거나 확인하지 못했으면 고치지 않고 멈춥니다([판정](../../_shared/run-consent.md#아니요가-막는-것)). 고친 것을 커밋하면 `extend`를 부릅니다.

`fixContext.fixPrompt`에 따라 파일을 수정하고 구조 검사(lint·build·test)를 실행한 뒤, 2단계의 `review_start`부터 다시 반복해 재리뷰합니다. **재리뷰는 3단계(결함)와 3.5단계(정합)를 모두 다시 돌립니다** — 수정으로 결함과 정합성이 함께 해소됐는지 두 심급으로 새로 판정합니다. 새로 나온 이슈에는 3.7단계 제안 검증도 다시 돕니다. 3.8단계 실행 증거는 수정을 커밋하고 원격 브랜치에 푸시한 뒤에만 돕니다. 실행해도 된다는 답이 새 커밋까지 있으면 푸시 전에도 돕니다. 로컬 PR이면 `gestalt pr update <id> --head "$(git rev-parse HEAD)"`까지 해야 합니다. `headSha`는 앞에서 받아 둔 값을 쓰지 않고 PR을 다시 조회해 받습니다(GitHub PR은 `headRefOid`, 로컬 PR은 `show`의 `headSha`). PR이 없으면 `git rev-parse HEAD`입니다. 이 값이 `git rev-parse HEAD`와 다르거나 조회하지 못하면 `미증명`으로 둡니다.

`fixContext.fixPrompt`의 이슈 목록에는 이슈마다 `alsoCheck`가 실릴 수 있습니다. 그 자리도 함께 고쳐야 재리뷰에서 같은 자리가 새 이슈로 돌아오지 않습니다.

`fixContext`에는 결함 이슈(`issues`) 외에 **`driftFindings`** 가 실릴 수 있습니다. 정합 심급이 Block했지만 escalate는 아닌, 즉 라인 수정으로 해소 가능한 정합성 항목(네이밍·패턴 불일치 등)입니다. 결함과 함께 이 항목도 반영해야 재리뷰의 정합 심급을 통과합니다. (escalate 항목은 fixContext에 실리지 않습니다 — 재설계 경로입니다.)

`review_exhausted` 응답이 오면 최대 시도 횟수를 초과한 것이므로 리포트를 보여주고 남은 이슈는 수동 수정하도록 안내합니다.
