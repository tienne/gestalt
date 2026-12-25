---
section: Added
---

- **커밋이 어느 스펙에서 나왔는지 메시지에 남길 수 있어요.** `ges_execute`로 실행하면 에이전트가 커밋 메시지 끝에 `Gestalt-Spec: <스펙 번호>` 한 줄을 붙이도록 안내해요. 붙일 줄은 `execute_start`, `resume`, 평가 완료 응답의 `commitTrailer`에 그대로 와요.
  - 스펙 번호만 적고 세션 번호나 목표, 경로는 안 적어요. git 훅은 설치하지 않아요. 자세한 내용은 `docs/outcome.md`에 있어요.
  - 로컬 PR에도 스펙 번호가 남아요. `gestalt pr create --spec <스펙 번호>`나 `ges_pr` create의 `specId`로 줘요. 안 주면 커밋에 적힌 스펙이 하나일 때만 채워요. `gestalt pr show`에서 볼 수 있어요.
