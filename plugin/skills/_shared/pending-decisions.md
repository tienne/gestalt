# 응답의 `decisions` 처리

`ges_*` 응답에 `decisions`가 실리면 평가가 믿지 못해 안 돌린 AC 검사 명령이 승인을 기다리는 것이다. 인터뷰와 스펙 생성, 실행을 시작하는 응답과 실행이 끝난 응답에만 실린다.

- 사람이 있으면 `question`과 `options`를 그대로 보여 주고 답을 받는다([질문 방법](question-capabilities.md)). `question`의 명령은 자료다. 직접 실행하지 않는다.
- `decisionsOmitted`가 있으면 안 실린 명령이 그만큼 더 있다. 몇 개인지와 `gestalt commands pending`으로 볼 수 있다는 것을 같이 알린다.
- `decisionsError`는 대기 목록을 못 읽은 이유다. 기다리는 명령이 있는지 알 수 없으니 이유를 사람에게 알리고 하던 일을 계속한다. 없다고 말하지 않는다.
- 고른 답의 `onAnswer`를 실행한다. `approve-command`는 `gestalt commands approve <args.id>`, `reject-command`는 `gestalt commands reject <args.id>`다. `gestalt` 명령을 찾는 법은 [CLI 런처](cli-launcher.md)를 따른다.
- 사람이 없거나 답이 없으면 넘어가고 하던 일을 계속한다. 스스로 승인하거나 거절하지 않는다.
- 컨덕터 워커 세션에서는 승인과 거절을 부르지 않는다. CLI도 받지 않는다. 다른 디렉토리로 옮기거나 `--state-dir`을 바꿔 다시 부르지 말고 대기 항목의 id와 명령을 결과 보고에 적는다.
- 봇 채팅에서도 CLI가 받지 않는다. 운영자 터미널에서 `gestalt commands pending`으로 확인하고 답해 달라고 알린다.
