---
on:
  schedule:
    - cron: '0 0 * * 1'
  workflow_dispatch:
engine:
  id: codex
  model: gpt-5
timeout_minutes: 30
mcp-servers:
  docs:
    url: https://example.com/mcp
imports:
  - acme/agentics/shared/report.md@v1
  - shared/tools.md#extra
---

지난주 이슈를 요약한다.
