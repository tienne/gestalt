---
section: Changed
---

- **normal 모드 `ges_status` 실행 세션 상세의 `taskProgress`가 객체로 바뀌었어요.** `"완료/전체"` 문자열 대신 passthrough와 같은 `{ total, completed, failed, pending }`을 실어요. 이 값을 파싱하는 스킬은 없어요.
- **normal과 passthrough가 인터뷰 흐름과 스펙 저장을 같은 코드로 돌아요.** LLM을 부르는 자리(질문 생성, 해상도 채점, 스펙 추출)만 모드별로 갈리고 세션 시작, 원칙 선택, 라운드 기록, 압축, 스펙 검증과 저장은 한 벌이에요. passthrough의 채점 방식(직전 라운드 범위로만 다시 채점하고 근거 없는 ready 점수를 거부하기)은 그대로예요.
