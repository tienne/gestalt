---
section: Changed
---

- **scripts 아래 겹치던 코드를 공용 라이브러리로 모았어요.** 동작은 그대로이고 아래 두 자리만 달라져요.
  - 래칫 검사 넷(verify:silent-catch, verify:lint-hygiene, verify:design-tokens, verify:design-hardcode)이 기준 ref를 `scripts/lib/allowlist-ratchet.ts`의 `baselineRef` 하나로 정해요. PR CI에서는 세 검사도 verify:design-hardcode처럼 `GITHUB_BASE_REF`의 브랜치와 비교해요.
  - 진입점 판정과 생성물 `--check` 갈래는 `scripts/lib/cli-entry.ts`, 훅 런처의 켜고 끄는 필터와 입력 읽기는 `scripts/lib/hook-common.sh`, npx bin 해석은 `scripts/lib/resolve-bin.sh`에 있어요. code-graph 훅의 `GESTALT_CODE_GRAPH_HOOKS`는 webfetch 캐시처럼 공백과 대소문자를 따지지 않아요.
