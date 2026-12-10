---
on:
  issues:
    types: [opened]
engine: claude
tools:
  github:
    toolsets: [issues]
  bash: ['echo', 'gh issue view']
network:
  allowed: [defaults, python]
permissions:
  contents: read
  issues: read
safe-outputs:
  add-comment:
    max: 1
  add-labels: {}
imports:
  - shared/guard-prompt.md
timeout-minutes: 10
env:
  TOKEN: ${{ secrets.TRIAGE_TOKEN }}
---

# 이슈 분류

새 이슈를 읽고 라벨을 붙인다.
