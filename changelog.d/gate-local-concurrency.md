---
section: Changed
---

- **로컬 `pnpm gate`가 vitest 워커를 3개까지만 띄워요.** 다른 세션이 같이 도는 컴퓨터에서 시간 초과로 실패하는 일을 줄이려는 거예요. CI와 릴리스, `pnpm test`의 워커 수는 그대로예요. 다른 값으로 돌리려면 `VITEST_MAX_FORKS=5 pnpm gate`처럼 주면 돼요.
