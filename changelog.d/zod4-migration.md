---
section: Security
---

- **zod를 4로 올려서 `pnpm audit --prod --audit-level high`에 걸리던 취약점을 없앴어요(GHSA-mrhx-c7xc-m3w5).** 받는 입력과 오류 문구는 예전과 같아요.
  - MCP 도구의 입력 JSON 스키마에서 객체의 `additionalProperties: false`가 빠졌어요. 서버는 예전에도 모르는 키를 버리고 받았어요.
