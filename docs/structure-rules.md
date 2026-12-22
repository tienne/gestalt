# 구조 규칙

[구조 추출](./structure.md)이 뽑은 두 시점의 구조를 비교할 때 레포가 정해 두는 규칙이다. 규칙 파일 하나에 아래 네 절을 적는다.

- **이름 바뀜(`renames`)**: ID가 바뀌었어도 같은 항목으로 볼 조건. 맞으면 삭제와 추가 한 쌍 대신 이름 바뀜 하나로 나온다
- **위험(`risks`)**: 변경마다 위험 등급을 매기는 조건. 등급이 높은 변경이 요약의 맨 위로 간다
- **의존 금지(`forbidden`)**: 어떤 항목이 다른 항목에 관계로 닿으면 안 된다는 규칙. 위반마다 닿는 경로를 낸다
- **민감 경로(`sensitivePaths`)**: 구조가 안 바뀌어도 파일이 바뀌면 사람이 봐야 하는 경로. 리뷰의 위험 등급에만 쓴다

규칙 파일이 없으면 ID로만 비교하고 의존 금지 검사도 없다. 위험 등급은 [기본 위험 규칙](#기본-위험-규칙)으로 매긴다. 규칙은 리뷰와 로컬 PR 맨 위의 구조 변경 요약, Evaluate의 계획 대조, `gestalt structure diff`와 `gestalt structure rules` 명령이 함께 쓴다.

---

## 규칙 파일

기본 위치는 `.gestalt-structure/rules.yaml`이다. 스냅샷과 같은 디렉토리에 둔다. 둘 다 커밋해서 팀이 같이 보는 파일이라서다.

```yaml
version: 1

renames:
  - name: same-signature
    kind: ts-export
    when: before.attributes == after.attributes

risks:
  - name: export-removed
    level: high
    extractor: ts-public-api
    reason: 지운 export를 쓰던 앱이 바로 깨져요
    when: change.type == "removed"
  - name: export-signature-changed
    level: high
    extractor: ts-public-api
    when: change.type == "modified" && "attributes.signature" in change.changedFields
  - name: new-package-dependency
    level: medium
    extractor: workspace-deps
    when: change.type == "added" && change.target == "relation"

forbidden:
  - name: core-stays-low
    extractor: workspace-deps
    from: '@gestalt/core'
    to: '@gestalt/engine'
    message: core는 engine을 몰라야 한다

sensitivePaths:
  - name: payments
    paths: ['src/payments/**', '**/*.payment.ts']
    level: high
    reason: 결제 흐름이라 사람이 한 번 봐야 해요
```

- `version`은 비워도 되고 적으면 1이어야 한다
- 절은 넷 다 비워도 된다. 모르는 절이나 규칙에 모르는 칸이 있으면 오류다. 오타를 조용히 넘기면 규칙이 안 걸리는데도 걸린 줄 알게 돼서다
- 같은 절 안에서 `name`이 겹치면 오류다
- `extractor`를 적으면 그 추출기가 낸 항목과 관계에만 건다. 비우면 전부에 건다

규칙 파일을 읽는 시점은 부르는 자리마다 다르다.

| 자리 | 읽는 시점 |
| --- | --- |
| GitHub PR의 승인 게이트(`gestalt review-loop approve-gate --pr`) | PR이 갈라진 커밋(merge-base) |
| 리뷰 리포트의 위험 등급과 구조 변경 요약(`review_start`) | 비교하는 base 커밋 |
| `gestalt structure diff`, `gestalt structure rules`, 로컬 PR의 구조 변경 요약, Evaluate | 비교하는 시점(head) |

리뷰와 게이트가 base를 보는 건 검사받는 PR이 자기 규칙을 지우거나 낮춰서 등급을 바꾸지 못하게 하려는 것이다. 추출기 등록 파일(`.gestalt-structure/config.json`)도 같은 커밋에서 읽는다. PR이 규칙 파일을 고쳤으면 등급 줄에 그 사실이 붙는다. 고친 규칙은 그 PR이 머지된 뒤 갈라진 PR부터 걸린다.

### `renames`

| 칸          | 필수 | 설명                                    |
| ----------- | :--: | --------------------------------------- |
| `name`      |  Y   | 규칙 이름                               |
| `extractor` |  N   | 이 추출기에만 건다                      |
| `kind`      |  N   | 이 종류의 항목에만 건다                 |
| `when`      |  Y   | `before`, `after` 두 항목을 받는 CEL 식 |

`before`와 `after`에는 `id`, `kind`, `name`, `path`, `attributes`가 있다. 비교할 때 한쪽에만 있는 항목(삭제와 추가) 중 종류가 같은 쌍에만 식을 돌린다. 규칙 순서대로, 한 규칙 안에서는 ID 순으로 먼저 맞은 짝을 잡고 한 항목은 한 번만 짝짓는다. 결과가 매번 같게 나오도록 순서를 정해 뒀다.

짝지은 항목에 걸려 있던 관계는 새 ID로 옮겨 적고 비교한다. 그래서 함수 이름만 바꾼 PR에서 그 함수로 가는 의존이 삭제와 추가로 두 줄씩 나오지 않는다.

### `risks`

| 칸          | 필수 | 설명                                                                         |
| ----------- | :--: | ---------------------------------------------------------------------------- |
| `name`      |  Y   | 규칙 이름. 요약 줄 끝에 `규칙 <이름>`으로 붙는다                             |
| `level`     |  Y   | `high`, `medium`, `low` 중 하나                                              |
| `reason`    |  N   | 왜 위험한지 한 줄. 구조 그림과 `structure diff` 출력에 규칙 이름 대신 보인다 |
| `extractor` |  N   | 이 추출기에만 건다                                                           |
| `when`      |  Y   | `change` 하나를 받는 CEL 식                                                  |

`change`의 칸은 이렇다.

| 칸                | 값                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `type`            | `added`, `removed`, `modified`, `renamed`                                                                                |
| `target`          | `item`, `relation`                                                                                                       |
| `extractor`       | 추출기 ID                                                                                                                |
| `family`          | 추출기 묶음(`public-api`, `db-schema`, `routes`, `dependency-manifest`, `di-graph` 등). 묶음을 모르는 추출기면 빈 문자열 |
| `id`              | 바뀐 뒤 ID. 삭제면 바뀌기 전 ID                                                                                          |
| `kind`            | 항목이나 관계 종류                                                                                                       |
| `name`            | 항목 이름. 관계면 `from -> to`                                                                                           |
| `from`, `to`      | 관계의 양 끝 ID. 항목이면 빈 문자열                                                                                      |
| `before`, `after` | 바뀌기 전과 뒤의 값. 추가면 `before`가, 삭제면 `after`가 빈 맵이다                                                       |
| `changedFields`   | 바뀐 칸. `name`이나 `attributes.<키>` 꼴                                                                                 |
| `reversed`        | 새로 생긴 관계인데 같은 종류의 반대 방향 관계(`to -> from`)가 이번에 사라졌으면 `true`. 그 밖에는 `false`                |

한 변경이 여러 규칙에 걸리면 전부 남기고 등급은 가장 높은 것을 쓴다. 요약은 절마다 등급이 높은 변경을 위로 올리고 같은 등급 안에서는 삭제, 이름 바뀜, 수정, 추가 순으로 놓는다. 쓰던 쪽이 깨질 가능성이 높은 순서다.

### 기본 위험 규칙

규칙 파일에 `risks` 절이 없으면 아래 규칙이 걸린다. 규칙 파일이 아예 없어도 걸린다.

| 이름                           | 등급     | `when`                                                                                                                                                 | `reason`                                               |
| ------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `public-api-removed`           | `high`   | `change.family == "public-api" && change.target == "item" && change.type == "removed"`                                                                 | 공개 API를 지우면 이걸 쓰던 코드가 바로 깨져요         |
| `public-api-signature-changed` | `medium` | `change.family == "public-api" && change.target == "item" && change.type in ["modified", "renamed"] && "attributes.signature" in change.changedFields` | 시그니처가 바뀌어 부르는 쪽을 같이 고쳐야 할 수 있어요 |
| `db-column-removed`            | `high`   | `change.family == "db-schema" && change.type == "removed" && change.kind == "db-column"`                                                               | 컬럼을 지우면 그 컬럼을 읽고 쓰던 쿼리가 실패해요      |
| `route-removed`                | `high`   | `change.family == "routes" && change.type == "removed" && change.kind in ["route", "page", "mount", "forward"]`                                        | 경로를 지우면 그 주소로 들어오던 링크와 호출이 깨져요  |
| `dependency-reversed`          | `medium` | `change.family in ["dependency-manifest", "di-graph"] && change.reversed`                                                                              | 의존 방향이 뒤집혀 층이 꼬였을 수 있어요               |

의존 방향 역전은 A가 B에 기대던 관계가 사라지고 B가 A에 기대는 관계가 새로 생긴 경우다. 패키지 의존이나 DI 주입 방향이 뒤집히면 층이 꼬였을 가능성이 높아서 따로 잡는다.

시그니처 변경은 `signature` 속성이 있는 공개 API 항목(`ts-export`, `ts-field`, `api-symbol`)에만 걸린다. 인자를 하나 더 받는 것처럼 호환되는 변경도 걸리므로 삭제보다 한 등급 낮게 둔다.

**레포가 `risks` 절을 적으면 기본 규칙은 통째로 빠지고 그 절만 쓴다.** 기본 규칙에 하나를 더하고 싶으면 위 다섯을 절에 옮겨 적고 그 아래에 더한다. 기본 규칙과 섞어 쓰면 규칙 파일만 보고는 어떤 규칙이 걸리는지 알 수 없어서 합치지 않는다.

```yaml
risks: [] # 위험 규칙을 전부 끈다
```

- `risks:`만 적고 값을 비우면(`null`) 절이 없는 것으로 보고 기본 규칙이 걸린다. 끄려면 `[]`를 적는다
- 요약 줄 끝에 `규칙 public-api-removed`처럼 기본 규칙 이름이 붙는다
- `structure diff`의 위험 줄 끝에는 규칙의 `reason`이 괄호로 붙는다. 구조 그림은 위험 항목에 `위험 높음 · <reason>` 줄을 달고 `reason`이 없으면 규칙 이름을 쓴다
- `renames`와 `forbidden`에는 기본 규칙이 없다

### `forbidden`

| 칸           | 필수 | 설명                                        |
| ------------ | :--: | ------------------------------------------- |
| `name`       |  Y   | 규칙 이름                                   |
| `from`       |  Y   | 출발 항목에 맞추는 글롭                     |
| `to`         |  Y   | 닿으면 안 되는 항목에 맞추는 글롭           |
| `extractor`  |  N   | 이 추출기가 낸 관계만 본다                  |
| `relation`   |  N   | 이 종류의 관계만 따라간다. 비우면 모든 관계 |
| `transitive` |  N   | `false`면 직접 관계만 본다. 기본 `true`     |
| `message`    |  N   | 위반 줄 끝에 붙는 설명                      |

글롭은 항목 이름과 ID 둘 다에 맞춰 본다. `*`는 `/`까지 포함해 아무 글자나, `?`는 한 글자다. `@gestalt/*`는 `@gestalt/core`와 `@gestalt/code-graph` 둘 다에 맞는다.

`transitive`가 켜져 있으면 다른 항목을 거쳐 닿는 것도 위반이다. 위반마다 가장 짧은 경로 하나를 싣는다. 길이가 같은 경로가 여럿이면 관계 ID 순으로 먼저 닿은 경로다.

```
core-stays-low [workspace-deps]: @gestalt/core -> @gestalt/utils -> @gestalt/engine (간접) — core는 engine을 몰라야 한다
```

비교할 때는 base에 이미 있던 위반을 뺀다. 규칙 이름과 추출기, 양 끝 ID가 같으면 같은 위반으로 본다. 오래된 위반 때문에 모든 PR 요약에 같은 줄이 뜨지 않게 하려는 것이다.

### `sensitivePaths`

| 칸 | 필수 | 설명 |
| --- | :--: | --- |
| `name` | Y | 규칙 이름. 등급 줄과 승인 게이트 이유에 이 이름이 나온다 |
| `paths` | Y | 레포 루트 기준 글롭의 목록. 하나라도 맞으면 걸린다 |
| `level` | Y | `high`, `medium`, `low` 중 하나 |
| `reason` | N | 왜 민감한지 한 줄. 이름 뒤 괄호에 붙는다 |

바뀐 파일 목록에 맞는 경로가 있으면 걸린다. 파일을 옮겼으면 옛 경로와 새 경로를 둘 다 본다. 그래서 민감 경로 밖으로 옮겨도 걸린다.

글롭은 `forbidden`과 다르다. `**`는 디렉토리 0개 이상, `*`는 `/`를 뺀 아무 글자, `?`는 `/`를 뺀 한 글자, `{a,b}`는 둘 중 하나다. 경로 전체가 맞아야 하므로 디렉토리 아래를 다 보려면 `src/payments/**`처럼 적는다.

**내장 기본값은 없다.** 절이 없으면 `payments`나 `auth` 같은 이름의 경로가 바뀌어도 안 걸린다. 어디가 민감한지는 레포마다 달라서 이름으로 짐작하지 않는다. 아래는 예시다.

```yaml
sensitivePaths:
  - name: auth
    paths: ['src/auth/**', 'src/middleware/session.ts']
    level: high
    reason: 로그인과 권한 판정
  - name: db-migration
    paths: ['migrations/**']
    level: high
    reason: 되돌리기 어려운 변경
  - name: deploy
    paths: ['.github/workflows/**', 'infra/**/*.{yaml,yml}']
    level: medium
```

**이 절을 쓰려면 팀원의 게슈탈트가 모두 이 기능이 든 버전 이상이어야 한다.** 옛 버전은 모르는 절을 오류로 본다. 그러면 구조 변경 요약과 `gestalt structure diff`가 파일 규칙을 통째로 빼고 비교하고 `gestalt structure rules`는 1로 끝난다. 팀이 버전을 올린 뒤에 절을 넣는다.

---

## 리뷰의 위험 등급

리뷰는 변경 하나에 등급 하나를 매긴다. `risks`에 걸린 구조 변경과 `sensitivePaths`에 걸린 파일 가운데 가장 높은 등급이다. 여러 개가 걸려도 점수를 더하지 않는다.

- `high`와 `unknown`은 GitHub PR의 승인을 막는다. 사용자가 approve를 명시하면 풀린다([approve 게이트](./06-code-review.md#approve-게이트))
- `medium`과 `low`는 리포트에만 적는다
- 맞는 추출기가 없는 레포에서 민감 경로에도 안 걸렸으면 `none`이다
- 신뢰하지 않았거나 툴체인이 없어 건너뛴 추출기는 등급을 바꾸지 않고 등급 줄에 이름만 적는다. 그 추출기가 볼 변경은 등급에 안 들어 있다

`unknown`은 등급을 못 구한 것이다. base나 head 커밋을 못 읽었거나, 추출이 오류로 실패했거나, base의 규칙 파일이 깨졌을 때 나온다. 승인 게이트는 매번 새로 추출하고 커밋 시점 캐시를 안 쓴다.

---

## CEL 식

`when`은 [CEL](https://cel.dev)(Common Expression Language) 식이다. 부수 효과가 없고 항상 끝나서 레포에 커밋된 규칙을 그대로 돌려도 안전하다. 같은 입력에 같은 결과가 나오므로 요약이 돌릴 때마다 달라지지 않는다.

평가기는 [`@marcbachmann/cel-js`](https://www.npmjs.com/package/@marcbachmann/cel-js)다. 의존성이 없고 MIT 라이선스다. 식을 돌리기 전에 타입 검사를 할 수 있어서 규칙 파일을 읽을 때 틀린 식을 바로 잡는다.

- 변수는 `before`와 `after`(renames), `change`(risks)만 쓸 수 있다. 다른 이름을 쓰면 읽을 때 오류다
- 식은 참거짓을 내야 한다. 타입 검사에서 다른 타입이 나오면 읽을 때 오류다
- `attributes` 안의 칸은 추출기마다 다르고 `path`는 없을 수도 있다. 없는 칸을 읽으면 평가 중에 실패한다. 칸이 있는지 모르면 `has(after.attributes.signature)`로 먼저 본다

자주 쓰는 꼴은 이렇다.

```
change.type == "removed"
"attributes.signature" in change.changedFields
change.target == "relation" && change.to.startsWith("workspace-package:@gestalt/engine")
has(before.path) && has(after.path) && before.path == after.path
```

---

## 오류가 나면

규칙 오류 메시지에는 파일 경로와 규칙 이름이 들어간다. `.gestalt-structure/rules.yaml의 규칙 export-removed: 식이 틀렸습니다: ...` 꼴이다.

| 자리                                                               | 규칙 파일이나 식이 틀렸을 때                                                                                                                             |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 구조 변경 요약(리뷰, 로컬 PR, Evaluate)과 `gestalt structure diff` | 파일 규칙 없이 ID로 비교하고 [기본 위험 규칙](#기본-위험-규칙)만 건 요약을 내고 오류 칸에 `rules` ID로 싣는다. 요약 아래에 `오류 rules: ...` 줄이 붙는다 |
| `gestalt structure rules`                                          | 오류 줄을 찍고 1로 끝난다                                                                                                                                |
| 리뷰의 위험 등급과 GitHub PR 승인 게이트 | base의 규칙 파일이 깨졌으면 `unknown`이다. head에서만 깨졌으면 등급에 영향이 없다 |

요약이 규칙 때문에 통째로 빠지면 리뷰어는 구조가 안 바뀐 건지 규칙이 깨진 건지 모른다. 그래서 규칙만 빼고 비교는 낸다.

---

## `gestalt structure rules`

의존 금지 규칙만 검사한다. 이름 바뀜과 위험 규칙은 비교할 때만 쓰므로 이 명령과 상관없다.

```bash
gestalt structure rules                       # 작업 트리
gestalt structure rules --ref main            # 커밋이나 브랜치
gestalt structure rules --base main           # main에 이미 있던 위반은 빼고 새 위반만
```

| 옵션             | 설명                                                                       |
| ---------------- | -------------------------------------------------------------------------- |
| `--ref <ref>`    | 검사할 커밋이나 브랜치. 비우면 작업 트리. 규칙 파일도 같은 시점에서 읽는다 |
| `--base <ref>`   | 이 시점에 이미 있던 위반은 뺀다                                            |
| `--rules <path>` | 레포 루트 기준 규칙 파일. 기본 `.gestalt-structure/rules.yaml`             |
| `--no-cache`     | 커밋 시점 캐시를 안 쓴다                                                   |

[공통 옵션](./structure.md#공통-옵션)(`--repo-root`, `--extractor`, `--json`)도 받는다.

```
.gestalt-structure/rules.yaml: 의존 금지 규칙 1개, d65cc6368b → worktree에서 새로 생긴 위반 1개
- core-stays-low [workspace-deps]: @gestalt/core -> @gestalt/utils -> @gestalt/engine (간접) — core는 engine을 몰라야 한다
```

`--base`가 없으면 둘째 칸이 `worktree의 위반 1개`처럼 그 시점의 위반 전부다.

위반이나 오류가 하나라도 있으면 1로 끝난다. 규칙 파일이 없으면 `규칙 파일이 없다` 한 줄을 찍고 0이다. CI에 걸 때는 `--base`에 PR의 merge-base를 넘긴다.

---

## eslint 모듈 경계와 나누는 일

이 레포의 소스 파일 import 방향은 `eslint-rules/module-boundaries.js`가 막는다([모듈 경계](./module-boundaries.md)). 구조 규칙은 그 일을 다시 하지 않는다.

|           | eslint 모듈 경계       | 구조 규칙 `forbidden`                           |
| --------- | ---------------------- | ----------------------------------------------- |
| 보는 것   | 소스 파일의 import 문  | 추출기가 낸 관계(패키지 의존, CI 잡 `needs` 등) |
| 언제      | 파일을 고치는 중, lint | 두 시점을 비교할 때, 리뷰와 PR                  |
| 레포      | 이 레포 전용           | 규칙 파일만 두면 어느 레포에서나                |
| 간접 위반 | 안 본다                | 경로를 따라가서 본다                            |

`package.json`에 의존을 넣기만 하고 아직 import하지 않았으면 eslint는 모르고 구조 규칙은 잡는다. 반대로 파일 하나가 다른 그룹 파일을 import하는 건 eslint만 잡는다.

---

## 한계

- **`gestalt structure diff`는 위반이 있어도 0으로 끝난다.** 요약과 위반을 보여주기만 하고 종료 코드는 추출 오류만 본다. 위반으로 CI를 막으려면 `gestalt structure rules --base`를 건다
- **기본 위험 규칙은 삭제와 의존 역전만 본다.** 시그니처 변경이나 필수 필드 추가는 등급 없이 묶음 판정으로만 깨짐 절에 간다. 요약은 공개 API 묶음에서 지우거나 바꾼 것과 있던 도구나 인터페이스에 필수 필드(`optional`이 `false`인 `ts-field`, `mcp-input-field`)를 새로 더한 것을 깨짐 절로, 그 밖에 새로 생긴 것(같은 비교에서 새로 생긴 도구나 인터페이스 아래의 필수 필드 포함)을 나머지로 보낸다. MCP 도구의 설명(`description`)이나 입력 칸 이름 목록(`fields`)만 바뀐 건 나머지로 간다
- **TypeScript 시그니처는 문자열로 비교한다.** 인터페이스와 객체 타입 별칭은 필드를 따로 떼어서 선택 필드 추가가 깨짐으로 안 뜬다. 함수 매개변수에 선택 인자를 더하는 건 아직 `attributes.signature` 수정이라 깨짐 절에 뜬다. 실제로 깨지는지는 리뷰어가 본다
- **`sensitivePaths`는 리뷰의 위험 등급에만 쓴다.** `gestalt structure diff`와 로컬 PR의 구조 변경 요약에는 안 나온다
- **`forbidden`의 글롭은 이름과 ID만 본다.** 항목의 `attributes`로 거르려면 추출기가 그 값을 이름에 담아야 한다
