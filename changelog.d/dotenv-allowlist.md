---
section: Changed
---

- **`.env`에서는 `GESTALT_`, `ANTHROPIC_`, `OPENAI_`로 시작하는 변수만 읽어요.** 레포가 `.env`로 게슈탈트가 부르는 프로그램에 다른 명령을 끼워 넣지 못하게 했어요. 프록시 변수나 `GH_TOKEN`, 리서치 출처의 API 키를 `.env`에 적어 쓰고 있었다면 셸에서 주세요.
- **`.env`에 적은 `GESTALT_HOME`, `GESTALT_CONDUCTOR_STATE_DIR`, `GESTALT_LENS_PYTHON`은 무시해요.** 레포가 승인 기록이나 컨덕터 상태 저장소 위치, 실행할 파이썬을 바꾸지 못하게 했어요. 셸에서 준 값은 그대로 써요. 컨덕터 상태 저장소 위치를 `.env`에 적어 뒀다면 셸 환경 변수나 `~/.gestalt/conductor.json`의 `stateDir`로 옮겨 주세요.
