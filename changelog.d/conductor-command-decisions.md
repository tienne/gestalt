---
section: Added
---

- **컨덕터 tick이 승인을 기다리는 AC 검사 명령을 `decisions`로 알려요.** 주문이 없거나 컨덕터 없이 execute를 돌렸어도 실려요. `gestalt conductor wait`는 처음 보는 결정이 있을 때만 `decisions` 이유로 깨워요. 이미 보여 준 결정은 `decisionsWaiting`에 id만 실어요.
- **`gestalt conductor decision resolve <id> --approve|--reject`를 더했어요.** 결과는 `gestalt commands approve`, `reject`와 같아요. 이미 처리된 결정이면 아무것도 바꾸지 않고 종료 코드 0으로 알려요.
- **명령 승인은 사람만 해요.** 워커 세션과 봇 채팅에서 부른 `decision resolve`와 `gestalt commands approve`, `reject`는 거절해요. `--state-dir`로 다른 저장소를 골라도 기본 저장소의 워커 기록을 함께 봐요.
- **거절하면 어디까지 막히는지 알려요.** 결정 질문과 거절 결과에 이름이 겹치는 다른 명령도 승인을 받아야 한다는 문장이 나와요.
- **`.env`에서는 `GESTALT_`, `ANTHROPIC_`, `OPENAI_`로 시작하는 변수만 읽어요.** 레포가 `.env`로 게슈탈트가 부르는 프로그램에 다른 명령을 끼워 넣지 못하게 했어요. `GESTALT_LENS_PYTHON`도 `.env`에 적으면 무시해요. 프록시 변수나 `GH_TOKEN`, 리서치 출처의 API 키를 `.env`에 적어 쓰고 있었다면 셸에서 주세요.
