---
section: Changed
---

- **`ges_status` 실행 세션 상세에 `taskCounts`가 생겼어요.** 두 모드 모두 `{ total, completed, failed, pending }`을 실어요. `taskProgress`는 원래 꼴 그대로라 normal은 `"완료/전체"` 문자열, passthrough는 객체예요.
- **normal과 passthrough가 인터뷰 흐름과 스펙 저장을 같은 코드로 돌아요.** LLM을 부르는 자리(질문 생성, 해상도 채점, 스펙 추출)만 모드별로 갈리고 세션 시작, 원칙 선택, 라운드 기록, 압축, 스펙 검증과 저장은 한 벌이에요. passthrough의 채점 방식(직전 라운드 범위로만 다시 채점하고 근거 없는 ready 점수를 거부하기)은 그대로예요.
- **스펙과 압축 요약을 호출한 쪽 레포의 프로젝트 메모리에 남겨요.** 두 모드 모두 `ges_generate_spec`과 `ges_interview` `compress`가 넘겨받은 `cwd`의 `.gestalt/memory.json`에 기록해요. 전에는 MCP 서버 프로세스가 떠 있는 디렉토리에 남았어요. `cwd`를 안 넘기면 전처럼 서버 디렉토리를 써요.
