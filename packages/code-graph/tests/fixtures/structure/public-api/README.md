# 공개 API 묶음 fixture

추출기 하나에 디렉토리 하나다. `repo/`를 읽은 결과를 `expected.json`과 비교하고 `options.json`은 추출기 옵션을 그대로 적는다. 기대 JSON을 다시 뽑을 때는 `packages/code-graph`에서 아래를 돌린다.

```bash
UPDATE_STRUCTURE_FIXTURES=1 pnpm exec vitest run --project unit tests/unit/structure/families/public-api.test.ts
```

툴체인을 돌릴 수 있는 셋(rust-public-api, go-public-api, swift-public-api)은 미리 뽑아 둔 출력(rustdoc JSON, `go list -json`, 심볼 그래프)을 옵션으로 줘서 툴체인 없이 돈다. dotnet-public-api는 소스만 읽는다.

| 디렉토리            | 담은 경우                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `dotnet-public-api` | 프로젝트마다 public과 protected 선언, 테스트 프로젝트와 `obj/` 생성 파일 빼기               |
| `go-public-api`     | go list의 Dir 대신 모듈 경로로 디렉토리 찾기, main과 internal 패키지 빼기, 테스트 파일 빼기 |
| `rust-public-api`   | 공개 경로로 닿는 것만 담기, 재내보내기, 고유 impl 메서드                                    |
| `swift-public-api`  | public과 open만 담기, 오버로드를 시그니처로 나누기, 심볼 경로를 레포 기준으로 바꾸기        |
