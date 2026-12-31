---
section: Security
---

- **zod를 4로 올려서 `pnpm audit --prod --audit-level high`에 걸리던 취약점을 없앴어요(GHSA-mrhx-c7xc-m3w5).** 받는 입력은 예전과 같고 오류 문구도 거의 그대로예요.
  - MCP 도구의 입력 JSON 스키마에서 객체의 `additionalProperties: false`가 빠졌어요. 서버는 예전에도 모르는 키를 버리고 받았어요.
  - 오류가 여러 개일 때 문구가 한 줄 더 붙거나 순서가 바뀌는 자리가 조금 있어요. 2의 53제곱 이상인 정수는 이제 거절해요.
