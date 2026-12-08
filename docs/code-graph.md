# Code Knowledge Graph

코드베이스를 정적 분석해 의존성 그래프를 빌드하고, 변경 영향 파일을 빠르게 추출해 AI 컨텍스트를 절약한다.

신호는 둘이다. 소스를 파싱해 얻는 import 그래프가 하나고 git 이력에서 뽑는 co-change(함께 바뀐 파일)가 다른 하나다. 둘은 나란히 쌓이며 서로를 대체하지 않는다 — [git co-change 신호](#git-co-change-신호)를 본다.

저장소: `.gestalt/code-graph.db` (WAL SQLite, EventStore DB와 별도)

---

## `ges_code_graph` MCP 툴

### Actions

| Action         | Description                                                    |
| -------------- | -------------------------------------------------------------- |
| `build`        | 코드 그래프 빌드 또는 증분 갱신                                |
| `blast_radius` | 커밋 기준 영향 파일 분석                                       |
| `diff_radius`  | 미커밋 변경 기준 영향 파일 분석                                |
| `query`        | 관련 파일 패턴 검색                                            |
| `co_change`    | git 이력에서 함께 바뀐 파일 조회                               |
| `stats`        | 그래프 통계 조회                                               |
| `skeleton`     | 파일 하나의 시그니처와 줄 번호 조회                            |
| `hot_spots`    | 허브, 큰 파일, 순환 import, 테스트 없는 파일을 측정값으로 판정 |
| `db_exists`    | DB 존재 여부 확인                                              |

`build`와 `db_exists`를 뺀 나머지는 질의 액션이다. 질의 액션은 답하기 전에 그래프를 작업 트리에 맞추고 응답에 `freshness`를 싣는다 — [질의 시점 최신화](#질의-시점-최신화)를 본다.

### Common Parameters

| Parameter  | Type      | Required | Default | Description                                         |
| ---------- | --------- | :------: | ------- | --------------------------------------------------- |
| `action`   | `string`  |    Y     | —       | 수행할 액션 (위 테이블 참고)                        |
| `repoRoot` | `string`  |    Y     | —       | 저장소 절대 경로                                    |
| `refresh`  | `boolean` |    N     | `true`  | 질의 액션 전용. `false`면 질의 전 최신화를 건너뛴다 |

---

### `build`

코드 그래프를 빌드한다. `mode: "incremental"`이면 바뀐 파일만 다시 파싱한다. `gestalt init` 실행 시 post-commit hook이 설치되어 이후 커밋마다 자동 갱신된다. 커밋 사이의 변경은 질의 액션이 답하기 전에 직접 반영하므로 훅만 믿고 기다릴 필요는 없다.

디스크에서 지워진 파일은 full과 incremental 모두에서 그래프에서도 지운다. 그 파일의 노드와 엣지, 파일 stat, 임베딩이 함께 빠진다. 범위(`include`, `exclude`)를 안 준 증분 빌드는 직전 빌드의 범위를 이어받는다. 범위는 `cg_meta` 테이블에 남는다.

파일 파싱이 끝나면 같은 호출에서 git 이력 co-change도 함께 갱신한다. `repoRoot`가 git 레포 최상위가 아니면 이 단계를 건너뛰고 응답에 `coChange`가 실리지 않는다.

#### import 해석

TypeScript와 JavaScript 파일의 import는 이렇게 파일 엣지(`IMPORTS_FROM`)로 바뀐다.

- `./`나 `../`로 시작하면 그 파일 기준 상대 경로로 푼다. `.js`는 `.ts`로 바꾸고 확장자가 없으면 `.ts`를 붙인다
- 그 밖의 이름은 가장 가까운 `tsconfig.json`의 `paths`를 먼저 본다. `extends`와 `baseUrl`을 따른다. `extends` 체인 어디에도 `paths` 키가 없으면 레포 루트까지 위 디렉토리의 `tsconfig.json`을 더 본다. `paths: {}`로 껐으면 거기서 멈추고 별칭 없이 둔다. `baseUrl`만 있으면 비상대 import를 `baseUrl` 기준으로 푼다. `files: []`와 `references`만 둔 설정은 참조한 설정을 순서대로 보고 `paths`나 `baseUrl`이 있는 첫 설정을 쓴다. `paths: {}`로 끈 참조 설정은 건너뛰고 레포 안 참조만 본다
- `#`으로 시작하면 레포 루트 안에서 가장 가까운 `package.json`의 `imports`도 본다. 값이 `@scope/pkg/src/*`처럼 패키지를 가리키면 `node_modules`의 워크스페이스 링크를 따라 원래 위치로 옮긴다. 조건 객체는 고른 조건의 대상이 파일로 안 풀리면 다음 조건을 본다
- 별칭으로 풀린 경로는 실제로 있는 파일일 때만 엣지를 만든다. `node_modules` 안이나 레포 밖으로 풀리거나 어느 설정에도 안 걸리는 외부 패키지는 엣지가 없다
- 별칭 설정(`tsconfig.json`의 `paths`, `baseUrl`, `extends`와 `package.json`의 `imports`)을 바꿨으면 `mode: "full"`로 다시 빌드한다. 증분 빌드도, 질의 직전에 인덱스를 최신으로 맞추는 동작도 설정 파일이 바뀐 걸 알아채지 못해서 import하는 파일을 다시 파싱하지 않는다

`import type`이나 이름이 전부 `type`인 `import { type X }`로만 이어진 엣지에는 `typeOnly`가 붙는다(`cg_edges.type_only`). 런타임에는 사라지는 의존이라 값 import와 갈라 볼 수 있게 표시를 남긴다. 같은 파일을 타입으로도 값으로도 가져오면 값 import로 남는다. 이름 없는 `import { }`와 부수효과 import는 모듈을 실행하므로 값으로 센다.

#### Parameters

| Parameter  | Type                      | Required | Default  | Description      |
| ---------- | ------------------------- | :------: | -------- | ---------------- |
| `repoRoot` | `string`                  |    Y     | —        | 저장소 절대 경로 |
| `mode`     | `"full" \| "incremental"` |    N     | `"full"` | 빌드 방식        |
| `include`  | `string[]`                |    N     | `**/**`  | 포함할 glob 패턴 |
| `exclude`  | `string[]`                |    N     | —        | 제외할 glob 패턴 |

#### Example

```javascript
ges_code_graph({ action: 'build', repoRoot: '/path/to/repo' });
```

```json
{
  "nodesBuilt": 342,
  "edgesBuilt": 1204,
  "timeTakenMs": 1820,
  "installedHook": false,
  "embeddingsBuilt": 0,
  "skippedCount": 0,
  "skippedFiles": [],
  "coChange": {
    "pairs": 4597,
    "commitsUsed": 561,
    "commitsScanned": 906,
    "mode": "full"
  }
}
```

`coChange`가 아예 없으면(`undefined`) 수집을 건너뛴 것이다. 페어가 0건인 것과 다르다.

---

### `blast_radius`

지정된 커밋 기준으로 변경된 파일과 그 영향을 받는 파일을 분석한다.

#### Parameters

| Parameter       | Type       | Required | Default                | Description                                        |
| --------------- | ---------- | :------: | ---------------------- | -------------------------------------------------- |
| `repoRoot`      | `string`   |    Y     | —                      | 저장소 절대 경로                                   |
| `base`          | `string`   |    N     | `"HEAD~1"`             | 비교 기준 커밋 참조                                |
| `changedFiles`  | `string[]` |    N     | git diff에서 자동 추출 | 분석할 변경 파일 목록 (직접 지정 시 git diff 생략) |
| `maxDepth`      | `number`   |    N     | `2`                    | 의존성 탐색 최대 깊이                              |
| `limit`         | `number`   |    N     | `30`                   | 이력 신호에서 가져올 이웃 수 상한(0~500)           |
| `minPairCount`  | `number`   |    N     | `3`                    | 동시등장이 이 미만인 페어는 버린다                 |
| `minConfidence` | `number`   |    N     | `0.3`                  | confidence가 이 미만인 페어는 버린다               |

#### Example

```javascript
ges_code_graph({
  action: 'blast_radius',
  repoRoot: '/path/to/repo',
  base: 'HEAD~1',
  maxDepth: 2,
});
```

```json
{
  "changedFiles": ["src/auth/oauth.ts"],
  "impactedFiles": ["src/middleware/auth.ts", "src/routes/user.ts", "tests/auth.test.ts"],
  "rankedFiles": [
    {
      "filePath": "src/middleware/auth.ts",
      "origin": "both",
      "hopDistance": 1,
      "coChangeCount": 12,
      "confidence": 0.71,
      "lift": 8.4,
      "isTest": false
    },
    {
      "filePath": "docs/auth-flow.md",
      "origin": "history",
      "coChangeCount": 7,
      "confidence": 0.54,
      "lift": 11.2,
      "isTest": false
    },
    {
      "filePath": "src/routes/user.ts",
      "origin": "import",
      "hopDistance": 2,
      "isTest": false
    }
  ],
  "coChangeAvailable": true,
  "coChangeTruncated": false,
  "coChangeMatchedCapped": false,
  "coChangeTotalMatched": 2,
  "riskScore": 0.62,
  "depthExhausted": false,
  "unexploredNodes": 0,
  "summary": "Changed 1 file(s) impact 3 file(s) (1 test files, 2 test functions). Risk: HIGH (62.0%). Git history adds 1 file(s) imports cannot see, 1 confirmed by both signals.",
  "freshness": {
    "status": "refreshed",
    "changed": { "added": 0, "modified": 1, "removed": 0, "touched": 0 },
    "skippedCount": 0,
    "durationMs": 52
  }
}
```

#### 결과 필드

| 필드                    | 설명                                                                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `impactedFiles`         | import 그래프 역방향 BFS 결과. 이력 신호는 여기 안 들어간다                                                                                      |
| `rankedFiles`           | 두 신호를 합쳐 출처를 붙인 목록. `both` → `history` → `import` 순                                                                                |
| `coChangeAvailable`     | 이력 신호가 실제로 실렸는지                                                                                                                      |
| `coChangeReason`        | 신호가 없거나 이웃이 0건일 때 그 사유                                                                                                            |
| `coChangeTruncated`     | 이력 이웃이 `limit`에 잘렸다. 켜지면 `rankedFiles`의 `history` 항목은 하한이다 — 다만 보인 것은 전체 순위의 상위 접두사다                        |
| `coChangeMatchedCapped` | 조회가 질의 단 천장(10,000행)에 걸렸다. `coChangeTruncated`와 사유가 다르다 — 이쪽이 켜지면 접두사 보장이 없고 `coChangeTotalMatched`도 하한이다 |
| `coChangeTotalMatched`  | 임계를 통과한 이력 이웃 수. 얼마나 잘렸는지 가늠하는 자리다. `coChangeMatchedCapped`가 꺼져 있을 때만 정확한 수다                                |
| `depthExhausted`        | `maxDepth`에 걸려 탐색이 멈췄고 갈 곳이 남아 있었다                                                                                              |
| `unexploredNodes`       | 그때 다음 홉에서 기다리던 노드 수                                                                                                                |
| `riskScore`             | 위험도 0~1. `depthExhausted`면 하한이다                                                                                                          |
| `ring`                  | 파급 링 그림에 붙는 값. 아래 [파급 링](#파급-링)을 본다. `blast_radius`에만 있다                                                                 |
| `freshness`             | 질의 전 최신화 결과. [`freshness` 필드](#freshness-필드)를 본다                                                                                  |

`rankedFiles`의 `origin`은 세 값이다. `both`는 import와 이력 양쪽에 걸린 파일이고 가장 먼저 읽어야 할 파일이다. `history`는 이력에만 걸려 import 그래프가 원리상 못 보는 파일이다. `import`는 import 신호만 있는 파일이다.

#### 파급 링

`ring`은 결과를 동심원 링으로 그릴 때 쓰는 개수다. 가운데가 바뀐 파일이고 안쪽 링이 직접 사용처(`hopDistance` 1), 바깥 링이 두 단계 건너 파일(`hopDistance` 2)이다. 그림의 라벨도 이 말을 쓴다. 값은 전부 같은 응답의 blast-radius 결과에서 센다. 파일 목록은 응답의 `impactedFiles`에 이미 있어 `ring`에는 개수만 싣는다.

| 필드             | 설명                                                           |
| ---------------- | -------------------------------------------------------------- |
| `changedCount`   | 바뀐 파일 수. 같은 경로를 여러 번 줘도 한 번만 센다            |
| `impactedCount`  | `impactedFiles` 길이. 바뀐 파일도 들어 있다                    |
| `totalCount`     | 그래프에 노드가 있는 파일 수(`stats`의 `totalFiles`와 같은 값) |
| `ratio`          | `impactedCount / totalCount`. 0~1이고 전체가 0이면 0이다       |
| `directCount`    | 직접 사용처 수. 바뀐 파일을 바로 쓰는 파일이다                 |
| `twoHopCount`    | 두 단계 건너 파일 수. 직접 사용처를 쓰는 파일이다              |
| `fartherCount`   | `maxDepth`를 3 이상으로 줬을 때 세 단계 넘어 걸린 파일 수      |
| `depthExhausted` | 결과의 같은 필드. 켜지면 위 개수가 모두 하한이다               |

파일 하나는 가장 가까운 단계 하나에만 센다. 그래서 `changedCount`에 `directCount`, `twoHopCount`, `fartherCount`를 더하면 `impactedCount`와 같다. `diff_radius`에는 `ring`이 없다. 커밋 전 변경을 자주 다시 보는 자리라 전체 파일 수 조회를 더하지 않았다.

그림은 `#code-graph/graph-viz/blast-ring.js`의 `renderBlastRingSvg(summarizeBlastRing(result, totalFiles))`가 그린다. 혼자 서는 SVG 문자열이라 다른 화면에 그대로 넣을 수 있다. 색은 `--gestalt-color-*` 변수로 쓰고 기본 테마 값을 대체값으로 단다. 그래서 화면에 넣으면 그 화면 테마를 따르고 파일 하나로 열어도 색이 빠지지 않는다. 영향 파일 수와 비율, 링마다 파일 수는 글자로 적는다. 개수는 전부 `data-changed`, `data-impacted`, `data-total`, `data-ratio`, `data-direct`, `data-two-hop`, `data-farther`, `data-depth-exhausted` 속성으로도 싣는다. 점은 링마다 상한(24, 40, 56개)까지만 찍고 숫자는 전부를 말한다.

---

### `diff_radius`

아직 커밋되지 않은 변경을 기준으로 영향 파일을 분석한다.

#### Parameters

| Parameter       | Type                              | Required | Default | Description                              |
| --------------- | --------------------------------- | :------: | ------- | ---------------------------------------- |
| `repoRoot`      | `string`                          |    Y     | —       | 저장소 절대 경로                         |
| `diffMode`      | `"staged" \| "unstaged" \| "all"` |    N     | `"all"` | 분석 대상 diff 범위                      |
| `maxDepth`      | `number`                          |    N     | `2`     | 의존성 탐색 최대 깊이                    |
| `limit`         | `number`                          |    N     | `30`    | 이력 신호에서 가져올 이웃 수 상한(0~500) |
| `minPairCount`  | `number`                          |    N     | `3`     | 동시등장이 이 미만인 페어는 버린다       |
| `minConfidence` | `number`                          |    N     | `0.3`   | confidence가 이 미만인 페어는 버린다     |

#### Example

```javascript
ges_code_graph({
  action: 'diff_radius',
  repoRoot: '/path/to/repo',
  diffMode: 'staged',
});
```

```json
{
  "changedFiles": ["src/auth/oauth.ts", "src/config.ts"],
  "impactedFiles": ["src/middleware/auth.ts", "src/app.ts"],
  "rankedFiles": [
    {
      "filePath": "src/middleware/auth.ts",
      "origin": "both",
      "hopDistance": 1,
      "coChangeCount": 9,
      "confidence": 0.6,
      "lift": 7.1,
      "isTest": false
    },
    {
      "filePath": "schemas/gestalt.schema.json",
      "origin": "history",
      "coChangeCount": 3,
      "confidence": 0.43,
      "lift": 14.0,
      "isTest": false
    }
  ],
  "coChangeAvailable": true,
  "coChangeTruncated": false,
  "coChangeMatchedCapped": false,
  "coChangeTotalMatched": 2,
  "riskScore": 0.45,
  "summary": "Changed 2 file(s) impact 2 file(s) (0 test files, 0 test functions). Risk: MEDIUM (45.0%). Git history adds 1 file(s) imports cannot see, 1 confirmed by both signals."
}
```

결과 필드는 `blast_radius`와 같다.

---

### `query`

특정 노드와 관계된 파일을 패턴으로 검색한다.

#### Parameters

| Parameter  | Type                                                          | Required | Default | Description                        |
| ---------- | ------------------------------------------------------------- | :------: | ------- | ---------------------------------- |
| `repoRoot` | `string`                                                      |    Y     | —       | 저장소 절대 경로                   |
| `pattern`  | `"callers_of" \| "callees_of" \| "tests_for" \| "imports_of"` |    Y     | —       | 검색 패턴                          |
| `target`   | `string`                                                      |    Y     | —       | 검색 대상 노드 이름 또는 파일 경로 |

#### Example

```javascript
ges_code_graph({
  action: 'query',
  repoRoot: '/path/to/repo',
  pattern: 'callers_of',
  target: 'validateToken',
});
```

```json
{
  "nodes": [
    {
      "id": "function:/path/to/repo/src/middleware/auth.ts:checkAuth",
      "kind": "Function",
      "name": "checkAuth",
      "filePath": "/path/to/repo/src/middleware/auth.ts",
      "lineStart": 12,
      "lineEnd": 28,
      "isTest": false,
      "updatedAt": 1780000000000
    }
  ],
  "edges": [
    {
      "id": 41,
      "kind": "CALLS",
      "sourceId": "function:/path/to/repo/src/middleware/auth.ts:checkAuth",
      "targetId": "function:/path/to/repo/src/auth/token.ts:validateToken",
      "line": 19,
      "updatedAt": 1780000000000
    }
  ]
}
```

---

### `co_change`

git 이력이 함께 바뀌었다고 말하는 파일을 조회한다. `target`을 주면 그 파일의 이웃을, 생략하면 레포 전체 상위 페어를 돌려준다.

#### Parameters

| Parameter       | Type     | Required | Default     | Description                                                                                       |
| --------------- | -------- | :------: | ----------- | ------------------------------------------------------------------------------------------------- |
| `repoRoot`      | `string` |    Y     | —           | 저장소 절대 경로                                                                                  |
| `target`        | `string` |    N     | —           | 기준 파일. 생략하면 레포 전체 상위 페어                                                           |
| `limit`         | `number` |    N     | `30` / `50` | 반환 개수(0~500). `target`이 있으면 `DEFAULT_NEIGHBOR_LIMIT`(30), 없으면 `DEFAULT_PAIR_LIMIT`(50) |
| `minPairCount`  | `number` |    N     | `3`         | 동시등장이 이 미만인 페어는 버린다                                                                |
| `minConfidence` | `number` |    N     | `0.3`       | confidence가 이 미만인 페어는 버린다                                                              |

`target`은 절대 경로와 레포 상대 경로를 모두 받는다. 내부 저장은 절대 경로이므로 응답도 절대 경로로 돌아온다.

#### Example

```javascript
ges_code_graph({
  action: 'co_change',
  repoRoot: '/path/to/repo',
  target: 'src/humanize/index.ts',
});
```

```json
{
  "target": "/path/to/repo/src/humanize/index.ts",
  "neighbors": [
    {
      "filePath": "/path/to/repo/src/humanize/check.ts",
      "pairCount": 8,
      "confidence": 0.67,
      "lift": 30.4
    },
    {
      "filePath": "/path/to/repo/plugin/role-agents/humanize-monolith/AGENT.md",
      "pairCount": 6,
      "confidence": 0.5,
      "lift": 13.0
    }
  ],
  "pairs": [],
  "commitsUsed": 561,
  "commitsScanned": 906,
  "pairsInDb": 4597,
  "totalMatched": 12,
  "truncated": false,
  "matchedCapped": false,
  "available": true
}
```

| 필드             | 설명                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------- |
| `neighbors`      | `target`을 준 경우의 이웃 목록                                                        |
| `pairs`          | `target`을 생략한 경우의 상위 페어 목록                                               |
| `commitsUsed`    | 필터를 통과해 실제로 센 커밋 수                                                       |
| `commitsScanned` | 읽은 전체 커밋 수                                                                     |
| `pairsInDb`      | DB에 저장된 전체 페어 수                                                              |
| `totalMatched`   | 임계를 통과한 행 수. 하한이 아니라 정확한 수다 — `matchedCapped`가 켜졌을 때만 예외다 |
| `truncated`      | 반환 목록이 `limit`에 잘렸는지. 잘려도 돌려준 목록은 전체 순위의 상위 접두사다        |
| `matchedCapped`  | 질의가 천장(10,000행)에 걸렸는지. `truncated`와 따로 읽어야 한다                      |
| `available`      | 수집이 됐는지                                                                         |
| `reason`         | 결과가 비었을 때 그 사유                                                              |

`available: false`면 수집 자체가 안 된 것이다. `available: true`인데 결과가 비었으면 임계를 넘는 페어가 없거나 경로가 안 맞는 것이다. `pairsInDb`가 그 둘을 가른다.

---

### `stats`

코드 그래프 통계를 반환한다.

#### Parameters

| Parameter  | Type     | Required | Default | Description      |
| ---------- | -------- | :------: | ------- | ---------------- |
| `repoRoot` | `string` |    Y     | —       | 저장소 절대 경로 |

#### Example

```javascript
ges_code_graph({ action: 'stats', repoRoot: '/path/to/repo' });
```

```json
{
  "totalFiles": 87,
  "totalNodes": 342,
  "totalEdges": 1204,
  "lastBuiltAt": 1780000000000,
  "dbSizeBytes": 204800
}
```

---

### `skeleton`

파일 하나의 시그니처와 줄 번호를 돌려준다. 함수와 클래스, 메서드, 타입(interface, type alias, enum, namespace), 그리고 최상위 변수가 대상이다. 본문과 import는 뺀다. 초기값이 60자를 넘으면 `…`로 접는다. 화살표 함수는 `=>`까지만 싣고 클래스와 인터페이스 멤버는 들여쓴다.

파일을 통째로 읽기 전에 부른다. 구조와 줄 번호를 먼저 보고 필요한 구간만 offset과 limit로 읽으면 된다.

#### Parameters

| Parameter  | Type     | Required | Default | Description                                                                  |
| ---------- | -------- | :------: | ------- | ---------------------------------------------------------------------------- |
| `repoRoot` | `string` |    Y     | —       | 저장소 절대 경로                                                             |
| `filePath` | `string` |    Y     | —       | 대상 파일. 절대 경로나 `repoRoot` 기준 상대 경로. `repoRoot` 밖이면 거절한다 |

#### 언어별 동작

| 언어                                            | 출처               | 내용                                                                                           |
| ----------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------- |
| TS/JS (`.ts` `.tsx` `.js` `.jsx` `.mjs` `.cjs`) | 디스크의 현재 내용 | TypeScript 컴파일러 API로 뽑은 시그니처                                                        |
| 그 밖의 언어                                    | 그래프 store       | 노드 종류와 이름, 줄 범위만. 첫 줄 끝에 `[시그니처 미지원 언어라 그래프 노드 이름만]`이 붙는다 |

#### Example

```javascript
ges_code_graph({
  action: 'skeleton',
  repoRoot: '/path/to/repo',
  filePath: 'packages/code-graph/src/code-graph/lock.ts',
});
```

응답은 JSON이 아니라 텍스트 그대로다.

```
원본 4,211자 → 899자 (78.7% 줄임) — packages/code-graph/src/code-graph/lock.ts
L11 export const LOCK_STALE_MS = 10 * 60 * 1000
L20-24 interface LockContent
  L21 pid: number
  L22 token: string
  L23 acquiredAt: number
L26-31 export interface LockHandle
  L27 readonly path: string
  L28 readonly token: string
  L30 release(): boolean
L81-115 export function tryAcquireLock(path: string, opts: LockOptions = {}): LockHandle | null
L144-157 export async function acquireLock(path: string, opts: LockOptions & { timeoutMs?: number; pollMs?: number } = {}): Promise<LockHandle | null>
```

첫 줄은 줄인 크기와 파일 경로다. 그 아래로 한 줄에 하나씩 `L시작-끝 시그니처`가 온다. 한 줄짜리 선언은 `L11`처럼 시작 줄만 적는다. 뽑을 선언이 없으면 둘째 줄이 `(선언 없음)`이다. 최신화가 `stale`로 끝났으면 둘째 줄에 `(갱신 중이라 이전 그래프 기준)`이 끼어든다. 예시는 원래 출력에서 몇 줄을 덜어냈다.

이 레포에서 `src` 아래 TS 파일 231개를 돌리면 평균 81.7%가 줄었다 (`aface68` 기준). 그때 잰 스냅숏이라 파일이 바뀌면 같이 움직인다.

---

### `hot_spots`

그래프의 노드와 엣지만으로 손볼 곳 네 가지를 판정하고 사실 문장을 만든다. LLM을 부르지 않는다. 정렬 기준 끝에 경로를 둬서 같은 그래프면 결과와 문장이 글자 하나까지 같다.

| 판정        | 기준                                                                                                                                                                                                                    |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 허브        | 테스트가 아닌 파일 5개 이상이 import하는 코드 파일 중 많은 순 상위 10개. 테스트 파일이 import한 것은 안 센다                                                                                                            |
| 큰 파일     | 800줄 이상인 코드 파일 중 긴 순 상위 10개. 줄 수는 디스크에서 읽고 800줄이 될 수 없을 만큼 작은 파일은 읽지 않는다. 줄 수를 못 읽은 파일은 판정에서 빼고 `counts.unreadableFileCount`로 센다                            |
| 순환 import | 값 import 엣지로 닫히는 고리. 서로 오가며 import하는 파일 묶음 하나를 고리 하나로 센다. 자기 자신을 import하는 파일도 고리 하나지만 더 큰 고리에 이미 들어 있으면 따로 안 센다. 목록은 파일이 많은 고리부터 상위 10개다 |
| 테스트 없음 | 다른 파일이 import하는데 그 파일을 직접 import하는 테스트 파일이 없는 코드 파일. 아무도 import하지 않는 파일(진입점 같은)은 안 센다. 목록은 import하는 파일이 많은 순 상위 10개고 수가 같으면 경로순이다                |

기준은 절대값과 상위 N이고 파일 수 대비 비율은 안 쓴다. 비율로 잡으면 파일이 많은 레포일수록 기준이 올라가 허브가 하나도 안 잡힌다.

목록은 상위 N개로 자르지만 `counts`의 `hubCount`, `largeFileCount`, `cycleCount`, `untestedCount`는 판정된 전체 수다. 테스트 파일이 0개면 `untested` 목록은 늘 비고 `untestedCount`만 센다. 잘렸으면 문장에 "목록에는 … k개만 실었다"가 붙는다. 순환 고리 하나의 `files`에는 묶인 파일이 전부 들어 있고 문장에는 앞 5개만 적고 "외 K개"를 붙인다.

import type과 `import { type X }`만 가져오는 엣지(`typeOnly`)는 순환으로 세지 않는다. 런타임에는 없는 의존이라서다. 비교할 수 있게 import type까지 넣어 센 값도 `counts.cycleCountIncludingTypeOnly`에 싣는다. 이 액션을 넣을 때 이 레포에서 세 보니 값 import 고리가 0개, import type까지 넣으면 12개였다.

#### Parameters

| Parameter  | Type      | Required | Default | Description                             |
| ---------- | --------- | :------: | ------- | --------------------------------------- |
| `repoRoot` | `string`  |    Y     | —       | 저장소 절대 경로                        |
| `refresh`  | `boolean` |    N     | `true`  | 답하기 전에 그래프를 작업 트리에 맞출지 |

#### Example

```javascript
ges_code_graph({ action: 'hot_spots', repoRoot: '/path/to/repo' });
```

```json
{
  "hubs": [
    {
      "kind": "hub",
      "filePath": "/path/to/repo/src/core/types.ts",
      "files": ["/path/to/repo/src/core/types.ts"],
      "value": 96,
      "sentence": "src/core/types.ts: 테스트가 아닌 파일 96개가 이 파일을 import한다."
    }
  ],
  "largeFiles": [],
  "cycles": [],
  "untested": [],
  "counts": {
    "codeFileCount": 776,
    "testFileCount": 602,
    "hubCount": 23,
    "largeFileCount": 14,
    "unreadableFileCount": 0,
    "cycleCount": 0,
    "cycleCountIncludingTypeOnly": 12,
    "untestedCount": 41
  },
  "sentences": [
    "허브 파일 23개: 테스트가 아닌 파일 5개 이상이 import하는 파일이다. 목록에는 많은 순으로 10개만 실었다. 가장 많은 파일은 96개가 import한다.",
    "큰 파일 14개: 800줄 이상인 코드 파일이다. 목록에는 긴 순으로 10개만 실었다. 가장 긴 파일은 3350줄이다.",
    "순환 import 0개: 값 import로 닫히는 고리만 셌다. import type까지 넣으면 12개다.",
    "테스트 없음 41개: 다른 파일이 import하는 코드 파일인데 직접 import하는 테스트가 없다. 목록에는 import하는 파일이 많은 순으로 10개만 실었다."
  ],
  "freshness": { "status": "fresh", "checkedFiles": 1378, "durationMs": 40 }
}
```

`sentences`는 허브, 큰 파일, 순환, 테스트 없음 순서로 늘 네 줄이다. 판정된 파일이 없으면 "없음" 문장이 그 자리에 온다. 테스트 파일이 그래프에 하나도 없으면 `untested`는 비고 문장이 그 사실을 말한다. 그래프가 없으면 다른 질의 액션처럼 `freshness`가 `{ "status": "skipped", "reason": "no_graph" }`이고([`freshness` 필드](#freshness-필드)) 목록은 빈다.

코드에서는 `codeGraphEngine.hotSpots(repoRoot)`나 `computeHotSpots(nodes, edges, opts)`를 부른다. 순환만 필요하면 `findImportCycles(edges)`를 쓴다. 셋 다 `#code-graph/code-graph/index.js`에서 export한다.

---

### `db_exists`

코드 그래프 DB가 존재하는지 확인한다. `build` 전에 호출해 증분 갱신 여부를 판단할 때 사용한다.

#### Parameters

| Parameter  | Type     | Required | Default | Description      |
| ---------- | -------- | :------: | ------- | ---------------- |
| `repoRoot` | `string` |    Y     | —       | 저장소 절대 경로 |

#### Example

```javascript
ges_code_graph({ action: 'db_exists', repoRoot: '/path/to/repo' });
```

```json
{ "exists": true }
```

---

## 질의 시점 최신화

질의 액션(`blast_radius`, `diff_radius`, `query`, `co_change`, `stats`, `skeleton`, `hot_spots`)은 답하기 전에 그래프를 작업 트리에 맞춘다. 커밋 안 한 변경도 반영된다. 예전에는 post-commit 훅이 돌 때만 갱신돼서 커밋 사이에 고친 파일은 그래프에 없었다. 그 상태로 `diff_radius`를 부르면 방금 추가한 import가 영향 범위에서 빠졌다.

`build`와 `db_exists`는 그대로다. 그래프 DB가 아직 없으면 질의가 처음부터 빌드하지 않는다. 그때는 `freshness.status`가 `skipped`로 오고 먼저 `build`를 불러야 한다.

### 드리프트 검사

파일마다 size와 mtime을 `cg_file_stat` 테이블에 둔다. 질의가 들어오면 지금 파일 목록과 이 표를 맞대본다.

- size와 mtime이 둘 다 같으면 파일을 안 읽는다
- 하나라도 다르면 읽어서 sha256으로 확정한다. 내용이 같으면(touch만 한 경우) stat만 고쳐 쓰고 다시 파싱하지 않는다
- 표에 없는 파일은 added, 디스크에서 사라진 파일은 removed다
- mtime이 마지막 확인 시각과 2초 안쪽인 행은 stat이 같아도 다시 읽는다. 같은 mtime 해상도 안에서 다시 쓰인 파일은 stat만으로 못 가른다 (git의 racy-clean과 같은 문제다)

바뀐 게 있으면 증분 빌드를 돈다. 바뀌었거나 지워진 파일을 참조하던 파일도 1-hop까지 다시 파싱한다. 파일 F를 다시 파싱하면 F를 가리키던 A→F 엣지까지 같이 지워지는데, A는 안 바뀌었으니 다시 파싱하지 않으면 그 엣지가 영영 안 돌아온다.

### 동시 갱신 락

워크트리 여럿과 MCP 서버, CLI가 같은 DB를 갱신할 수 있다. 그래서 갱신은 `.gestalt/code-graph.lock`을 잡고 한다.

- 락 파일은 `wx`로 배타 생성하고 pid와 토큰을 담는다
- 해제할 때는 pid와 토큰이 둘 다 내 것일 때만 지운다. 오래 걸려 stale로 판정된 락은 다른 프로세스로 넘어갔을 수 있는데, 원래 주인이 그걸 지우면 안 된다
- 주인 프로세스가 죽었거나 10분 넘게 잡힌 락은 넘겨받는다
- 락을 못 잡으면 1.5초까지 기다린다. 그래도 안 되면 이전 그래프로 답하고 `freshness.status`를 `stale`로 단다
- 락을 잡은 뒤 드리프트를 한 번 더 본다. 기다리는 사이 다른 쪽이 같은 변경을 반영했으면 다시 빌드하지 않는다

최신화가 실패해도 질의는 막지 않는다. 이전 그래프로 답하고 `stale`(`reason: "refresh_failed"`)을 단다. 이전 그래프로라도 답하는 게 아예 못 답하는 것보다 낫다.

### 다시 파싱할 게 많을 때

질의 전 최신화는 그 자리에서 다시 파싱할 파일이 200개(`MAX_INLINE_PARSE`)를 넘으면 반영하지 않는다. 이전 그래프로 바로 답하고 `freshness`를 `stale`(`reason: "reindex_pending"`)로 단다. 업그레이드 직후의 옛 DB나 큰 브랜치 전환이 여기에 걸린다.

세는 기준은 이렇다.

- 색인 버전이 다른 옛 DB(아래 [이전 버전 DB](#이전-버전-db))는 범위 안의 지원 파일 전부를 센다
- 그 밖에는 드리프트의 added와 modified를 더한다
- touch만 한 파일은 세지 않는다. 해시가 같아 stat만 고치고 파싱은 안 한다
- 1-hop 참조 파일의 재파싱도 세지 않는다

옛 DB는 `cg_file_stat` 행이 없어서 드리프트 검사가 파일을 전부 읽고 해시를 낸다. 어차피 넘길 거라면 그 비용도 아깝기 때문에 드리프트 검사까지 건너뛴다.

넘긴 재색인은 MCP 서버가 `gestalt-hook reindex <repoRoot>`를 detached 프로세스로 띄워 처리한다. 훅의 [백그라운드 갱신](#그래프-갱신은-백그라운드로)과 엔트리도 같고 락도 같다. 다른 점은 훅 설정을 안 본다는 것이다. 훅은 기본이 꺼짐이라 `refresh` 명령은 대부분의 환경에서 아무것도 안 한다. 질의가 넘긴 재색인까지 거기 묶이면 영영 안 돈다.

- 같은 레포에는 30초 안에 다시 띄우지 않는다. 간격 스탬프는 훅과 같은 `.gestalt/hooks/refresh.stamp`를 쓴다
- 다른 프로세스가 갱신 락을 쥐고 있으면 띄우지 않는다

재색인이 끝나기 전까지 들어오는 질의는 계속 `reindex_pending`과 함께 이전 그래프 기준으로 답을 받는다. 끝난 뒤에는 `fresh`가 온다. 백그라운드 프로세스 말고도 `build` 액션이나 post-commit 훅의 증분 빌드가 먼저 돌면 그쪽에서 끝난다.

기준값 200은 락 대기 상한(1.5초)을 넘기지 않으려고 잡았다. 파일당 파싱 비용은 이 레포가 약 3.4ms(파일 484개 콜드 빌드 1.6초), 모노레포가 약 6.9ms(8,118개 파싱 56초)였다. 느린 쪽으로 200개면 약 1.4초다.

### 이전 버전 DB

이 버전 전에 빌드한 `.gestalt/code-graph.db`는 지우지 않고 그대로 써도 된다.

- 새로 생긴 테이블과 `cg_nodes.doc`, `cg_edges.type_only` 컬럼은 DB를 열 때 붙는다
- `cg_meta`의 색인 버전 키 세 개(`doc_index_version`, `parser_version`, `commit_text_index_version`)가 없거나 지금 값과 다르면 한 번 전량 다시 색인한다. 주석 색인과 파서 버전은 파일을 다시 파싱하고 커밋 메시지 색인은 git 이력을 처음부터 다시 읽는다. 파서 버전은 별칭 import 해석과 타입 전용 표시가 들어오면서 생겼다. 바뀐 파일이 없어도 다시 빌드하면 그 엣지가 채워진다

이 전량 재색인은 질의 경로에서 돌지 않는다. 파일이 200개를 넘는 레포라면 위의 `reindex_pending` 흐름을 탄다. `build` 액션은 `mode: "incremental"`로 불러도 버전이 다르면 전량으로 돈다.

main 코드로 빌드한 이 레포의 DB(파일 484개)를 이 버전으로 열어 잰 결과는 이렇다.

| 상황                                 | 결과                                                                       |
| ------------------------------------ | -------------------------------------------------------------------------- |
| 첫 질의의 최신화                     | 22ms, `stale`(`reindex_pending`). `blast_radius`는 이전 그래프로 정상 응답 |
| 백그라운드 재색인 2.4초 뒤 다음 질의 | `fresh`                                                                    |

모노레포에서 이걸 질의 자리에서 돌렸다면 콜드 빌드만큼(약 56초) 질의가 멈췄을 것이다.

### `freshness` 필드

질의 액션 응답에 붙는다. `status`에 따라 실리는 필드가 다르다.

| `status`    | 뜻                      | 함께 실리는 필드                                                                                               |
| ----------- | ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| `fresh`     | 바뀐 게 없었다          | `checkedFiles`, `durationMs`                                                                                   |
| `refreshed` | 바뀐 걸 반영하고 답했다 | `changed`(`added`, `modified`, `removed`, `touched` 개수), `skippedCount`, `durationMs`                        |
| `stale`     | 이전 그래프로 답했다    | `reason`(`locked`, `refresh_failed`, `reindex_pending` 중 하나), `message`, `pending`, `toParse`, `durationMs` |
| `skipped`   | 최신화를 안 했다        | `reason`(`no_graph` 또는 `disabled`), `durationMs`                                                             |

`pending`은 반영하지 못한 변경의 개수다. 락 대기에서 끝났을 때와 드리프트를 세어 보고 `reindex_pending`으로 넘겼을 때만 있다. 옛 DB라 드리프트 검사를 건너뛴 `reindex_pending`에는 없다. `toParse`는 `reindex_pending`일 때만 있고 다시 파싱해야 할 파일 수다.

`stale`이 오면 결과에 최근 변경이 빠져 있을 수 있다는 뜻이므로 사용자에게 알린다. 락 때문이었거나 `reindex_pending`이면 잠시 뒤 다시 부르면 된다. `reindex_pending`은 백그라운드 재색인이 끝나면 `fresh`로 바뀐다.

### 끄는 법

기본은 켜져 있다. 끄는 길은 둘이다.

- 호출마다: 입력에 `refresh: false`
- 프로세스 전체: 환경변수 `GESTALT_NO_REFRESH=1`

둘 다 `freshness`는 `{ "status": "skipped", "reason": "disabled" }`로 온다.

### 걸리는 시간

이 레포(그래프 대상 파일 466개)의 `231106e`에서 잰 스냅숏이다. 파일 수가 늘면 함께 움직인다.

| 상황                                             | 시간           |
| ------------------------------------------------ | -------------- |
| 바뀐 파일 없음, 드리프트 검사만                  | 중앙값 약 14ms |
| 파일 하나 고친 뒤 질의 (최신화 + `blast_radius`) | 약 66ms        |

질의마다 돌려도 되는 크기가 된 건 파일 목록 수집이 제외 디렉토리(`node_modules` 등)를 아예 열지 않게 바뀐 덕이다.

---

## Claude Code 훅 (자동 주입)

게슈탈트 플러그인에 Claude Code 훅이 들어 있다. 켜두면 묻지 않아도 세션에 코드 그래프 컨텍스트가 들어간다. 세션을 열 때 레포 맵이 붙는다. 프롬프트를 보내면 관련 심볼 위치가 붙는다. 파일을 고치면 그 파일의 영향 범위가 붙는다. 매번 `ges_code_graph`를 부르지 않아도 어디를 봐야 하는지 알 수 있다.

**Gestalt의 현재 자동 주입 통합은 Claude Code 전용이다.** Codex와 Grok용 통합은 제공하지 않는다. Codex 자체의 수동 설치 desktop 플러그인 훅 지원과 trust, 배포 제한은 [Codex 훅 지원 범위](./codex-hooks.md)에 정리했다. 아래 이벤트와 payload 설명은 Claude Code 기준이다. `ges_code_graph` 질의와 Git post-commit 훅은 이 호스트 훅 통합과 별개다.

### 켜는 법

기본은 꺼져 있다. 플러그인 훅은 게슈탈트 플러그인이 깔린 모든 레포의 모든 프롬프트에 걸린다. 그래서 쓰려는 레포에서만 켠다.

- 레포 단위: `gestalt.json`에 아래를 넣는다
- 프로세스 단위: 환경변수 `GESTALT_CODE_GRAPH_HOOKS=1` (`true`도 된다)

```json
{
  "codeGraph": { "hooks": { "enabled": true } }
}
```

끄려면 설정을 지우거나 `false`로 둔다. `GESTALT_CODE_GRAPH_HOOKS=0`(또는 `false`)은 `gestalt.json` 설정보다 우선해서 끈다. 훅 말고 플러그인째 끄려면 `/plugin`에서 비활성화한다.

사용자 전역 설정(`~/.claude/settings.json`)은 건드리지 않는다. 플러그인 훅만 쓴다.

### 그래프 DB가 먼저 있어야 한다

그래프 DB(`.gestalt/code-graph.db`)가 있어야 한다. 훅은 그래프를 새로 만들지 않는다. 처음 빌드는 `gestalt init`이나 `ges_code_graph build`(build-graph 스킬)로 한다.

그래프 DB가 없거나 훅이 꺼져 있으면 셸 단계에서 Node를 띄우지 않고 exit 0으로 끝난다. 이때 걸리는 시간은 중앙값 18ms다.

### 이벤트별로 넣는 것

출력은 `hookSpecificOutput.additionalContext`로 나간다.

| 이벤트             | matcher                   | 넣는 것                                       | 상한   |
| ------------------ | ------------------------- | --------------------------------------------- | ------ |
| `SessionStart`     | `startup\|clear\|compact` | 레포 맵                                       | 1500자 |
| `UserPromptSubmit` | —                         | 프롬프트와 이름이 겹치는 위치 포인터 최대 3개 | 800자  |
| `PostToolUse`      | `Write\|Edit\|MultiEdit`  | 방금 고친 파일의 참조처와 co-change 파일      | 1200자 |
| `Stop`             | —                         | 없음. 백그라운드 갱신만 요청한다              | —      |

`SessionStart`의 레포 맵에는 이런 게 들어간다.

- 파일 수, 노드 수, 갱신 시각
- 디렉토리별 파일 수 상위 8개
- 많이 import되는 파일 상위 6개 (테스트 제외)
- co-change를 수집했는지
- `blast_radius`와 `skeleton` 액션 안내

`resume`은 matcher에서 뺐다. 이어 붙인 세션에는 이미 맥락이 있어서다.

`UserPromptSubmit`의 포인터는 한 줄씩 이렇게 생겼다. 코드 본문은 넣지 않는다. 12자 미만 프롬프트는 건너뛴다.

```text
[gestalt 코드 그래프] 요청과 겹치는 위치예요. 필요할 때만 열어보세요.
- path:line — 함수 이름, N개 파일이 import (커밋 "해상도 점수가" 3건)
```

줄 끝 괄호는 한국어나 티켓으로 걸렸을 때만 붙는다. 꼴은 셋이다.

- `(커밋 "…" N건)`: 프롬프트와 비슷한 커밋 메시지 N건이 이 파일을 건드렸다
- `(주석 "…")`: 이 심볼의 주석에서 맞았다
- `(티켓 PAY-123 N건)`: 이 티켓 키가 붙은 커밋이 이 파일을 N번 건드렸다

따옴표 안은 프롬프트에 적힌 어절 그대로다. 에이전트는 이걸 보고 포인터를 얼마나 믿을지 정한다. 어절 하나가 커밋 1건에서 맞은 것과 티켓이 여러 번 맞은 것은 무게가 다르다.

`PostToolUse`는 방금 고친 파일을 기준으로 두 가지를 넣는다.

- 이 파일을 참조하는 파일 수와 상위 5개. 구현 파일을 먼저 놓고 테스트 수는 따로 적는다
- git 이력에서 함께 자주 바뀐(co-change) 파일 상위 5개와 횟수

같은 세션에서 같은 파일은 한 번만 넣는다.

### 프롬프트 랭킹

`UserPromptSubmit`은 임베딩을 쓰지 않고 어휘 매칭만 쓴다. 임베딩 모델을 불러오는 비용 때문이다.

1. 프롬프트의 영문 식별자를 camelCase, snake_case, kebab-case, 경로 단위로 쪼갠다. 불용어는 뺀다
2. 남은 토큰을 심볼 이름과, repoRoot 기준 상대 경로의 조각에 맞춘다
3. 점수는 맞은 토큰의 IDF 합이다. 아래로 가감한다
   - 경로에서만 맞으면 절반
   - 이름 조각을 많이 덮을수록 가산
   - 프롬프트에 식별자가 통째로 적혔으면 가산
   - 테스트 파일은 감점
4. 파일마다 점수가 가장 높은 노드 하나만 남긴다. 1위 점수의 절반 미만은 버린다

그래프 이웃(PageRank)으로 다시 줄 세우는 단계는 넣지 않았다.

### 한국어 프롬프트

한글로만 쓴 프롬프트에는 맞출 영문 식별자가 없다. 그래서 주석, 커밋 메시지, 티켓 키를 따로 색인해 한국어 어절로 파일을 찾는다. 색인은 빌드와 refresh 때 만들고 훅은 SQL 조회만 한다. 사전은 쓰지 않는다. 구현은 `packages/code-graph/src/code-graph/ko-text.ts`와 `packages/code-graph/src/code-graph/hooks/pointers.ts`에 있다.

**어절 쪼개기.** 어절 끝의 흔한 조사와 어미를 긴 것부터 맞춰 뗀다(은, 는, 이, 가, 을, 를, 에서, 으로, 해줘, 했는데, 는데 등). 떼고 남은 줄기가 2음절 이상일 때만 뗀다. 줄기는 음절 bigram으로 쪼갠다. "점수가"는 "점수"가 되고 "스냅숏"은 "스냅"과 "냅숏"이 된다. 1음절 어절은 쪼개지 않고 그대로 둔다.

- 어디에나 끼는 낱말(코드, 파일, 수정, 확인 등)과 1음절 기능어(것, 수, 좀 등)는 불용어로 뺀다
- `calculateTotal에서`나 `rules가`처럼 영문에 바로 붙은 조사는 낱말로 안 친다
- "해상도"처럼 "도"로 끝나는 낱말은 조사로 보고 "해상"까지 자른다. 색인과 프롬프트가 같은 함수를 써서 매칭은 어긋나지 않는다. 포인터 줄의 괄호에는 프롬프트에 적힌 어절을 그대로 보여준다

**색인하는 곳은 세 군데다.**

| 출처        | 무엇을                                                    | 붙는 곳                            |
| ----------- | --------------------------------------------------------- | ---------------------------------- |
| 주석        | 심볼 바로 앞의 JSDoc이나 줄 주석. 파일 머리 주석          | 심볼 노드, 파일 노드               |
| 커밋 메시지 | 제목과 본문                                               | 그 커밋이 건드린 파일              |
| 티켓 키     | 커밋 메시지와 브랜치 이름의 `[A-Z][A-Z0-9]{1,15}-\d{1,7}` | 그 커밋이 건드린 파일, 횟수와 함께 |

- **주석**은 TypeScript 플러그인만 뽑는다. 다른 언어 플러그인은 아직 주석을 색인하지 않는다. 선언과 주석 사이에 줄바꿈이 하나까지면 붙은 것으로 보고 빈 줄이 끼면 떼어 본다. 파일 머리 주석은 파일 노드에 붙는다. 단 import가 아닌 첫 문장에 빈 줄 없이 붙어 있으면 그 문장의 주석으로 보고 머리 주석에서 뺀다. 한글이 든 주석만 넣고 주석 하나에 400자까지만 본다
- **커밋 메시지**는 co-change가 이미 부르는 `git log` 한 번에서 같이 읽는다. 포맷에 `%s`(제목)와 `%b`(본문)를 더했고 본문은 2000자까지 본다. 파일 1~20개를 건드린 커밋만 넣는다. co-change처럼 20개 초과는 버린다. co-change와 달리 파일 하나짜리 커밋도 쓴다. "이 말로 이 파일을 고쳤다"는 가장 깨끗한 신호라서다. 증분 refresh는 새 커밋만 덧붙인다
- **티켓 키**는 브랜치 이름도 본다(`%D` ref). `UTF-8`, `SHA-256`처럼 같은 꼴인 표준 이름은 뺀다. 접두는 두 글자 이상이어야 한다. `I-7`, `C-11` 같은 한 글자 접두는 humanize 룰 ID라서 안 잡는다. gestalt에서 티켓으로 잡히던 것은 대부분 이 룰 ID였다

커밋은 커밋 하나를 문서 하나로 둔다. 처음에는 파일마다 커밋 메시지 단어를 합쳤다. 그러자 서로 무관한 커밋 수백 개를 탄 파일이 단어를 다 모아 아무 프롬프트에나 걸렸다. 지금은 프롬프트와 비슷한 커밋을 먼저 찾고 그 커밋이 건드린 파일을 낸다.

**점수 매기기.**

1. 어절의 bigram 중 절반 이상이 맞아야 그 어절이 걸린 것으로 친다. 어절 점수는 맞은 bigram의 IDF 합을 bigram 수의 제곱근으로 나눈 값이다
2. 주석에서 맞은 점수는 그 심볼 노드의 점수에 더한다
3. 커밋은 서로 다른 어절 2개 이상이 같은 커밋 메시지에서 맞아야 쓴다. 커밋 점수에 BM25식 길이 보정(k1 1.2, b 0.75)을 걸어 본문이 긴 커밋이 단어 수만으로 이기지 않게 한다
4. 커밋 점수 상위 20개만 쓴다. 각 커밋의 점수는 그 커밋이 건드린 파일에 `1 + log2(파일 수)`로 나눠 준다
5. 파일의 커밋 점수는 걸린 커밋 몫의 합이다. 2등 커밋부터 0.5씩 거듭 깎는다. 테스트 파일은 0.7배다
6. 티켓 키가 맞으면 그 티켓으로 가장 많이 고친 파일에만 `12 + log2(1 + 횟수)`를 더한다. 다른 신호 없이도 1위가 되는 크기다. 한두 번 걸친 파일은 뺀다. 후속 PR은 앞 PR과 다른 파일을 고치는 일이 많아서 그런 파일까지 넣으면 정밀도가 깎인다. 모노레포의 [티켓 롤링 평가](#한국어-매칭-평가)에서 이렇게 좁히자 정밀도가 41.0%에서 44.1%로 올랐다. 맞힌 비율은 63.3%에서 60.3%로 내렸다

세 신호는 파일마다 더해서 영문과 같은 랭킹 경로로 들어간다. 같은 파일을 영문 토큰과 한국어 어절이 함께 가리키면 점수가 서로를 보강한다.

최근 커밋에 가중치를 더 주는 방안도 시험했다가 뺐다. 시점 분할 평가에서 오히려 맞힌 비율이 떨어졌다. 문턱 12에서 가중치 0.5를 주면 16.5%가 14.8%가 됐다.

### 관련성 게이트

점수가 나왔다고 다 넣지 않는다. 1위 점수가 4 이상이어야 하고 포인터마다 증거 조건을 따로 통과해야 넣는다. 증거 조건은 셋 중 하나다.

- 티켓 키가 맞았다
- 그 포인터에서 서로 다른 영문 토큰과 한글 어절을 합쳐 2개 이상 맞았다
- 조각 2개 이상짜리 식별자(예: `detectDrift`)가 프롬프트에 통째로 적혔고 그게 고른 심볼 이름이다

증거 조건은 `push`처럼 짧고 드문 이름 하나만 맞은 경우를 거르려고 넣었다. 예전에는 고른 포인터 셋을 합쳐 셌다. 그러면 "점심"이 한 파일에, "먹을지"가 다른 파일에 맞아도 둘이 같이 통과했다. 그래서 포인터마다 따로 본다.

프롬프트에 한글 내용어 어절이 2개 이상이면 문턱을 하나 더 건다. 점수가 `max(4, 3.5 × ln(1 + N))` 이상인 포인터만 넣는다. 한국어로 걸린 포인터만이 아니라 영문으로 걸린 포인터도 똑같이 이 문턱을 넘어야 한다. 한국어 프롬프트에서 영문 포인터는 대부분 handler, button 같은 일반 단어로 걸린다. 모노레포에서 커밋 재생을 영문 신호만으로 재면 넣었을 때 정밀도가 2%였다. 한글 내용어가 한 어절뿐이면 영문 프롬프트에 토씨가 붙은 꼴로 보고 문턱을 걸지 않는다.

문턱 아래여도 넣는 예외가 둘 있다.

- 티켓 키가 맞은 포인터
- 조각 여러 개짜리 식별자(예: `computeResolution`)를 프롬프트에 통째로 적었고 그게 고른 심볼 이름인 포인터

N은 색인한 커밋 수와 주석이 붙은 노드 수 중 큰 쪽이다. `ln(1 + N)`이 IDF 최댓값이니 3.5배는 "가장 드문 bigram 서너 개 몫"이라는 뜻이다. 고정값으로 두면 레포 크기에 따라 뜻이 달라진다.

| 레포                       | N                                      | 문턱  |
| -------------------------- | -------------------------------------- | ----- |
| gestalt                    | 약 430                                 | 약 21 |
| 모노레포 (Nx, 커밋 약 12k) | 약 8천 (커밋 7990개, 주석 노드 4520개) | 약 31 |

배수는 [커밋 재생](#한국어-매칭-평가)의 넣었을 때 정밀도로 골랐다. 두 레포 모두 3.5가 가장 좋았다. 4로 올리면 gestalt는 그대로고 모노레포는 정밀도와 맞힌 비율이 함께 내린다.

| 배수 | gestalt 정밀도 | 모노레포 정밀도 | 모노레포 맞힌 비율 |
| ---- | -------------- | --------------- | ------------------ |
| 3    | 63.0%          | 38.3%           | 5.1%               |
| 3.5  | 70.8%          | 52.8%           | 3.0%               |
| 4    | 70.8%          | 48.1%           | 2.1%               |

처음에는 배수가 2였고 한국어로만 걸린 포인터에만 걸었다. gestalt에서는 그 문턱(12 근처) 아래 정밀도가 5%, 위가 26%라 쓸 만했다. 그런데 모노레포에서 2배 문턱은 17.97인데, 문턱을 걸기 전 점수를 구간으로 나눠 보니 25 미만은 정밀도가 7~8%, 25 이상은 34%였다. 2배로는 잡음 구간이 그대로 들어와서 올렸다.

### 같은 포인터를 두 번 넣지 않는다

세션마다 상태 파일 `.gestalt/hooks/sessions/<session_id>.json`을 두고 최근 넣은 포인터 40개를 기억한다.

- 키는 줄 범위가 아니라 `파일#심볼이름`이다. 위에 줄이 추가돼 줄 번호가 밀려도 같은 심볼은 다시 넣지 않는다
- 상위 3개를 먼저 고르고 그중 이미 넣은 걸 뺀다. 그래서 같은 프롬프트를 다시 보내면 약한 후보로 빈자리를 채우지 않고 아무것도 안 넣는다
- 7일 넘게 안 쓰인 상태 파일은 `SessionStart` 때 지운다

### 그래프 갱신은 백그라운드로

훅 프로세스 안에서는 [질의 시점 최신화](#질의-시점-최신화)를 돌리지 않는다. 엔진이 typescript 파서까지 불러와서 기동만 260ms가 걸린다. 대신 `gestalt-hook refresh <repoRoot>`를 detached 프로세스로 띄우고 바로 끝난다.

| 이벤트             | 갱신 요청 | 간격 제한 |
| ------------------ | --------- | --------- |
| `SessionStart`     | 한다      | —         |
| `PostToolUse`      | 한다      | 5초       |
| `UserPromptSubmit` | 한다      | 30초      |
| `Stop`             | 한다      | —         |

갱신 락(`.gestalt/code-graph.lock`)이 잡혀 있으면 띄우지 않는다. 10분 넘은 락은 무시한다. 첫 refresh가 오래 걸리는 큰 레포에서도 `UserPromptSubmit`은 갱신을 기다리지 않고 기존 그래프로 답한다.

### 타임아웃과 실패

`hooks.json`의 timeout과 훅 안의 자체 데드라인이 따로 있다. 자체 데드라인이 더 짧아서 Claude Code가 훅을 끊기 전에 먼저 끝낸다. 넘기면 아무것도 넣지 않고 조용히 끝난다.

| 이벤트             | `hooks.json` timeout | 자체 데드라인 |
| ------------------ | -------------------- | ------------- |
| `SessionStart`     | 5초                  | 2000ms        |
| `UserPromptSubmit` | 3초                  | 1000ms        |
| `PostToolUse`      | 3초                  | 1000ms        |
| `Stop`             | 2초                  | 500ms         |

모든 경로가 exit 0으로 끝난다. 로그는 stderr로만 쓴다. Claude Code는 exit 0인 훅의 stderr를 디버그 로그에만 남기므로 화면에는 안 뜬다.

### 실행 파일 찾기

훅 명령은 `scripts/code-graph-hook.sh`를 거친다. 이 런처가 `gestalt-hook`을 찾는 순서는 이렇다.

1. `GESTALT_HOOK_BIN`. 절대 경로만 받고 상대 경로는 거부한다
2. 캐시해둔 경로
3. 둘 다 없으면 백그라운드로 해석을 시작하고 이번 호출은 조용히 끝난다

해석 순서는 `scripts/mcp-serve.sh`와 같다.

1. Node >= 22를 찾는다 (nvm, fnm, Volta, Homebrew). 이 탐색은 `scripts/lib/pick-node.sh`를 mcp-serve.sh와 함께 쓴다
2. 전역 `gestalt-hook`
3. 플러그인 버전으로 핀한 `npx --offline`
4. 네트워크

결과는 `${CLAUDE_PLUGIN_DATA}/hook-launcher-<버전>`에 캐시한다. 해석에 실패하면 1시간 동안 다시 시도하지 않는다. 그래서 설치 직후 첫 프롬프트 한 번은 아무것도 안 들어갈 수 있다.

`gestalt-hook`은 npm 패키지에 새로 생긴 bin이다(`dist/bin/gestalt-hook.js`). CLI(`gestalt`)를 거치지 않는 얇은 엔트리다.

### 한국어 매칭 평가

`scripts/eval-hook-korean.ts`는 레포의 과거 시점으로 돌아가 한국어 매칭이 실제로 맞히는지 잰다.

```bash
pnpm tsx scripts/eval-hook-korean.ts [--repo <path>] [--before 2026-09-04] \
  [--sessions <dir> | --sessions-match <문자열> | --all-sessions] [--worktree <path>] [--keep]
```

| 옵션                        | 뜻                                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------- |
| `--repo <path>`             | 평가할 레포. 비우면 현재 레포다                                                        |
| `--before <날짜>`           | 이 날짜 직전의 마지막 커밋을 T로 잡는다. 기본값은 `2026-09-04`다                       |
| `--sessions <dir>`          | 실제 프롬프트를 꺼낼 세션 디렉토리 하나                                                |
| `--sessions-match <문자열>` | `~/.claude/projects` 아래에서 이름에 이 문자열이 든 세션 디렉토리를 모두 쓴다          |
| `--all-sessions`            | `--sessions-match gestalt`와 같다. 예전 동작을 그대로 둔 것이다                        |
| `--worktree <path>`         | `--keep`으로 남겨둔 T 워크트리를 다시 쓴다. HEAD가 T인지 확인하고 끝나도 지우지 않는다 |
| `--keep`                    | 끝난 뒤 T 워크트리를 지우지 않는다                                                     |

T에 detached 워크트리를 만들고 거기서 그래프를 처음부터 빌드한다. 주석과 커밋 색인이 T 이후를 못 보게 하려는 것이다. 지금 그래프로 재면 정답 커밋의 메시지가 이미 색인에 들어 있다. 큰 레포는 이 빌드가 1분 가까이 걸리니 한 번 `--keep`으로 남기고 다음부터 `--worktree`로 넘기면 된다.

다른 레포를 잴 때는 원본 대신 `git clone --no-local`로 만든 복제본에서 돌린다. 스크립트가 대상 레포에 워크트리를 만들기 때문이다.

```bash
git clone --no-local ~/work/other-repo ~/work/other-repo-eval
pnpm tsx scripts/eval-hook-korean.ts --repo ~/work/other-repo-eval --before 2026-07-31 --sessions-match other-repo
```

케이스는 세 종류다.

- **커밋 재생**: T 이후 커밋 중 제목에 한글이 있고 파일 1~20개를 건드린 것. 제목에서 `feat(scope):` 같은 접두어와 끝의 `(#123)` 같은 PR 번호를 떼고 프롬프트로 쓴다. 정답은 그 커밋이 건드린 파일 중 T에 있던 것이다. 출력에는 그중 티켓 키가 든 케이스만 따로 모은 표와, T 이전 이력에 그 티켓이 있던 케이스 수도 나온다
- **실제 프롬프트**: Claude Code 세션 기록에서 T 이후의 한글 사용자 프롬프트를 꺼내 같은 턴의 Edit, Write, MultiEdit 대상 파일과 짝짓는다. 턴은 `promptId`로 묶는다. 서브에이전트 기록도 부모의 `promptId`를 물려받아서 서브에이전트가 고친 파일도 센다. Bash로 고친 파일은 안 보인다. 세션 기록은 실행할 때 읽기만 하고 커밋하지 않는다. 출력은 지표뿐이다
- **티켓 롤링**: 이력을 오래된 커밋부터 훑는다. 커밋마다 그보다 앞선 커밋만으로 티켓별 파일 횟수를 쌓는다. 이미 나온 티켓을 단 커밋이 오면 횟수가 가장 많은 파일로 그 커밋의 파일을 맞히는지 본다

티켓 롤링을 따로 두는 건 스쿼시 머지 레포 때문이다. 스쿼시 머지는 티켓 하나에 커밋 하나라서 시점 하나로 자르면 T 이후 커밋의 티켓이 T 이전 이력에 거의 없다. 모노레포에서는 0/223이었다. 그래서 커밋 재생만으로는 티켓 신호를 잴 수 없다.

| 지표             | 뜻                                                      |
| ---------------- | ------------------------------------------------------- |
| recall@3         | 케이스마다 `맞힌 정답 수 / min(3, 정답 수)`를 구해 평균 |
| 맞힌 비율        | 포인터 3개 안에 정답 파일이 하나라도 든 케이스 비율     |
| 안 넣은 비율     | 포인터를 하나도 안 넣은 케이스 비율                     |
| 넣었을 때 정밀도 | 포인터를 넣은 케이스만 모아 `맞힌 포인터 / 넣은 포인터` |

gestalt에서 T = `9f47f8af77`(`--before 2026-09-04`, 그 시점 그래프 1839노드)로 잰 결과다.

| 케이스                                                       | n   | 신호        | recall@3 | 맞힌 비율 | 안 넣은 비율 | 넣었을 때 정밀도 |
| ------------------------------------------------------------ | --- | ----------- | -------- | --------- | ------------ | ---------------- |
| 커밋 재생                                                    | 299 | 영문만      | 2.5%     | 3.3%      | 90.6%        | 26.8%            |
|                                                              |     | 영문+한국어 | 1.5%     | 2.0%      | 97.3%        | 70.8%            |
| 실제 프롬프트, gestalt 메인 체크아웃 세션 디렉토리 1개       | 18  | 영문만      | 0%       | 0%        | 94.4%        | 0%               |
|                                                              |     | 영문+한국어 | 0%       | 0%        | 100%         | 0%               |
| 실제 프롬프트, `--all-sessions` (gestalt 세션 디렉토리 29개) | 25  | 영문만      | 8.0%     | 8.0%      | 76.0%        | 22.2%            |
|                                                              |     | 영문+한국어 | 4.0%     | 4.0%      | 88.0%        | 33.3%            |

`--all-sessions`에서 영문+한국어 쪽은 정밀도가 더 높고(33.3% 대 22.2%) 맞힌 비율은 더 낮다(4.0% 대 8.0%). [관련성 게이트](#관련성-게이트)의 문턱이 영문으로 걸린 포인터까지 걸러서다.

gestalt의 티켓 롤링은 티켓 키가 든 커밋 8개 중 앞선 이력에 같은 티켓이 있던 게 3개뿐이다. 맞힌 비율 33.3%, 정밀도 11.1%로 나왔지만 표본이 너무 작아 의미가 없다.

모노레포(Nx, 커밋 약 12k, 파일 약 12.6k, 스쿼시 머지)에서 `--before 2026-07-31`로 잰 결과다. T 시점 그래프는 노드 26789개, 파일 6718개다.

| 케이스                             | n   | 신호        | recall@3 | 맞힌 비율 | 안 넣은 비율 | 넣었을 때 정밀도 |
| ---------------------------------- | --- | ----------- | -------- | --------- | ------------ | ---------------- |
| 커밋 재생                          | 236 | 영문만      | 0.4%     | 0.8%      | 86.0%        | 2.0%             |
|                                    |     | 영문+한국어 | 1.6%     | 3.0%      | 94.9%        | 52.8%            |
| 커밋 재생 중 티켓 키가 든 것       | 223 | 영문+한국어 | 1.7%     | 3.1%      | 95.1%        | 57.6%            |
| 실제 프롬프트 (세션 디렉토리 49개) | 26  | 영문만      | 0%       | 0%        | 76.9%        | 0%               |
|                                    |     | 영문+한국어 | 0%       | 0%        | 96.2%        | 0%               |

티켓 키가 든 케이스의 57.6%는 티켓 몫이 아니다. T 이전 이력에 그 티켓이 있던 케이스가 0/223이라 한국어 신호가 낸 정밀도다.

티켓 롤링은 전체 이력에서 쟀다. 티켓 키가 든 커밋 5480개 중 앞선 커밋에 같은 티켓이 있던 게 1155개다. 그 1155개에서 recall@3 45.4%, 맞힌 비율 60.3%, 넣었을 때 정밀도 44.1%가 나왔다. 같은 티켓의 후속 작업이면 10번 중 6번은 정답 파일을 하나 이상 넣는다. 다만 넣은 것 중 맞는 건 44%다.

같은 턴에 편집이 없는 한글 프롬프트도 따로 셌다. 대부분 "1번 진행하자", "응 걸어줘" 같은 후속 응답이라 아무것도 안 넣어야 맞다. 포인터가 붙은 비율은 gestalt 개발 디렉토리 185건 중 0.0%, gestalt 전체 283건 중 2.5%, 모노레포 912건 중 0.8%다.

지금 문턱은 정밀도를 앞세운다. 커밋 재생에서 넣었을 때 정밀도는 gestalt 70.8%, 모노레포 52.8%로 목표 50%를 넘겼다. 대가로 거의 안 넣는다. 커밋 재생에서 포인터를 넣은 케이스는 gestalt 2.7%, 모노레포 5.1%다. 실제 프롬프트에서 맞힌 건 gestalt `--all-sessions`의 25개 중 1개뿐이고 모노레포는 26개 중 하나도 없다. 실제 프롬프트는 표본이 작고 짧은 후속 응답이 대부분이라 조용히 있는 게 맞는 경우가 많다.

### 걸리는 시간

한국어 매칭을 넣은 뒤 다시 잰 스냅숏이다. 처음과 같이 런처 sh를 띄울 때부터 출력이 나올 때까지를 상황마다 20회 쟀다. 잴 때 머신의 load average가 30을 넘어서 최대값은 잡음이 크다.

| 상황                                              | 중앙값 | 최대  |
| ------------------------------------------------- | ------ | ----- |
| `SessionStart`                                    | 201ms  | 896ms |
| `UserPromptSubmit`, 영문                          | 145ms  | 224ms |
| `UserPromptSubmit`, 게이트에 걸려 안 넣음         | 123ms  | 166ms |
| `UserPromptSubmit`, 한국어로 걸림                 | 137ms  | 163ms |
| `UserPromptSubmit`, 한국어로 걸림 (다른 프롬프트) | 143ms  | 740ms |
| `UserPromptSubmit`, 한국어가 게이트에 걸림        | 151ms  | 595ms |
| `UserPromptSubmit`, 긴 한국어 브리프 (약 600자)   | 152ms  | 169ms |
| `PostToolUse`                                     | 136ms  | 152ms |
| `Stop`                                            | 129ms  | 230ms |
| 훅이 꺼진 레포                                    | 18ms   | 148ms |

랭킹만 프로세스 안에서 재면 짧은 한국어 프롬프트가 0.7ms, 긴 브리프가 6.8ms다. 한국어 조회가 더하는 시간은 프로세스 기동 잡음 안에 든다.

색인을 더한 만큼 빌드는 무거워졌다. 같은 레포 HEAD 트리에서 한국어 색인 전후를 번갈아 6회씩 돌린 중앙값이다.

| 항목                      | 색인 전 | 색인 후       |
| ------------------------- | ------- | ------------- |
| 처음 빌드                 | 1383ms  | 1735ms (+25%) |
| 파일 하나 고친 뒤 refresh | 75ms    | 85ms          |
| DB 크기                   | 13.4MB  | 18.5MB        |

| 테이블                          | 행 수              |
| ------------------------------- | ------------------ |
| `cg_doc_terms` (주석 bigram)    | 약 2.1만           |
| `cg_commit_terms` (커밋 bigram) | 약 5만, 커밋 882개 |
| `cg_commit_files`               | 약 2.9천           |
| `cg_ticket_files`               | 631                |

주석 색인은 노드 키로 노드 id 문자열 대신 `cg_nodes`의 rowid를 쓴다. 노드 id는 절대경로가 든 긴 문자열이라 문자열 키를 쓰던 초기 버전은 DB가 37MB까지 커졌다.

**큰 레포에서는.** 모노레포 복제본에서 한국어 색인을 넣기 전 엔진(`2a86b4f`)과 견줬다. 파일 12585개 중 8118개를 파싱하고 노드 34613개, co-change 쌍 73689개가 나오는 크기다.

| 항목                      | 색인 전    | 색인 후                       |
| ------------------------- | ---------- | ----------------------------- |
| 처음 빌드                 | 54.0~54.2s | 56.3~56.6s (+4%)              |
| DB 크기                   | 164.6MB    | 203.8MB (+39MB)               |
| 파일 하나 고친 뒤 refresh | 398~511ms  | 539ms (증분 빌드 자체는 35ms) |

`UserPromptSubmit`은 런처를 거쳐 20회씩 쟀다. node 프로세스를 띄우는 데만 61ms가 든다.

| 상황                                      | 중앙값    | 최대      |
| ----------------------------------------- | --------- | --------- |
| 한국어 프롬프트, 포인터 0개로 끝남        | 114~153ms | 213~348ms |
| 영문 프롬프트, 식별자로 포인터 3개를 넣음 | 246ms     | 454ms     |

300ms를 넘는 건 아래쪽 경로다. 컴포넌트 이름에 handler 같은 영문 일반 단어가 섞인 프롬프트로, 프로세스 안에서 쪼개 보면 중앙값 기준으로 이렇다.

| 구간                                                  | 시간                    |
| ----------------------------------------------------- | ----------------------- |
| 모듈 import                                           | 10ms                    |
| DB 열기                                               | 7ms                     |
| 랭킹                                                  | 120ms                   |
| └ 영문 후보 검색 (`searchNodesByTokens`, 후보 4350개) | 약 70ms (첫 실행 224ms) |
| └ 통계                                                | 13ms                    |
| └ 점수 계산                                           | 30ms                    |
| importer 수 조회                                      | 6ms                     |

색인 전 엔진도 같은 프롬프트의 랭킹이 중앙값 119ms다. 이번 변경으로 늘어난 시간이 아니다. 영문 일반 단어가 후보를 수천 개 끌어오는 기존 경로의 비용이다.

### 한계

- 한글만 있는 프롬프트는 서로 다른 어절 둘이 맞아야 하고 [관련성 게이트](#관련성-게이트)의 문턱도 넘어야 한다. 커밋은 한 메시지 안에서 둘이 같이 맞아야 한다. 그래서 짧은 후속 응답에는 아무것도 안 붙는다
- 문턱이 정밀도를 앞세워서 거의 안 넣는다. 모노레포 커밋 재생에서 포인터를 넣은 케이스는 5%뿐이다. 실제 프롬프트에서 맞힌 건 두 레포를 합쳐 51개 중 1개다
- 티켓 키 단독 신호는 정밀도가 44%다. 같은 티켓의 후속 작업에서 정답 파일을 잘 넣지만 넣은 것 절반 이상은 틀린다
- 주석은 TypeScript 파일만 색인한다
- 한국어 커밋 이력이 적은 레포는 한국어 매칭으로 얻는 게 적다
- Bash로만 고친 파일은 평가에서 정답으로 안 잡힌다. 실제 프롬프트 지표는 그만큼 낮게 나온다
- 그래프가 없는 레포에서는 아무것도 안 한다. 먼저 빌드해야 한다
- 설치 직후 첫 프롬프트 한 번은 런처 해석 중이라 주입이 빠질 수 있다

---

## git co-change 신호

### import이 원리상 못 보는 관계

import 그래프는 소스에 적힌 것만 안다. 매니페스트 JSON끼리의 약속, 코드와 그 코드를 설명하는 문서, 스키마와 그걸 읽는 설정 파일은 서로를 import하지 않으므로 파싱으로는 영영 안 잡힌다.

이 레포로 재보면 강한 페어(동시등장 3회 이상, confidence 0.3 이상) 가운데 양쪽 파일이 워킹트리에 다 남아 있는 것을 실제 그래프의 `IMPORTS_FROM` 엣지와 맞대봤다. **넷 중 셋에는 대응하는 import 엣지가 아예 없다.**

### 측정 스냅숏

이 절의 숫자는 전부 **`c927188` 한 커밋에서 잰 값이다.** 커밋이 쌓이면 함께 움직이므로 이 문서를 읽는 시점의 값과 다르다. 숫자가 밀렸다고 문서가 틀린 게 아니라 스냅숏이 오래된 것이다. 지금 값이 필요하면 직접 재면 된다.

```javascript
ges_code_graph({ action: 'build', repoRoot: '<경로>' }); // 응답의 coChange가 커밋 수와 페어 수다
```

개수를 전체 이력에 붙여 읽으면 임계가 무엇 위에서 걸린 건지 어긋난다. 페어 계산의 입력은 전체 이력이 아니라 아래 마지막 단계이고 `confidence`와 `lift`의 분모(`commitsUsed`)도 같은 값이다.

| 단계                                        | 커밋 수 (`c927188` 기준) |
| ------------------------------------------- | ------------------------ |
| `git rev-list --count HEAD` — 전체          | 938                      |
| `--no-merges` 적용                          | 906                      |
| 거기서 파일 2~20개인 커밋만 (`commitsUsed`) | 561                      |

같은 커밋에서 전체 페어는 4,597개, 그중 `minPairCount` 기본값(3회)만 통과한 것이 485개, confidence 0.3까지 통과한 강한 페어가 416개다. 강한 페어 중 양쪽이 워킹트리에 남은 것이 400개, 대응 import 엣지가 없는 것이 297개(74%)다.

`packages/code-graph/src/code-graph/storage.ts`의 인덱스 주석과 이웃 조회 주석도 이 스냅숏의 값을 인용한다. **코드 주석에 실측 숫자를 적을 때는 문서와 같은 꼴로 커밋 sha를 함께 적는다** — 앵커가 없으면 다음 라운드에 또 밀린다.

가장 좋은 예가 이 레포 자신이다. CLAUDE.md에 사람이 손으로 적어둔 "네 매니페스트의 버전 핀을 릴리즈마다 함께 갱신한다"는 규칙을 co-change가 이력에서 그대로 찾아낸다.

```javascript
ges_code_graph({
  action: 'co_change',
  repoRoot: '<경로>',
  target: '.claude-plugin/plugin.json',
});
```

```
130회  .claude-plugin/marketplace.json
 45회  plugin/.codex-plugin/plugin.json
 14회  .claude-plugin/.mcp.json
 13회  plugin/mcp.json
```

confidence는 0.81에서 1.0 사이다. 넷 다 JSON이라 import 그래프에는 노드조차 없다. 문서로 관리하던 규칙을 이력이 이미 갖고 있었던 셈이다.

### 스코어링 — 빈도가 아니라 confidence와 lift

동시등장 횟수만으로 세우면 `package.json`이나 락파일처럼 아무 커밋에나 끼는 파일이 늘 맨 위에 온다. 그래서 두 값을 쓴다.

- `confidence = 함께 바뀐 횟수 / 한쪽이 바뀐 횟수` — A가 바뀔 때 B도 바뀔 확률. A→B와 B→A가 다르므로 방향별로 계산하고 큰 쪽을 페어 점수로 쓴다
- `lift = confidence / (상대 파일이 전체 커밋에서 등장하는 비율)` — 우연 대비 몇 배인지. 어디에나 끼는 파일일수록 분모가 커져 점수가 눌린다

랭킹 키는 `confidence * lift`다. 보고되는 confidence는 소수 둘째 자리, lift는 첫째 자리에서 반올림한다. `co_change` 응답과 `rankedFiles`가 같은 값을 보고 같은 순서로 서도록 반올림한 값으로 랭킹까지 매긴다.

실제로 눌리는 걸 확인한 예다.

```
src/humanize/index.ts 의 이웃
  8회  conf 0.67  lift 30.4  src/humanize/check.ts
  6회  conf 0.50  lift 13.0  plugin/role-agents/humanize-monolith/AGENT.md
  4회  conf 0.24  lift  3.3  package.json          ← 흔한 파일이라 눌렸다
```

`package.json`은 네 번이나 함께 바뀌었지만 confidence 0.24로 기본 임계 0.3에 걸려 실제 조회 결과에는 나오지 않는다.

### 무엇을 세고 무엇을 버리나

| 규칙                                            | 상수                           | 이유                                                                                                                           |
| ----------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| 한 커밋이 파일 21개 이상을 건드리면 통째로 제외 | `MAX_FILES_PER_COMMIT = 20`    | 릴리즈나 일괄 포맷팅 커밋 하나가 그 안의 모든 파일을 서로 연결해버린다. 이 레포는 커밋당 변경 파일 중앙값이 2인데 최대가 135다 |
| 파일이 하나뿐인 커밋 제외                       | `MIN_FILES_PER_COMMIT = 2`     | 페어를 만들 수 없다                                                                                                            |
| 동시등장 3회 미만 제외                          | `MIN_PAIR_COUNT = 3`           | 우연으로 본다                                                                                                                  |
| confidence 0.3 미만 제외                        | `DEFAULT_MIN_CONFIDENCE = 0.3` | 한쪽이 바뀔 때 열에 셋도 안 따라오면 같이 읽을 이유가 약하다                                                                   |
| merge 커밋 제외                                 | `git log --no-merges`          | 머지 커밋의 파일 목록은 함께 고친 흔적이 아니다                                                                                |

임계 셋은 `minPairCount`와 `minConfidence`로 낮출 수 있다. `co_change`뿐 아니라 `blast_radius`와 `diff_radius`도 같은 파라미터를 받는다. 이력 신호를 쓰는 세 액션이 같은 튜닝 면을 공유한다. 반환 개수 상한은 `limit`이고 기본값은 `DEFAULT_NEIGHBOR_LIMIT`(30)과 `DEFAULT_PAIR_LIMIT`(50)이다. 두 임계는 질의가 걸고 `limit`은 랭킹을 다 세운 뒤 걸린다. 커밋 21개 경계는 상수라 코드를 고쳐야 바뀐다.

`minConfidence`는 반올림 전 값에 걸린다. 응답의 `confidence`는 소수 둘째 자리까지 보여주므로 0.30으로 보이는 페어의 원값이 0.296일 수 있고 그건 `minConfidence: 0.3`을 통과하지 못한다.

삭제되거나 이름이 바뀐 파일은 이력에만 남는다. 이런 경로는 **조회 시점에** 워킹트리 존재 여부로 거른다. 수집에서 빼면 그 파일이 살아 있던 시절의 solo 카운트가 함께 깎여 남은 파일들의 confidence가 부풀기 때문이다.

### 수집과 갱신

`build`가 파일 파싱을 끝낸 뒤 `git log --format=%H --name-only --no-merges`를 한 번 읽어 페어를 센다. 파일마다 git을 부르지는 않는다. [같은 스냅숏](#측정-스냅숏)에서 merge를 뺀 906커밋을 읽는 데 41ms가 걸렸고 그중 파일 2~20개인 561커밋에서 4,597페어가 나왔다. 줄어드는 단계는 앞 절의 표에 적어뒀다.

증분 빌드는 `cg_cochange_meta`에 적힌 이전 HEAD가 지금 HEAD의 조상이면 그 사이 구간만 읽어 카운터에 더한다. HEAD가 그대로면 `git log`를 아예 안 읽는다. post-commit 훅이 부르는 자리라 수백 ms를 넘기면 안 되기 때문이다. rebase나 amend, shallow clone으로 이전 기준점에 못 닿으면 경고를 남기고 전량 재수집으로 내린다.

점수는 저장하지 않고 조회할 때 계산한다. lift 분모가 사용 커밋 수라서 커밋 하나만 더 반영해도 저장된 점수가 전부 무효가 된다. 원시 카운트만 두면 증분 갱신이 덧셈으로 끝난다.

테이블은 `cg_cochange`(페어 카운트), `cg_cochange_solo`(파일별 등장 횟수), `cg_cochange_meta`(기준 HEAD와 커밋 수) 셋이다. 기존 `cg_nodes`와 `cg_edges`는 손대지 않았다. co-change는 파일 단위 무방향 페어고 `cg_edges`는 노드 단위 방향 엣지라 성격이 다르다.

`repoRoot`가 git 레포 최상위가 아니면 수집을 통째로 건너뛴다. 하위 디렉토리를 넘기면 `git log`가 부모 레포의 전체 이력을 끌어오기 때문이다.

### `impactedFiles`와 `rankedFiles`는 다르다

이력 신호는 `rankedFiles`에만 실린다. `impactedFiles`는 import 신호만 담은 채로 남는다.

`impactedFiles`를 받아 `.test.`나 `.spec.`, `__tests__`로 걸러 테스트 러너 인자로 그대로 넘기는 자리가 있다(`packages/engine/src/execute/orchestrators/evaluation.ts`). 이력에만 걸린 md나 json이 거기 섞이면 vitest 인자가 오염된다. 그래서 두 목록을 나눠 뒀다.

- `impactedFiles` — import 그래프 역방향 BFS 결과. 테스트 러너 인자로 그대로 써도 되는 목록
- `rankedFiles` — 두 신호를 합쳐 출처를 붙인 목록. 사람과 에이전트가 읽을 순서를 정하는 자리

혼동하면 조용히 깨진다. 사용자에게 보여줄 땐 `rankedFiles`를 쓴다. 명령줄에 넣을 땐 `impactedFiles`를 쓴다.

### `coChangeAvailable` — 0건과 미수집을 가른다

`rankedFiles`에 `history` 항목이 하나도 없을 때, 그게 "함께 바뀐 파일이 없다"인지 "이력 신호가 아예 안 실렸다"인지 구분해야 한다. 구분이 없으면 조용한 0건이 된다. 경로 표기가 어긋나 조인이 전부 빗나가도 결과는 똑같이 비어 보인다.

- `coChangeAvailable: false` — 수집 자체가 안 됐다. git 레포가 아니거나, `repoRoot`가 레포 최상위가 아니거나, 아직 빌드를 안 돌렸다
- `coChangeAvailable: true`인데 `history`가 0건 — 이력은 있는데 이 파일만 안 걸렸다. `coChangeReason`이 사유를 말한다. `co_change` 응답의 `pairsInDb`를 함께 보면 경로 불일치인지 가릴 수 있다

`summary` 문구도 갈라 쓴다. 수집이 안 됐으면 `Git history signal unavailable (import graph only).`가 붙는다. 실렸으면 `Git history adds N file(s) imports cannot see, M confirmed by both signals.`가 붙는다.

### 잘린 이력은 잘렸다고 말한다

이웃이 `limit`보다 많으면 `coChangeTruncated`가 켜지고 `summary`에 이 문장이 따라붙는다.

```
History neighbors are a lower bound: showing the top N of M match(es). Raise limit to see more.
```

`depthExhausted`가 import 신호를 두고 하는 말과 같은 자리다. 이 표식이 없으면 이웃 40개 중 30개만 받아놓고 그게 전부라고 읽게 된다.

**`M`은 하한이 아니라 정확한 수고 보인 `N`개는 그 `M`의 상위 `N`개다.** 자르는 자리가 랭킹을 다 세운 뒤 한 곳뿐이라 그렇다. 개수로 먼저 줄이고 점수로 다시 세우면 이 말이 성립하지 않는다 — 랭킹 키가 confidence × lift인데 `pair_count` 순으로 먼저 자르면 카운트는 낮고 점수는 높은 페어가 통째로 빠진다.

대신 두 임계(`minPairCount`, `minConfidence`)를 질의로 내려 조회가 읽는 행을 줄인다. 임계는 개수와 달리 손실이 없다 — 어차피 결과에서 뺄 행을 애초에 안 뜨는 것뿐이다. 조회 비용은 임계를 통과한 행 수에 비례하므로 임계를 0으로 내리면 그만큼 더 읽는다. [스냅숏 기준](#측정-스냅숏)으로 기본 임계에서는 seed당 최대 22행, 전역 페어 416행이고 임계를 둘 다 0으로 내리면 seed당 최대 133행, 전역 4,597행이다.

### 천장 — 임계가 0이어도 읽는 행은 유한하다

두 임계는 외부 입력이고 둘 다 0을 받는다. 둘 다 0이면 조회가 페어 테이블 전체를 뜬다. `limit`은 랭킹을 다 세운 뒤에 걸리므로 읽는 행도, 워킹트리 존재 확인(`stat`)이 도는 횟수도 못 막는다. 그래서 질의에 절대 천장을 하나 뒀다.

**`MAX_MATCHED_ROWS`는 10,000행이고 `exists` 확인과 점수 계산보다 앞, SQL 안에 있다.** 뒤에 두면 stat은 이미 다 돈 뒤라 막을 것이 없다.

정상 질의는 이 선에 못 닿는다. 이 레포는 임계를 둘 다 0으로 내려 전량을 떠도 4,597행이다([스냅숏 기준](#측정-스냅숏)). 출력 상한인 `limit`의 최대값(500)과 비교하면 20배다. 천장이 사용자가 보는 목록을 결정하는 자리가 되면 안 된다는 뜻이다.

닿았으면 `matchedCapped`(blast-radius와 diff-radius에서는 `coChangeMatchedCapped`)가 켜지고 `summary`에 다른 문장이 붙는다.

```
History neighbors hit the 10000-row query ceiling: showing N of at least M match(es), and the list is not a ranked prefix. Raise minPairCount or minConfidence to get an exact ranking.
```

`truncated`와 갈라 쓰는 이유가 셋이다.

- **사유가 다르다.** `truncated`는 랭킹을 다 세운 뒤 `limit`이 자른 것이고 `matchedCapped`는 점수를 매기기도 전에 행 수로 걸린 것이다
- **접두사 보장이 다르다.** `truncated`만 켜졌으면 보인 목록은 여전히 전체 순위의 상위 접두사다. `matchedCapped`가 켜지면 아니다 — 천장은 점수가 아니라 행을 읽은 순서로 걸린다
- **손잡이가 다르다.** `truncated`는 `limit`을 올려서 푼다. `matchedCapped`는 `limit`으로는 안 풀린다. 임계를 올려야 한다

`matchedCapped`가 켜지면 `totalMatched`도 정확한 수가 아니라 하한이 된다. 둘이 함께 켜질 수도 있는데 그때 `summary`는 천장 쪽을 말한다 — `limit`을 올리라고 안내하면 사용자가 시킨 대로 해도 같은 자리에 다시 선다.

### 한계

이력이 신호의 전부다. 이력이 없으면 아무것도 못 낸다. 갓 만든 레포, 커밋이 수십 개인 레포, squash로 히스토리를 접어버린 레포에서는 임계(3회, confidence 0.3)를 넘는 페어가 거의 안 나온다. 그런 곳에서는 import 그래프가 사실상 유일한 신호다. `coChangeAvailable`이 true인데도 이웃이 비어 있는 게 정상이다.

커밋을 잘게 쪼개 쓰는 레포일수록 신호가 좋다. 반대로 기능 하나를 커밋 하나에 몰아넣는 레포는 대형 커밋 필터에 많이 걸려 쓸 수 있는 커밋이 줄어든다. 도입 직후에 약한 건 고장이 아니라 이력이 아직 안 쌓인 것이다.

---

## Execute 파이프라인 자동 컨텍스트 주입

`ges_execute` 호출 시 `codeGraphRepoRoot`를 지정하면 각 태스크 실행마다 관련 파일이 자동으로 추출된다.

```javascript
ges_execute({
  action: 'start',
  spec: {
    /* ... */
  },
  codeGraphRepoRoot: '/path/to/repo',
});
```

동작 순서:

1. 태스크 `title` + `description`에서 키워드 추출 (최대 5개)
2. `searchByKeywords()`로 관련 파일 검색
3. `execute_task` 응답의 `suggestedFiles` 필드로 반환 (최대 10개)

`code-graph.db`가 없거나 검색에 실패하면 `suggestedFiles`는 반환되지 않는다 (graceful fallback).

---

## Skills

| 슬래시 커맨드   | 파일                           | 설명                                    |
| --------------- | ------------------------------ | --------------------------------------- |
| `/build-graph`  | `skills/build-graph/SKILL.md`  | 코드 그래프 빌드 및 증분 갱신           |
| `/blast-radius` | `skills/blast-radius/SKILL.md` | 영향 범위 분석 (커밋 기준), 23개 트리거 |
| `/diff-radius`  | `skills/diff-radius/SKILL.md`  | 영향 범위 분석 (미커밋 기준)            |

---

## 지원 언어 플러그인 (8개)

| 언어                    | 확장자                       | 지원 수준                                                                                            |
| ----------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| TypeScript / JavaScript | `.ts`, `.tsx`, `.js`, `.jsx` | 1급 지원 — TypeScript Compiler API 기반 AST 정적 분석. 함수·클래스·타입·import 엣지 완전 추출.       |
| Python                  | `.py`                        | 정규식 기반 best-effort — 함수·클래스·import 기본 추출. 동적 require·타입 전용 import·매크로 미지원. |
| Go                      | `.go`                        | 정규식 기반 best-effort — 함수·클래스·import 기본 추출. 동적 require·타입 전용 import·매크로 미지원. |
| Java                    | `.java`                      | 정규식 기반 best-effort — 함수·클래스·import 기본 추출. 동적 require·타입 전용 import·매크로 미지원. |
| Kotlin                  | `.kt`                        | 정규식 기반 best-effort — 함수·클래스·import 기본 추출. 동적 require·타입 전용 import·매크로 미지원. |
| Rust                    | `.rs`                        | 정규식 기반 best-effort — 함수·클래스·import 기본 추출. 동적 require·타입 전용 import·매크로 미지원. |
| Swift                   | `.swift`                     | 정규식 기반 best-effort — 함수·클래스·import 기본 추출. 동적 require·타입 전용 import·매크로 미지원. |
| Objective-C             | `.m`, `.h`                   | 정규식 기반 best-effort — 함수·클래스·import 기본 추출. 동적 require·타입 전용 import·매크로 미지원. |

> **지원 수준 안내**: TypeScript/JavaScript는 컴파일러 API 기반으로 정확한 분석을 제공합니다. 나머지 언어는 정규식 기반 휴리스틱으로, 기본적인 함수·클래스·import 추출은 가능하나 복잡한 패턴(동적 import, 매크로, 메타프로그래밍)은 누락될 수 있습니다.

각 플러그인 인터페이스: `{ language, extensions[], parse(filePath) → { nodes, edges } }`
