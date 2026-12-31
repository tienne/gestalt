---
section: Security
---

- **취약점이 보고된 의존성을 패치된 버전으로 올렸어요(#410).** `pnpm audit --prod`의 high 이상 권고가 34건에서 10건으로 줄었어요. 남은 10건은 zod, sharp, protobufjs에서 나오고 이 세 패키지는 따로 올려요.
  - `@modelcontextprotocol/sdk`를 1.32.3으로, `@anthropic-ai/sdk`를 0.137.0으로 올렸어요. 두 SDK와 gray-matter가 쓰는 하위 패키지(hono, express, js-yaml 등)도 같이 올라갔어요. `openai`가 쓰는 ws도 8.23.4로 올렸어요.
  - `@anthropic-ai/sdk` 1.x로는 아직 안 올렸어요. 1.x가 쓰는 API 버전은 `temperature`를 보내면 요청을 거절하는데 지금 어댑터가 이 값을 보내요.
- **운영 의존성의 취약점을 하루에 한 번 확인해요(#410).** 새 `pnpm verify:audit`이 high 이상 권고를 예외 목록과 대조해요. 정해진 시간에만 돌아서 PR과 `pnpm gate`는 막지 않아요.
  - Dependabot이 npm과 GitHub Actions 의존성을 한 주에 한 번 확인해 갱신 PR을 올려요.
