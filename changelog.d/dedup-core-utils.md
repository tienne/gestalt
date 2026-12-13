---
section: Changed
---

- **패키지마다 따로 있던 작은 유틸을 core로 모았어요.** 동작은 그대로예요.
  - HTML escape와 `<script>` 안 JSON 이스케이프는 core `utils/html-escape.ts`를 써요.
  - 원자적 파일 쓰기는 core `writeTextAtomic`과 옵션(`mode`, `dirMode`, `hiddenTmp`, `indent`, `trailingNewline`)을 더한 `writeJsonAtomic`을 써요.
  - SQLite를 불러오는 함수와 쓰기 전에 거는 pragma는 core `core/sqlite.ts`, catch로 받은 값에서 메시지를 꺼내는 일은 core `errorMessage`를 써요.
  - 프로세스가 살아 있는지 보는 함수와 동기 sleep은 core `core/process.ts`, 브라우저를 여는 함수는 core `utils/open-browser.ts`를 써요.
  - 코사인 유사도는 core `llm/vector.ts`에 두 벌로 뒀어요. 길이가 다르면 0을 돌려주는 `cosineSimilarity`와 짧은 쪽까지만 비교하는 `cosineSimilarityTruncated`예요.
