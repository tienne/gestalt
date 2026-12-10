# 라우트 묶음 fixture

추출기 하나에 디렉토리 하나다. `repo/`를 읽은 결과를 `expected.json`과 비교하고 `options.json`은 추출기 옵션을 그대로 적는다. 기대 JSON을 다시 뽑을 때는 `packages/code-graph`에서 아래를 돌린다.

```bash
UPDATE_STRUCTURE_FIXTURES=1 pnpm exec vitest run --project unit tests/unit/structure/families/routes.test.ts
```

`frontend-routes`는 프론트 컴포넌트 추출기와 테스트 파일을 같이 써서 `tests/unit/structure/extractors/frontend.test.ts`로 다시 뽑는다. 다섯 다 파일만 읽는다.

| 디렉토리          | 담은 경우                                                                                                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend-routes` | JSX Route 중첩과 index, 경로 없는 레이아웃 라우트, 경로 상수와 enum, 못 읽는 상수, `/*` 하위 라우트, Navigate, 라우트 객체와 다른 파일의 children 배열, map 안 라우트, 옵션으로만 읽는 객체 키, 라우트를 읽는 코드의 path 키 객체(안 나와야 한다) |
| `nestjs-routes`   | 컨트롤러 경로와 `globalPrefix`, 데코레이터 경로 이어 붙이기, 가드                                                                                                                              |
| `openapi-spec`    | operation 시그니처, 스키마 속성 목록, nullable과 제약, `x-internal` 확장 남기기                                                                                                                |
| `phoenix-routes`  | scope alias, pipe_through와 pipeline 관계                                                                                                                                                      |
| `rails-routes`    | resources와 member, collection 라우트 이름, draw로 나눈 파일, uncountable 이름, mount, 모르는 호출                                                                                             |
