# DB 스키마 묶음 fixture

추출기 하나에 디렉토리 하나다. `repo/`를 읽은 결과를 `expected.json`과 비교하고 `options.json`은 추출기 옵션을 그대로 적는다. 기대 JSON을 다시 뽑을 때는 `packages/code-graph`에서 아래를 돌린다.

```bash
UPDATE_STRUCTURE_FIXTURES=1 pnpm exec vitest run --project unit tests/unit/structure/families/db-schema.test.ts
```

툴체인을 돌릴 수 있는 둘(django-schema, efcore-schema)은 미리 뽑아 둔 출력(모델 JSON, 마이그레이션 SQL)을 옵션으로 줘서 Django나 .NET SDK 없이 돈다. django-schema의 `structure-snapshot.json`과 `other-snapshot.json`은 snapshot 옵션 테스트가 쓴다.

| 디렉토리            | 담은 경우                                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `django-migrations` | 앱 순서대로 마이그레이션 다시 돌리기, 이름 변경과 삭제, 인덱스                                                       |
| `django-schema`     | manage.py로 뽑은 모델 JSON, snapshot 문서와 추출기 ID가 다른 snapshot 문서                                           |
| `ecto-schema`       | source와 virtual 칸, 기본 키 설정, belongs_to 옵션                                                                   |
| `efcore-schema`     | 미리 뽑은 SQL, `key`라는 이름의 칸                                                                                   |
| `go-orm-schema`     | 등록한 모델만 담기, gorm과 xorm 이름 규칙, 테스트 파일 빼기                                                          |
| `jpa-schema`        | MappedSuperclass 칸 내려받기, Kotlin 엔티티, 테스트 소스와 Transient 칸 빼기                                         |
| `mongoose-schema`   | model 등록한 스키마만 담기, 중첩 경로와 하위 스키마 펴기, ref, timestamps와 versionKey 옵션                          |
| `prisma-schema`     | `@@map`과 `@map`, 복합 키, 뷰와 enum                                                                                 |
| `rails-schema`      | timestamps와 polymorphic references 펴기, add_foreign_key 옵션                                                       |
| `sequelize-schema`  | define과 Model.init, sequelize-typescript 데코레이터, 전역 underscored, 연관 기본 외래키, 문자열 through 연결 테이블 |
| `typeorm-schema`    | 부모 클래스와 임베디드 칸, 조인 칸 기본 이름, JoinTable 연결 테이블, ViewEntity, spec 파일 빼기                      |
