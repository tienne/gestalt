---
section: Removed
---

- **코드 그래프의 안 쓰는 요약 provider 세 개를 지웠어요.** `providers/`의 Anthropic, OpenAI, Gemini 구현은 어디서도 만들지 않았어요. `SummaryProvider` 인터페이스와 엔진의 `summaryProvider` 옵션은 그대로예요.
