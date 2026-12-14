---
section: Changed
---

- **스킬과 리뷰어 문서에 따로 적던 공통 절차를 공유 문서로 옮겼어요(#329).** 리뷰어 여덟 개의 맥락 활용 규칙은 `review-context.md`로, pr, review, review-reply, ship의 로컬 PR을 골라내는 절차는 `local-pr-lookup.md`로, slack-send, jira-create, presentation의 승인 규칙은 `approval-gate.md`로 모았어요. 아래 두 가지 말고는 스킬 동작이 그대로예요.
  - pr 스킬만 `gestalt pr list --json`으로 적혀 있던 조회 명령을 도움말 꼴인 `gestalt pr --json list`로 맞췄어요. 두 꼴 모두 같은 결과를 내요.
  - ship은 리베이스나 amend로 이력에서 떨어진 로컬 PR이 있으면 그 PR을 쓰지 않고 새로 만들어요. 이때 멈추지 않고 한 줄로 알리고 완료 메시지에도 같은 줄을 실어요.
