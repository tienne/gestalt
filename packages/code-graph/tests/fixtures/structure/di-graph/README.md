# DI 그래프 묶음 fixture

추출기 하나에 디렉토리 하나다. `repo/`를 읽은 결과를 `expected.json`과 비교한다. 기대 JSON을 다시 뽑을 때는 `packages/code-graph`에서 아래를 돌린다.

```bash
UPDATE_STRUCTURE_FIXTURES=1 pnpm exec vitest run --project unit tests/unit/structure/families/di-graph.test.ts
```

세 추출기 모두 컨테이너를 띄우지 않고 소스만 읽는다. 실행해 봐야 아는 등록(동적 모듈, 레포 밖 확장 메서드, 펼친 배열)은 `unresolved` 항목으로 남긴다.

| 디렉토리 | 담은 경우 |
|---|---|
| `nestjs-di` | 모듈 imports와 exports를 따라 의존을 잇는 경우, `@Global` 모듈, `useClass`와 `useExisting`, `useFactory`의 `inject`, REQUEST 수명이 주입받는 쪽으로 번지는 경우, 커스텀 데코레이터 토큰, 부모 클래스 생성자, 펼친 배열 provider |
| `dotnet-di` | 같은 서비스를 여러 번 등록한 경우와 `TryAdd`, 키 있는 서비스와 `[FromKeyedServices]`, 열린 제네릭, 람다 팩토리와 값 등록, 레포 안 확장 메서드, 생성자가 여럿일 때 고르는 규칙, 레포 밖 확장 메서드 |
| `spring-di` | 스테레오타입 애노테이션, `@Bean` 메서드, Spring Data 리포지토리, Lombok 생성자, `@Autowired` 필드, Kotlin 주 생성자, `@Primary`와 `@Qualifier`, 파라미터 이름으로 고르는 경우, 컬렉션 주입, 후보가 여럿이라 못 고르는 경우, `src/test` 제외 |
