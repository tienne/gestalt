---
section: Added
---

- **command AC를 평가 때 명령 결과로 판정해요.** `evaluate` Call 1이 돌릴 검사를 `structuralContext.acChecks`로 요청하고 호스트가 `structuralResult.acChecks`로 보고해요. 서버는 명령을 직접 돌리지 않아요.
  - `judge: "exit-code"`가 실패하면 그 AC의 `satisfied`를 `false`로 내리고 `overallScore`를 낮춘 뒤 `scoreAdjustment`에 남겨요. `judge: "human"`은 `humanPresent: true`일 때만 요청하고 `humanVerdicts`로 사람의 답을 받아요.
  - 믿지 못한 명령은 그 평가에서만 `manual`로 낮추고 저장한 스펙은 그대로 둬요.
- **승인 대기 목록과 `gestalt commands pending|approve|reject`를 더했어요.** 모르는 명령과 위험 명령이 `~/.gestalt/command-trust/pending.json`에 쌓여요. 기다리는 명령이 있으면 인터뷰, 스펙, 실행의 시작과 끝 응답에 `decisions`가 실려요.
