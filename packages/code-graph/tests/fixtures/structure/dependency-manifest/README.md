# 의존 매니페스트 묶음 fixture

추출기 하나에 디렉토리 하나다. `repo/`를 읽은 결과를 `expected.json`과 비교하고 `options.json`은 추출기 옵션을 그대로 적는다. 기대 JSON을 다시 뽑을 때는 `packages/code-graph`에서 아래를 돌린다.

```bash
UPDATE_STRUCTURE_FIXTURES=1 pnpm exec vitest run --project unit tests/unit/structure/families/dependency-manifest.test.ts
```

툴체인을 돌릴 수 있는 둘(cargo-dependencies, nuget-dependencies)은 미리 뽑아 둔 출력(`cargo metadata` JSON, `project.assets.json`)을 옵션으로 줘서 Cargo나 .NET SDK 없이 돈다. 나머지는 매니페스트와 잠금 파일만 읽는다.

| 디렉토리                     | 담은 경우                                                                  |
| ---------------------------- | -------------------------------------------------------------------------- |
| `bundler-dependencies`       | gemspec과 Gemfile.lock, 플랫폼 꼬리가 붙은 버전, PATH gem                  |
| `cargo-dependencies`         | 워크스페이스 크레이트끼리의 의존, dev 의존 갈래                            |
| `go-dependencies`            | indirect 의존, replace, exclude                                            |
| `mix-dependencies`           | mix.exs의 only 갈래, mix.lock의 전이 의존                                  |
| `nuget-dependencies`         | 프로젝트 참조, assets 파일의 전이 패키지                                   |
| `openrewrite-data-tables`    | 실행 여러 번 중 가장 늦은 것만 읽기, 표시명 머리글, 패키지 접두로 거르기   |
| `python-dependencies`        | 패키지 이름 정규화, uv.lock 버전, 의존 그룹                                |
| `swift-package-dependencies` | Package.swift를 실행하지 않고 읽는 타깃과 제품 의존, Package.resolved 버전 |
| `xcode-modules`              | project.pbxproj의 타깃 의존과 Swift 패키지 제품 의존                       |
