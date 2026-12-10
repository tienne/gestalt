# 인프라와 CI 묶음 fixture

추출기 하나에 디렉토리 하나다. `repo/`를 읽은 결과를 `expected.json`과 비교하고 `options.json`은 추출기 옵션을 그대로 적는다. 기대 JSON을 다시 뽑을 때는 `packages/code-graph`에서 아래를 돌린다.

```bash
UPDATE_STRUCTURE_FIXTURES=1 pnpm exec vitest run --project unit tests/unit/structure/families/infra-ci.test.ts
```

툴체인을 돌릴 수 있는 셋(terraform-infrastructure, azure-what-if, tetragon-policies)은 미리 뽑아 둔 툴체인 출력을 옵션으로 줘서 Terraform이나 Azure CLI, Helm 없이 돈다. 툴체인 출력은 손으로 쓴 것이고 구독 ID는 모두 0이다.

| 디렉토리                   | 담은 경우                                                                                                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `terraform-modules`        | 블록 종류 일곱 가지, provider alias, 로컬 모듈 호출과 레지스트리 모듈, `depends_on`, 주석과 heredoc 속 괄호, `.terraform` 아래 캐시                                       |
| `terraform-infrastructure` | plan의 create, update, replace, delete, no-op, read, 인덱스가 붙은 인스턴스, 중첩 모듈, 모듈 호출 인자의 참조, 변수 참조를 모듈로 잘못 풀지 않는 경우                     |
| `azure-what-if`            | 바뀌는 종류 다섯 가지, 자식 리소스, 다른 리소스 그룹의 리소스를 가리키는 하위 경로 ID, ARM 템플릿 dependsOn의 `resourceId()`와 글자 경로, 매개변수를 거쳐 못 푸는 이름    |
| `aspire-app-model`         | 매개변수, 서버 아래 DB, 프로젝트와 컨테이너, npm 앱, `WithReference`, `WaitFor`, `WaitForCompletion`, 엔드포인트 참조, 복제 수, 주석 처리한 줄, 테스트 프로젝트의 AppHost |
| `tetragon-policies`        | 클러스터 정책과 네임스페이스 정책, kprobe, tracepoint, uprobe, LSM 훅, 막는 동작, 셀렉터로 워크로드 잇기, 렌더링 전 Helm 템플릿                                           |
| `github-agentic-workflows` | 엔진 지정 두 꼴, 네트워크와 권한, safe outputs, 공용 조각의 imports 따라가기, 다른 레포 import, lock 파일 유무, 옛 필드 이름, 이름 접두로 묶기, import 분류               |
