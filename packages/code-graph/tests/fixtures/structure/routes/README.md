# 라우트 묶음 fixture

추출기 하나에 디렉토리 하나다. `repo/`를 읽은 결과를 `expected.json`과 비교하고 `options.json`은 추출기 옵션을 그대로 적는다. 기대 JSON을 다시 뽑을 때는 `packages/code-graph`에서 아래를 돌린다.

```bash
UPDATE_STRUCTURE_FIXTURES=1 pnpm exec vitest run --project unit tests/unit/structure/families/routes.test.ts
```

넷 다 파일만 읽는다.

| 디렉토리         | 담은 경우                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| `nestjs-routes`  | 컨트롤러 경로와 `globalPrefix`, 데코레이터 경로 이어 붙이기, 가드                                  |
| `openapi-spec`   | operation 시그니처, 스키마 속성 목록, nullable과 제약, `x-internal` 확장 남기기                    |
| `phoenix-routes` | scope alias, pipe_through와 pipeline 관계                                                          |
| `rails-routes`   | resources와 member, collection 라우트 이름, draw로 나눈 파일, uncountable 이름, mount, 모르는 호출 |
