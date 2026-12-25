---
section: Added
---

- **실행할 때마다 점수와 evolve 횟수가 레포에 남아요.** `ges_execute`로 실행하면 목표와 해상도 점수, evolve 횟수, 첫 점수와 최종 점수를 본체 레포의 `.gestalt/outcomes.json`에 적어요. 워크트리 여럿이 파일 하나를 같이 써서 워크트리를 지워도 기록이 남아요.
  - 시작할 때 먼저 적어서 평가를 안 받은 실행도 남아요. 기록에 실패해도 도구 응답은 그대로예요.
  - 내 머신에만 두는 기록이에요. 레포가 `.gestalt`를 gitignore하지 않으면 `.gitignore`에 `.gestalt/outcomes.json*`을 추가해 주세요. 자세한 내용은 `docs/outcome.md`에 있어요.
