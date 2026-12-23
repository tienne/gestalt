---
section: Added
---

- **command AC를 평가 때 명령 결과로 판정해요.** `evaluate` Call 1이 돌릴 검사를 `structuralContext.acChecks`로 요청하고 호스트가 `structuralResult.acChecks`로 보고해요. 서버는 명령을 직접 돌리지 않아요.
  - `judge: "exit-code"`인 검사가 실패하면 그 AC의 `satisfied`를 `false`로 내리고 `overallScore`를 낮춘 뒤 `scoreAdjustment`에 남겨요. `judge: "human"`은 `humanPresent: true`일 때만 요청하고 `humanVerdicts`로 사람의 답을 받아요.
  - 검사에 실패한 AC가 하나라도 있으면 점수가 기준을 넘어도 성공으로 끝내지 않아요. 응답의 `hint`에 실패한 AC와 명령이 실려요.
  - 제약만 바꾼 `evolve_patch`처럼 다시 돌릴 태스크가 없는 패치 뒤에도 `evaluate`를 새로 받아요. 전에는 `nextAction: evaluate`를 주고도 거절했어요. 성공했거나 종료된 세션은 그대로 거절해요.
  - 믿지 못한 명령의 AC는 그 평가에서만 `manual`로 낮추고 저장한 스펙은 그대로 둬요. `pnpm test || true`처럼 앞 명령의 실패를 가릴 수 있는 명령도 같은 문자열을 승인하기 전에는 `manual`이에요.
- **승인 대기 목록과 `gestalt commands pending|approve|reject`를 더했어요.** 승인이 필요한 명령이 `~/.gestalt/command-trust/pending.json`에 쌓여요. 기다리는 명령이 있으면 인터뷰, 스펙, 실행의 시작 응답과 실행이 끝난 응답에 `decisions`가 다섯 개까지 실려요. 목록을 못 읽었으면 `decisionsError`에 이유가 실려요.
  - 컨덕터 워커 세션에서는 `approve`와 `reject`를 거절해요. `pending`은 그대로 돼요. 서브에이전트 워커처럼 컨덕터와 구분할 수 없는 워커는 막지 못해요.
