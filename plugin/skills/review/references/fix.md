요청을 받으면 `review_fix`로 수정 컨텍스트를 받아 critical/high 이슈를 수정합니다:

```
ges_execute {
  action: "review_fix",
  reviewSessionId: "<reviewSessionId>"
}
```

`fixContext.fixPrompt`에 따라 파일을 수정하고 구조 검사(lint·build·test)를 실행한 뒤, 2단계의 `review_start`부터 다시 반복해 재리뷰합니다. **재리뷰는 3단계(결함)와 3.5단계(정합)를 모두 다시 돌립니다** — 수정으로 결함과 정합성이 함께 해소됐는지 두 심급으로 새로 판정합니다. 새로 나온 이슈에는 3.7단계 제안 검증도 다시 돕니다. 3.8단계 실행 증거는 수정을 커밋한 뒤에만 돌고 `headSha`를 새 커밋으로 다시 구합니다.

구조 검사는 3.8단계에서 "아니요"를 받았어도 이 PR의 코드로 돕니다. 다만 저장소가 남의 포크거나 포크인지 확인하지 못했는데 "아니요"를 받았으면 구조 검사를 돌리지 않고 멈춘 뒤 알립니다([아니요가 막는 것](../../_shared/execution-evidence.md#아니요가-막는-것)). 포크 확인을 아직 안 했으면 [3.8단계의 확인 명령](execution-evidence.md#실행해도-되는-코드인지-확인)으로 먼저 합니다.

`fixContext.fixPrompt`의 이슈 목록에는 이슈마다 `alsoCheck`가 실릴 수 있습니다. 그 자리도 함께 고쳐야 재리뷰에서 같은 자리가 새 이슈로 돌아오지 않습니다.

`fixContext`에는 결함 이슈(`issues`) 외에 **`driftFindings`** 가 실릴 수 있습니다. 정합 심급이 Block했지만 escalate는 아닌, 즉 라인 수정으로 해소 가능한 정합성 항목(네이밍·패턴 불일치 등)입니다. 결함과 함께 이 항목도 반영해야 재리뷰의 정합 심급을 통과합니다. (escalate 항목은 fixContext에 실리지 않습니다 — 재설계 경로입니다.)

`review_exhausted` 응답이 오면 최대 시도 횟수를 초과한 것이므로 리포트를 보여주고 남은 이슈는 수동 수정하도록 안내합니다.
