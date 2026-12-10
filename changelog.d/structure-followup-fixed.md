---
section: Fixed
---

- **`ts-public-api`가 보조 진입점 별칭만 있는 Nx 라이브러리의 본 진입점을 빠뜨리던 문제를 고쳤어요.** tsconfig `paths`에 `@scope/lib/sub` 같은 별칭만 있고 라이브러리 이름 별칭이 없으면 `project.json`의 `index.ts`가 진입점에서 빠졌어요.
