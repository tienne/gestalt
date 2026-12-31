## `ges_architecture` MCP 툴 상세

### Actions

| Action            | Description                                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start`           | 이전 실행 요약과 맥락 파일 후보, 스키마 경로, 읽기 전용 판정 단어를 돌려준다                                                                                   |
| `filter_tools`    | 도구 이름을 보고 읽기 전용인지 판정해 `allowed`, `denied`, `ambiguous`로 나눈다                                                                                |
| `match_endpoints` | FE 호출과 BE 라우트를 method와 정규화한 경로로 맞춘다. MCP 도구 호출과 팩별 이름 참조(`nameRefs`)도 맞춘다                                                     |
| `validate`        | IR을 검증만 한다. 저장하지 않는다                                                                                                                              |
| `render`          | 검증하고 이전 실행과 병합한 뒤 IR과 HTML 두 개를 저장한다. `service` 노드가 있으면 HTML이 드릴다운이 된다. 질문별 그림이 있으면 그림마다 파일을 하나씩 더 쓴다 |
| `status`          | 두 뷰의 이전 실행 요약과 그 뒤로 코드가 바뀌었는지(`freshness`)를 돌려준다                                                                                     |
| `merge`           | 따로 돌린 분석 IR 여럿을 하나로 합친다. 저장도 렌더도 안 한다                                                                                                  |
| `scan_docs`       | 문서 레포의 md를 읽어 근거 표시와 구멍, 질문 안내 표, 화면 색인을 뽑고 지식 문서 지도 초안을 쓴다                                                              |
| `link_docs`       | `scan_docs` 결과를 기술 IR에 엮어 지식과 아키텍처 초안을 쓰고 빈 곳, 낡은 곳, 어긋난 곳 신호를 낸다                                                            |
| `stale_docs`      | 바뀐 파일 목록이나 git diff로 손봐야 할 문서를 고른다                                                                                                          |
| `serve`           | 본인용 그림을 127.0.0.1 라이브 서버로 띄우고 주소를 돌려준다. 뷰어 질문이 이 세션으로 온다 ([라이브 Ask](./flows.md#라이브-ask))                                         |
| `candidates`      | 최근 커밋이 실제로 구조를 바꾼 추출기를 구조 변경 수 순으로 근거 커밋과 함께 추천한다. 릴리스 커밋은 재지 않고 뺀다 ([그림 후보](./flows.md#그림-후보))                 |

### Common Parameters

| Parameter  | Type     | Required | Default            | Description                                             |
| ---------- | -------- | :------: | ------------------ | ------------------------------------------------------- |
| `action`   | `string` |    Y     | —                  | 수행할 액션 (위 테이블 참고)                            |
| `repoRoot` | `string` |    N     | 현재 작업 디렉토리 | 그림의 기준 레포. 저장 위치와 상대 `root`의 기준이 된다 |

### `start`

| Parameter | Type                              | Required | Description |
| --------- | --------------------------------- | :------: | ----------- |
| `view`    | `"screen-chain" \| "deploy-path"` |    Y     | 그릴 뷰     |

응답 키는 이렇다.

| 키                    | 내용                                                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `view`                | 요청한 뷰                                                                                                                                 |
| `previous`            | 이전 실행 요약 `{ generatedAt, nodeCount, edgeCount, unresolvedOpen }`. 처음이면 `null`                                                   |
| `previousSourcesUsed` | 지난 실행의 `sourcesUsed`. 처음이면 `[]`                                                                                                  |
| `contextCandidates`   | 읽어볼 맥락 파일 후보 `{ via, identifier, exists, visibility }[]`. `identifier`는 절대 경로다. [글로벌 맥락 후보](./storage.md#글로벌-맥락-후보) 참고 |
| `schemaPath`          | IR JSON Schema 파일의 절대 경로                                                                                                           |
| `readOnlyRule`        | `{ allow, deny }`. 읽기 전용 판정 단어 목록                                                                                               |
| `readOnlyCliRule`     | `{ verbs }`. 클라우드 CLI 하위 명령이 시작해야 하는 동사(`list`, `get`, `describe`)                                                       |
| `nextAction`          | `"filter_tools"`                                                                                                                          |
| `instructions`        | 세션이 다음에 할 일 네 줄                                                                                                                 |

### `filter_tools`

| Parameter   | Type       | Required | Description           |
| ----------- | ---------- | :------: | --------------------- |
| `toolNames` | `string[]` |    Y     | 세션에 붙은 도구 이름 |

응답은 `{ allowed, denied, ambiguous }`다. 각각 `string[]`이고 입력 순서를 유지한다. 판정 규칙은 [읽기 전용 도구 걸러내기](./storage.md#읽기-전용-도구-걸러내기)에 있다.

### `match_endpoints`

| Parameter          | Type                                                       | Required | Description                                                                                                                 |
| ------------------ | ---------------------------------------------------------- | :------: | --------------------------------------------------------------------------------------------------------------------------- |
| `feCalls`          | `{ id, method, path, baseUrl? }[]`                         |   Y\*    | FE 쪽 API 호출                                                                                                              |
| `beRoutes`         | `{ id, method, path, repo, mountPrefix? }[]`               |   Y\*    | BE 쪽 라우트 선언. `mountPrefix`는 서버가 라우트 앞에 붙이는 context-path나 global prefix다. 경로에 이미 들어 있으면 비운다 |
| `prefixCandidates` | `string[]`                                                 |    N     | FE 경로 앞에 붙는 게이트웨이 prefix 후보                                                                                    |
| `skillToolCalls`   | `{ id, server?, tool, action? }[]`                         |   Y\*    | 스킬과 에이전트 문서에서 찾은 MCP 도구 호출                                                                                 |
| `serverTools`      | `{ id, server, tool, actions? }[]`                         |   Y\*    | MCP 서버 코드에서 찾은 도구 등록                                                                                            |
| `nameRefs`         | `{ matcher, refs: { id, name }[], decls: { id, name }[] }` |   Y\*    | 팩 matcher로 맞출 이름 참조와 선언                                                                                          |

\* `feCalls`와 `beRoutes` 짝, `skillToolCalls`와 `serverTools` 짝, `nameRefs` 중 하나는 있어야 한다. 셋 다 없으면 `MISSING_INPUT`이다. 여럿을 함께 넘겨도 된다.

경로 변수 표기(`{id}`, `:id`, `${expr}`, `<int:id>`, `[id]` 등)는 이름과 무관하게 전부 `{}`로 맞춘 뒤 비교한다. 절대 URL의 스킴과 호스트, 쿼리 문자열, 끝 슬래시도 걷어낸다. method가 `*`, `ANY`, `ALL`인 라우트는 어떤 method로 불러도 받는다.

비교는 세 단계로 한다. 앞 단계에서 맞거나 모호하다고 판정이 나면 그 호출은 거기서 끝나고 뒤 단계로 가지 않는다.

1. **1단계**는 예전부터 있던 비교다. FE 경로를 그대로 한 번 비교하고 `baseUrl`의 경로 부분과 `prefixCandidates`를 각각 떼어낸 경로로도 따로 비교한다. 떼지 않은 경로로 맞은 쪽이 먼저다. 하나라도 맞으면 판정은 여기서 끝난다. 경로가 비었는데 `baseUrl`이 있으면 실제 요청은 `baseUrl` 그대로라서 루트(`/`) 라우트와는 비교하지 않는다.
2. **2단계**는 1단계에서 아무것도 못 맞춘 호출만 본다. 상대 경로 앞에 `baseUrl`을 붙인 경로(`base_url_join`)와 `mountPrefix`를 붙인 라우트(`mount_prefix`)를 비교한다. 두 방법이 서로 다른 라우트를 가리키면 `ambiguous_prefix`다.
3. **3단계**는 2단계까지 남은 호출 중 `baseUrl`이 없는 것만 본다. 같은 배치에서 같은 레포에 두 번 이상 쓰인 prefix(`learnedPrefixes`)를 `mountPrefix`가 없는 그 레포 라우트에 붙이거나 떼어 비교한다. 덜 쓰인 prefix로만 맞으면 잇지 않는다. 같은 배치에서 `baseUrl`이나 `mountPrefix`로 맞은 매치가 prefix를 세는 재료다. 쓰인 횟수 기준은 `LEARNED_MIN_SUPPORT`(2)다.

세 단계를 지나고도 `no_route`면 경로 뒤쪽이 닮은 라우트를 점수로 골라 `suggested`로 단다. 최대 3개이고 `matches`에는 들어가지 않는다.

새 칸(`mountPrefix`, `matchedBy`, `learnedPrefixes`, `suggested`, `suggestedNote`)은 전부 선택 칸이다. 예전 입력은 1단계에서 같은 결과가 나오고 응답에 칸만 더 붙는다.

응답은 `{ matches, unmatched, learnedPrefixes }`다.

| 키                | 꼴                                                                                                                                                                                                       |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `matches`         | `{ feCallId, beRouteId, viaPrefix, matchedBy? }[]`. prefix 없이 맞았으면 `viaPrefix`는 `null`. `matchedBy`는 2단계 이후에 이은 매치에만 붙고 `base_url_join`, `mount_prefix`, `learned_prefix` 중 하나다 |
| `unmatched`       | `{ feCallId, reason, candidates, suggested? }[]`. `reason`은 `no_route`, `ambiguous_prefix`, `multiple_routes` 중 하나. `suggested`는 `no_route`에만 붙는다                                              |
| `learnedPrefixes` | `{ repo, prefix, support }[]`. `support`는 그 prefix로 맞은 서로 다른 라우트 수이고 2 이상인 prefix만 담긴다                                                                                             |
| `suggestedNote`   | `suggested`가 붙은 호출이 하나라도 있을 때만 온다. 후보를 그대로 잇지 말고 양쪽 줄을 읽어 확인하라는 안내다                                                                                              |

`suggested`는 `{ beRouteId, score, fePrefix, routePrefix }[]`다. `fePrefix`는 FE 경로 앞에 남은 조각, `routePrefix`는 라우트 경로 앞에 남은 조각이고 없으면 `null`이다. 경로 끝에서부터 조각을 맞춰 점수를 매기고 점수가 높은 순으로 최대 3개를 준다.

`unmatched`는 눈으로 맞춰 실선을 긋지 않는다. `candidates`를 담아 미해결 질문으로 남긴다. `suggested`도 같다. 점수로 고른 후보라 실선 근거가 아니다. 세션이 FE 호출 줄과 BE 라우트 줄을 직접 읽어 같은 API일 때만 엣지를 긋고 후보 여럿을 추정 엣지로 만들지 않는다. 확인하지 못하면 미해결 질문으로 남긴다.

MCP 짝을 넘기면 응답에 `tools: { matches, unmatched }`가 붙는다 (`packages/viewer/src/architecture/mcp-tool-match.ts`).

| 키                | 꼴                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `tools.matches`   | `{ callId, toolId, action }[]`. 호출에 action이 없었으면 `action`은 `null`                           |
| `tools.unmatched` | `{ callId, reason, candidates }[]`. `reason`은 `no_tool`, `multiple_tools`, `unknown_action` 중 하나 |

도구 이름은 정확히 같아야 맞는다. 이름이 비슷하다고 잇지 않는 건 HTTP 경로 매칭과 같은 이유다. 클라이언트가 붙이는 `mcp__<서버>__<도구>` 접두는 걷어내고 서버 힌트로 쓴다. 플러그인으로 깔린 서버는 `plugin_<플러그인>_<서버>`로 불리는데 이 힌트는 `<서버>`와 맞는다. 도구에 `actions`가 있으면 호출의 `action`이 그 안에 있어야 하고 없으면 `unknown_action`이다. 여기서도 `unmatched`는 실선을 긋지 않고 질문으로 돌린다.

`nameRefs`를 넘기면 응답에 `refs: { matcher, matches, unmatched }`가 붙는다 (`packages/viewer/src/architecture/name-ref-match.ts`의 `matchNameRefs`). HTTP 경로나 MCP 도구가 아닌 이름 참조를 선언에 잇는 자리다. `matcher`는 팩의 `matchers` 필드에 든 이름 중 하나를 고른다.

| 키               | 꼴                                                                                |
| ---------------- | --------------------------------------------------------------------------------- |
| `refs.matches`   | `{ refId, declId }[]`                                                             |
| `refs.unmatched` | `{ refId, reason, candidates }[]`. `reason`은 `no_decl`, `multiple_decls` 중 하나 |

matcher마다 참조와 선언을 같은 비교 키로 바꾼 뒤 키가 같은 것끼리 잇는다.

| matcher       | 팩        | 비교 키                                                                                                                                                                                                                                       |
| ------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name-ref`    | `generic` | 앞뒤 공백만 걷고 대소문자를 안 가리고 그대로 비교한다                                                                                                                                                                                         |
| `iac-ref`     | `infra`   | `${...}` 껍데기를 벗긴다. terraform 참조는 앞 두 마디(`type.name`)로 본다. `data.`로 시작하면 앞 세 마디, `module.`이면 앞 두 마디다. 마디 끝 `[...]` 인덱스는 뗀다. 점 없이 `Kind/name` 꼴이면 쿠버네티스 참조로 보고 kind만 소문자로 맞춘다 |
| `dataset-io`  | `data`    | dbt `ref('x')`는 `x`, `source('s','t')`는 `s.t`로 바꾼다. SQL 따옴표와 백틱과 대괄호를 걷고 소문자로 맞춘다                                                                                                                                   |
| `state-value` | `process` | 따옴표를 걷고 카멜 경계를 밑줄로 나눈 뒤 소문자로 맞추고 영숫자만 남긴다. `CHANGES_REQUESTED`, `changesRequested`, `'changes-requested'`가 같다                                                                                               |

`iac-ref`에서 `aws_lb.main.arn`은 `aws_lb.main`이 되고 `${module.vpc.private_subnets}`는 `module.vpc`가 된다.

`dataset-io`는 정확히 맞는 게 없고 한쪽만 스키마를 적었으면 테이블 이름(마지막 마디)으로 찾는다. 양쪽 다 스키마를 적었는데 다르면 잇지 않는다. 같은 테이블 이름이 스키마 여럿에 있으면 고르지 않고 `multiple_decls`로 후보를 돌려준다.

`state-value`는 코드의 상태 enum이나 리터럴을 흐름 단계 `state`에 잇는 데 쓴다.

여기서도 `unmatched`는 눈으로 맞춰 실선을 긋지 않는다. `candidates`를 담아 미해결 질문으로 남긴다.

### `validate`

| Parameter    | Type      | Required | Default | Description                                      |
| ------------ | --------- | :------: | ------- | ------------------------------------------------ |
| `ir`         | `object`  |   Y\*    | —       | ArchitectureIR JSON                              |
| `irPath`     | `string`  |   Y\*    | —       | `ir` 대신 IR 파일 경로. `repoRoot` 기준으로 푼다 |
| `view`       | `string`  |    N     | —       | 주면 `ir.view`와 같아야 한다                     |
| `checkFiles` | `boolean` |    N     | `true`  | `code` 근거의 파일과 줄을 확인할지               |

`ir`과 `irPath` 중 하나는 있어야 한다. 둘 다 주면 `ir`을 쓴다. 합친 IR처럼 큰 IR은 응답과 요청에 통째로 싣지 말고 파일로 주고받는다.

성공 응답이다.

| 키               | 내용                                                                              |
| ---------------- | --------------------------------------------------------------------------------- |
| `ok`             | `true`                                                                            |
| `errors`         | `[]`                                                                              |
| `autoUnresolved` | 근거가 없어 자동으로 만든 질문                                                    |
| `drawable`       | `{ nodeIds, edgeIds }`. 그리기 대상 id, 정렬됨                                    |
| `warnings`       | [경고](./validation.md#검증-규칙) 목록. 있을 때만 온다                                           |
| `stats`          | [render stats](./storage.md#render-stats)와 같은 수치. `iconStats`는 render에서만 붙는다      |
| `signals`        | 다시 볼 자리를 알리는 신호 목록. 문턱을 넘은 것만 실리고 없으면 키 자체가 안 온다 |

`signals` 항목은 `{ code, value, threshold, hint }`다. 세션이 validate를 한 번 더 돌지 정하는 데 쓴다. 지금 신호는 하나다.

| 신호 코드                   | 언제                                                                                                                                                                                                                          |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SCREEN_ENDPOINT_RATIO_LOW` | screen-chain에서 `stats.screenToEndpointRatio`가 0.6(`SCREEN_ENDPOINT_RATIO_THRESHOLD`)보다 작다. 엔드포인트를 부르는 화면이 적다는 뜻이라 엔드포인트가 안 붙은 화면부터 호출 사슬을 다시 따라간다. 비율이 `null`이면 안 온다 |

실패하면 [검증 규칙](./validation.md#검증-규칙)의 `{ ok: false, errors }`다.

### `render`

| Parameter    | Type                    | Required | Default     | Description                                    |
| ------------ | ----------------------- | :------: | ----------- | ---------------------------------------------- |
| `ir`         | `object`                |   Y\*    | —           | ArchitectureIR JSON                            |
| `irPath`     | `string`                |   Y\*    | —           | `ir` 대신 IR 파일 경로. validate와 같다        |
| `view`       | `string`                |    N     | —           | 주면 `ir.view`와 같아야 한다                   |
| `audience`   | `"private" \| "shared"` |    N     | `"private"` | `openPath`가 가리킬 HTML. 파일은 늘 둘 다 쓴다 |
| `checkFiles` | `boolean`               |    N     | `true`      | `code` 근거의 파일과 줄을 확인할지             |

render는 이 순서로 돈다.

1. 받은 IR을 검증한다.
2. 이전 실행 IR이 있으면 병합해 id를 물려준다 ([재실행과 노드 id](./storage.md#재실행과-노드-id)).
3. 병합 결과를 다시 검증한다. 병합이 id를 바꾸므로 그리기 대상도 다시 뽑는다.
4. 그린 `service` 노드가 있거나 [드릴다운](./drilldown.md#드릴다운)의 다른 조건에 맞으면 레벨을 계산한다. 아니면 평면 그림 한 장이다.
5. 좌표를 계산해 private HTML과 shared HTML을 쓴다.
6. 자동 질문을 `unresolved`에 합쳐 IR을 저장한다. 사람이 거기 답을 달면 다음 실행이 물려받는다. 저장할 때 레포마다 지금 HEAD 커밋을 `repos[].head`에 적는다. 입력 IR에 적힌 head는 버리고 다시 읽는다. git 레포가 아니거나 커밋이 없으면 칸을 비운다. head는 저장 IR에만 남고 HTML에는 안 들어가서 같은 IR이면 커밋이 달라도 HTML 바이트가 같다.
7. 질문별 그림이 있으면 그림마다 [따로 저장되는 파일](./flows.md#따로-저장되는-파일)을 쓴다.
8. 이전 실행 IR이 있었으면 병합 전 IR과 병합 결과를 비교해 [구조 변경 그림](./storage.md#구조-변경-그림)을 쓴다.

성공 응답이다.

| 키               | 내용                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ok`             | `true`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `irPath`         | 저장한 IR 경로                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `htmlPath`       | 본인용 HTML 경로                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `sharedHtmlPath` | 공유용 HTML 경로                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `openPath`       | `audience`에 따라 둘 중 하나                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `viewPaths`      | 질문별 그림 파일 경로 목록. 쓴 파일이 있을 때만 온다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `levels`         | `{ id, title, nodes, edges }[]`. 드릴다운으로 그렸을 때만 온다. `nodes`와 `edges`는 그 레벨에 그린 수다. 엣지는 묶음 엣지 하나를 하나로 센다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `stats`          | [render stats](./storage.md#render-stats)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `sourcesUsed`    | 병합 결과의 `sourcesUsed`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `delta`          | 지난 그림과 비교한 결과. `status`가 `no_previous`, `unchanged`, `created`, `failed` 중 하나다. 자세한 꼴은 [구조 변경 그림](./storage.md#구조-변경-그림)에 있다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `visibility`     | `{ verdict, source, fallbackReason? }`. 커밋 정책을 정한 레포 공개 여부다. `verdict`는 `public`이나 `private`, `source`는 `gh`나 `fallback`이다. 판정에 실패하면 안 온다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `ignoreFilePath` | 관리 구역을 쓴 `.gitignore` 경로. 퍼블릭일 때만 온다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `liveUrl`        | 이 그림의 [라이브 Ask](./flows.md#라이브-ask) 주소. `serve`로 띄운 서버가 떠 있을 때만 온다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `warnings`       | validate와 같은 [경고](./validation.md#검증-규칙) 목록. 있을 때만 온다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `merge`          | 지난 실행 IR이 있을 때만 온다. `descriptionCarried`는 지난 설명을 이어받은 노드 수다. 지난 요약을 이어받은 노드가 있으면 `summaryCarried`(노드 수), IR 최상위 칸을 이어받았으면 `topLevelCarried`(`summary`와 `note` 중 이어받은 칸 이름 목록)가 붙는다. 2차 짝으로 label이 바뀐 채 이어진 노드가 있으면 `relabeled`(`{ id, previousLabel, label, matchedBy, evidenceOverlap? }[]`, `matchedBy`는 `id`나 `evidence`. `evidenceOverlap`은 `id`로 이었을 때 양쪽 `code` 근거 파일이 하나라도 겹치는지이고 어느 쪽이든 `code` 근거가 없으면 빠진다), 지난 IR에서 이어받은 흐름이 있으면 `flowsCarried`(흐름 id 목록), 이어 싣지 못하고 사라진 흐름이 있으면 `flowsDropped`(흐름 id 목록), 근거가 낡아 이어 싣지 못한 질문별 그림이 있으면 `projectionsDropped`(투영 id 목록)가 붙는다. 규칙은 [재실행과 노드 id](./storage.md#재실행과-노드-id)에 있다 |

### `status`

추가 파라미터가 없다. 응답은 `{ views: { "screen-chain": 요약 | null, "deploy-path": 요약 | null } }`다. 요약은 `{ generatedAt, nodeCount, edgeCount, unresolvedOpen, sourcesUsed, freshness }`다.

`freshness`는 저장 IR의 `repos[].head`와 지금 레포를 비교한 결과다 (`packages/viewer/src/architecture/git-facts.ts`의 `viewFreshness`). 서버는 git만 부르고 LLM은 안 부른다.

| 키                   | 내용                                                                                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`             | 레포 하나라도 `stale`이면 `stale`, 전부 `fresh`면 `fresh`, 나머지는 `unknown`                                                                                                                |
| `repos`              | 레포마다 하나. 비교했으면 `{ repo, status, head, current, changedFiles, uncommitted }`이고 `status`는 `fresh`나 `stale`이다. 비교 못 했으면 `{ repo, status: "unknown", reason, message }`다 |
| `staleEvidenceFiles` | `code` 근거로 쓰인 파일 중 head 뒤로 바뀐 것. `<repoId>:<경로>` 꼴이고 노드, 엣지, 흐름, 투영 근거를 다 본다                                                                                 |

`changedFiles`는 head부터 지금 HEAD까지 커밋으로 바뀐 파일 수, `uncommitted`는 아직 커밋 안 된 추적 파일 수다. 추적 안 하는 새 파일은 세지 않는다. 옮긴 파일은 옛 경로와 새 경로를 둘 다 센다. 근거는 옛 경로를 가리키고 있어서다. 근거 파일이 하나도 안 바뀌어도 레포에 바뀐 파일이 있으면 그 레포는 `stale`이다. 근거에 안 잡힌 새 연결이 생겼을 수 있어서다.

`reason`은 셋이다. `no_head`는 head 칸이 없는 예전 IR이다. 다시 render하면 기록된다. `not_git`은 git 레포가 아니거나 커밋이 없을 때다. `head_not_found`는 rebase나 얕은 clone으로 기록된 커밋을 지금 레포에서 못 찾을 때다.

### `merge`

| Parameter          | Type                     | Required | Default            | Description                                                                                                                                         |
| ------------------ | ------------------------ | :------: | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `irs`              | `object[]`               |   Y\*    | —                  | 합칠 ArchitectureIR JSON 목록                                                                                                                       |
| `irPaths`          | `string[]`               |   Y\*    | —                  | 합칠 IR 파일 경로 목록. `repoRoot` 기준으로 푼다. `irs`와 함께 주면 `irs` 뒤에 이어 붙인다                                                          |
| `groupNames`       | `string[]`               |    N     | 입력의 서비스 이름 | 입력마다 붙일 제품 이름. 넘긴 순서에 맞춘다. 결과 `groups[].name`이 되고 [제품 띠](./storage.md#제품-띠) 이름과 제품 브릭에 찍힌다                              |
| `prefixCandidates` | `string[]`               |    N     | —                  | 레포를 넘는 엔드포인트 매칭에서 FE 경로 앞에 붙는 게이트웨이 prefix 후보                                                                            |
| `mountPrefixes`    | `Record<string, string>` |    N     | —                  | 레포 이름(`repos`의 `name`) → 그 레포 라우트 앞에 서버가 붙이는 context-path나 global prefix. 레포를 넘는 매칭에서 그 레포의 라우트에 붙여 비교한다 |
| `outPath`          | `string`                 |    N     | —                  | 합친 IR을 쓸 파일. 주면 응답에 IR 대신 경로를 싣는다                                                                                                |

입력은 둘 이상이고 뷰가 모두 같아야 한다. 입력마다 파일 확인을 뺀 검증을 먼저 돌려 끊긴 엣지나 private 원문이 있으면 거부한다. 에러 메시지에 몇 번째 입력인지 붙는다. 합치는 규칙은 [분석 합치기](./storage.md#분석-합치기)에 있다.

성공 응답이다.

| 키                         | 내용                                                                                                                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ok`                       | `true`                                                                                                                                                                                                               |
| `ir` 또는 `irPath`         | 합친 IR, `outPath`를 줬으면 쓴 경로                                                                                                                                                                                  |
| `report.inputs`            | 입력 수                                                                                                                                                                                                              |
| `report.sharedNodes`       | 둘 이상의 입력에 있던 노드. `{ id, kind, label, repo, displayName?, inputs }`이고 `inputs`는 넘긴 순서의 번호다                                                                                                      |
| `report.crossRepoEdges`    | 레포를 넘는 매칭으로 새로 그은 엣지 id                                                                                                                                                                               |
| `report.conflictQuestions` | 충돌이나 애매한 매칭으로 새로 만든 질문 id                                                                                                                                                                           |
| `report.islands`           | 공유 노드나 새 엣지로 이어지지 않은 입력 묶음 수. 1이면 한 덩어리다                                                                                                                                                  |
| `report.unlinkedEndpoints` | 다른 분석에 라우트가 있는데도 받는 핸들러를 못 찾은 FE 엔드포인트. 있을 때만 온다. `{ nodeId, label, repo, suggested? }[]`이고 `suggested`는 `{ nodeId, label, repo, score }[]`(경로 뒤쪽이 닮은 라우트, 최대 3개)다 |
| `nextAction`               | 다음에 할 일                                                                                                                                                                                                         |

합친 IR은 `validate`와 `render`에 그대로 넘긴다. render는 `repoRoot`의 같은 뷰 IR과 병합하므로 **원래 분석 레포가 아닌 따로 둔 디렉토리를 `repoRoot`로 준다.** 원래 레포를 주면 그 레포의 단독 분석 IR이 합친 IR로 덮인다. 스킬이 서비스마다 서브에이전트로 나눠 그렸으면 조각은 `$HOME/.gestalt/architecture/split/<키>/<서비스>`, 합친 결과는 같은 자리의 `_merged`에 둔다. 키는 체크아웃 최상위 경로를 realpath로 푼 글자의 sha256 앞 12자다. 자리가 체크아웃마다 고정이라 다음 실행이 지난 조각과 합친 IR을 이어받고 같은 origin의 다른 워크트리나 클론과는 섞이지 않는다. 서버가 `repoRoot`의 `~`를 풀지 않으므로 이 자리는 홈 절대 경로로 넘긴다.

### `scan_docs`

문서 레포의 md를 읽기만 한다. 문서 레포에는 아무것도 쓰지 않는다.

| Parameter     | Type       | Required | Default   | Description                                           |
| ------------- | ---------- | :------: | --------- | ----------------------------------------------------- |
| `docRoots`    | `object[]` |    Y     | —         | 훑을 문서 레포 목록. 필드는 아래 표                   |
| `docPatterns` | `object`   |    N     | 기본 형식 | 레포마다 다른 표시 형식을 맞출 정규식. 필드는 아래 표 |

`docRoots` 항목이다.

| 필드      | Required | 뜻                                                |
| --------- | :------: | ------------------------------------------------- |
| `repoId`  |    Y     | IR의 repo id. 노드 id와 근거 위치 앞에 붙는다     |
| `name`    |    N     | 전체보기 카드에 쓸 이름. 비우면 `repoId`          |
| `path`    |    Y     | 문서 레포 체크아웃 경로. `repoRoot` 기준으로 푼다 |
| `include` |    N     | 이 접두로 시작하는 경로만 훑는다                  |
| `exclude` |    N     | 이 접두로 시작하는 경로는 건너뛴다                |

기본으로 알아보는 표시 형식은 이렇다. `docPatterns`의 같은 이름 필드에 정규식을 주면 바꿀 수 있다.

| 표시            | 기본 형식                                                         | `docPatterns` 필드                |
| --------------- | ----------------------------------------------------------------- | --------------------------------- |
| 근거            | `[evidence: 종류:위치@ref]`                                       | `evidence`                        |
| 구멍            | `[GAP: 설명]`                                                     | `gap`                             |
| 확인 안 된 사실 | `[UNVERIFIED: 설명]`                                              | `unverified`                      |
| 최종 수정일     | `> 최종 수정: YYYY-MM-DD` 머리줄. front matter `updated`도 읽는다 | `updated`                         |
| 질문 안내 표    | 키워드 열과 문서 링크로 된 표                                     | `keywordHeader`                   |
| 화면 색인 표    | 라우트 열과 프레임 열로 된 표                                     | `routeHeader`, `screenNameHeader` |

문서 루트마다 `git log`를 한 번 돌려 파일별 마지막 커밋 날짜를 `doc.committedAt`에 싣는다. 머리줄에 수정일을 안 적는 문서가 많아서다. git 레포가 아니면 비운다.

쓰는 파일은 `<repoRoot>/.gestalt/architecture/` 아래 셋이다.

| 파일                   | 내용                                                                              |
| ---------------------- | --------------------------------------------------------------------------------- |
| `doc-scan.json`        | 문서마다 뽑은 근거, 구멍, 안내, 화면, 날짜. `link_docs`와 `stale_docs`가 읽는다   |
| `knowledge.draft.json` | `view: "knowledge"` IR 초안. 폴더 구조대로 [tree 드릴다운](./drilldown.md#tree-드릴다운)이 된다 |
| `doc-routes.json`      | 질문 길 분석 결과                                                                 |

질문 길은 에이전트가 문서를 찾아가는 길이다. `README.md`, `CLAUDE.md`, `AGENTS.md`, `SKILL.md`, `KNOWLEDGE_INDEX.md` 같은 진입 문서와 들어오는 링크가 없는 `INDEX.md`에서 출발한다. 거기서 md 링크와 질문 안내 표를 따라간다. 끝까지 안 닿는 문서는 `doc.orphan`이 된다. 질문 안내 표가 가리킨 문서를 못 찾으면 막다른 안내이고 같은 키워드가 서로 다른 문서를 가리키면 충돌이다.

응답은 요약과 경로만 싣는다.

| 키                                    | 내용                                                                                                                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `summary`                             | 문서 수(`docCount`), 머리줄 수정일이 있는 문서 수(`withUpdatedAt`), 구멍 수(`gapCount`, `unverifiedCount`), 근거 구성(`evidenceMix`), 코드와 API 참조 수, 안내 수와 못 푼 안내 수, 화면 수        |
| `summary.questionRoutes`              | `{ entries, reachable, orphans, deadRoutes, keywordConflicts }`. 진입 문서 수, 닿는 문서 수, 고립 문서 수, 막다른 안내 수, 키워드 충돌 수                                                         |
| `summary.freshness`                   | `{ dated, undated, agedDays, aged, headerBehind, byMonth, oldest }`. `agedDays`는 180이다. `headerBehind`는 커밋이 머리줄 수정일보다 30일 넘게 늦은 문서 수다. `oldest`는 가장 오래된 문서 10개다 |
| `skipped`                             | 못 읽고 건너뛴 파일                                                                                                                                                                               |
| `scanPath`, `draftPath`, `routesPath` | 쓴 파일 세 개의 경로                                                                                                                                                                              |

`docRoots`가 비면 `MISSING_INPUT`이고 문서 레포를 못 읽으면 `SCAN_FAILED`다.

지식 그림의 문서 카드에는 배지가 붙는다.

| 배지   | 붙는 때                                                                   |
| ------ | ------------------------------------------------------------------------- |
| 구멍 N | 열린 `[GAP]` 표시가 N개                                                   |
| 깨짐 N | 가리킨 곳을 못 찾은 근거 링크가 N개                                       |
| 고립   | 질문 길로 안 닿는다                                                       |
| 오래됨 | 머리줄 수정일과 커밋 날짜 중 늦은 쪽이 그림 만든 날보다 180일 넘게 앞선다 |

그림 위쪽 검색은 문서 이름과 질문 안내 키워드로 찾는다. 묶음 카드는 아래 레벨 문서의 이름과 키워드까지 보고 걸린다.

### `link_docs`

기술 IR과 `scan_docs` 결과를 엮는다. `scan_docs`를 먼저 돌려야 한다. 안 돌렸으면 `MISSING_INPUT`이다.

| Parameter             | Type                     | Required | Default | Description                                                                                     |
| --------------------- | ------------------------ | :------: | ------- | ----------------------------------------------------------------------------------------------- |
| `ir` / `irPath`       | `object` / `string`      |    Y     | —       | 엮을 기술 IR. 보통 `render`가 저장한 `<view>.json`이다                                          |
| `codeRoots`           | `Record<string, string>` |    N     | —       | 문서가 적은 레포 이름 → 그 레포 체크아웃 경로. 가리킨 파일이 있는지와 마지막 커밋 날짜를 읽는다 |
| `repoAliases`         | `Record<string, string>` |    N     | —       | 문서가 적은 레포 이름 → 기술 IR의 repo id. 비우면 `repos[].name`이 같은 레포로 본다             |
| `screenIndexPrefixes` | `string[]`               |    N     | —       | 화면 색인으로 쓸 `design_screen`의 `<repoId>/<경로 접두>`. 비우면 화면은 잇지 않는다            |

문서에서 기술 노드로 `describes` 선을 긋는다. 문서가 말한 것이지 코드가 증명한 게 아니라서 늘 점선이다. 잇는 근거(`via`)는 넷이다.

| `via`          | 잇는 방법                                                  |
| -------------- | ---------------------------------------------------------- |
| `code-ref`     | 문서의 코드 근거가 가리킨 파일이 기술 노드의 근거 파일이다 |
| `api-path`     | 문서가 적은 API 경로가 엔드포인트와 맞는다                 |
| `screen-route` | 화면 색인의 라우트가 화면과 맞는다                         |
| `session`      | 세션이 직접 이었다                                         |

`codeRoots`를 안 주면 가리킨 파일을 확인할 수 없어 그 링크를 unchecked로 센다. 담당은 CODEOWNERS를 문서 레포와 `codeRoots`에서 찾아 단다. 문서 레포는 `scan_docs` 때 준 경로에서 찾는다.

쓰는 파일이다.

| 파일                        | 내용                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------ |
| `knowledge-link.draft.json` | `view: "knowledge-link"` IR 초안. 기술 IR의 팩에 `knowledge`를 더한다                |
| `doc-link.json`             | 빈 곳, 낡은 곳, 어긋난 곳 신호 전체                                                  |
| `knowledge.draft.json`      | 링크 상태와 담당을 다시 센 값으로 갱신한다. 두 그림의 깨진 링크 수를 맞추려는 것이다 |

응답의 `summary`다.

| 키                                        | 내용                                                                                                                              |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `linkedDocs`                              | 기술 노드와 이어진 문서 수                                                                                                        |
| `describes`                               | 그은 `describes` 선 수                                                                                                            |
| `coverage`                                | kind마다 `{ total, covered }`. 문서가 있어야 할 kind(`service`, `micro_app`, `app_module`, `feature`, `screen`) 중 문서가 붙은 수 |
| `links`                                   | 근거 링크 확인 결과 `{ total, broken, branchOnly, pinned, unchecked }`                                                            |
| `staleCount`                              | 코드가 문서보다 늦게 바뀐 곳 수                                                                                                   |
| `apiMismatchCount`                        | 문서의 API 경로와 기술 IR이 어긋난 곳 수                                                                                          |
| `screensOnlyInCode`, `screensOnlyInIndex` | 코드에만 있는 화면 수, 화면 색인에만 있는 화면 수                                                                                 |
| `uncoveredCount`                          | 설명하는 문서가 없는 기술 노드 수                                                                                                 |
| `ownership`                               | 담당이 달린 기술 노드와 문서 수. CODEOWNERS가 있을 때만                                                                           |
| `gapsByOwner`                             | 담당별 열린 구멍 수. 구멍이 있을 때만                                                                                             |

`summary` 밖에 `uncoveredSample`(문서 없는 노드 최대 20개)과 `draftPath`, `knowledgeDraftPath`, `signalsPath`가 온다.

지식과 아키텍처 그림의 기술 카드 배지다.

| 배지      | 붙는 때                                 |
| --------- | --------------------------------------- |
| 문서 N    | 이 카드를 설명하는 문서가 N개           |
| 낡음 N    | 코드가 문서보다 늦게 바뀐 문서가 N개    |
| 문서 없음 | 설명하는 문서가 없다                    |
| 담당 없음 | CODEOWNERS에 이 자리를 맡은 담당이 없다 |

### `stale_docs`

바뀐 파일로 손봐야 할 문서를 고른다. `scan_docs`를 먼저 돌려야 한다.

| Parameter      | Type                     | Required | Description                                                                    |
| -------------- | ------------------------ | :------: | ------------------------------------------------------------------------------ |
| `changedFiles` | `string[]`               |   Y\*    | 바뀐 파일 목록. `<레포 이름>:<경로>` 꼴 (예: `acme-api:src/orders/service.ts`) |
| `diffBase`     | `string`                 |   Y\*    | 이 커밋이나 브랜치부터 HEAD까지 바뀐 파일을 본다 (예: `origin/main`)           |
| `changedRepo`  | `string`                 |   Y\*    | `diffBase`로 git diff를 돌릴 레포 이름                                         |
| `codeRoots`    | `Record<string, string>` |   Y\*    | `codeRoots[changedRepo]`에서 체크아웃 경로를 찾는다                            |
| `repoAliases`  | `Record<string, string>` |    N     | 문서가 적은 레포 이름 → 기술 IR의 repo id                                      |

\* `changedFiles`를 주거나 `diffBase`, `changedRepo`, `codeRoots[changedRepo]`를 함께 준다. 둘 다 없으면 `MISSING_INPUT`이다. `changedFiles` 꼴이 틀리면 `INVALID_INPUT`이고 git diff가 실패하면 `DIFF_FAILED`다.

문서를 고르는 이유는 둘이다.

- `code-ref`: 문서가 직접 가리킨 파일이 바뀌었거나 가리킨 폴더 아래 파일이 바뀌었다.
- `node`: 문서가 설명하는 기술 노드의 근거 파일이 바뀌었다. `knowledge-link.draft.json`이 있을 때만 본다.

결과는 `stale-docs.json`에 쓴다. 응답의 `summary`는 `{ changedFiles, staleDocs, viaCodeRef, viaNode, linkedIr }`다. `linkedIr`는 `node` 이유까지 봤는지다. `sample`에 문서와 제목, 걸린 파일을 최대 20개 싣고 `stalePath`가 따라온다.

### `serve`

| Parameter | Type     | Required | Default | Description                            |
| --------- | -------- | :------: | ------- | -------------------------------------- |
| `view`    | `string` |    N     | —       | 주면 그 그림의 `liveUrl`을 따로 싣는다 |

레포마다 서버 하나를 띄운다. 이미 떠 있으면 같은 서버와 포트를 돌려준다. 동작은 [라이브 Ask](./flows.md#라이브-ask)에 있다.

| 키         | 내용                                                                         |
| ---------- | ---------------------------------------------------------------------------- |
| `ok`       | `true`                                                                       |
| `url`      | 서버 출처. `http://127.0.0.1:<포트>`                                         |
| `port`     | 실제로 묶은 포트                                                             |
| `session`  | 그림을 띄운 Claude Code 세션을 지금 찾았는지. `false`면 뷰어 입력창이 숨는다 |
| `liveUrl`  | `view`를 줬을 때만 온다                                                      |
| `liveUrls` | 이미 그린 본인용 그림마다 주소. 아직 render 안 한 그림은 없다                |
| `message`  | `view`의 그림을 아직 안 그렸을 때 render부터 하라는 안내                     |
| `warning`  | `session`이 `false`일 때 입력창이 숨는다는 안내                              |

포트를 하나도 못 묶으면 `SERVE_FAILED`로 실패한다.

### `candidates`

| Parameter | Type     | Required | Default | Description                        |
| --------- | -------- | :------: | ------- | ---------------------------------- |
| `commits` | `number` |    N     | 50      | 최근 커밋을 몇 개 훑을지. 최대 500 |
| `limit`   | `number` |    N     | 8       | 돌려줄 후보 수. 최대 50            |

| 키                      | 내용                                                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `candidates`            | `{ id, family, description?, changeCount, commitCount, fileCount, commits }[]`. `commits`는 `{ sha, subject, files, changes }[]` 근거 커밋. `changes`는 그 커밋이 이 추출기 구조를 바꾼 수 |
| `scannedCommits`        | 실제로 훑은 커밋 수(머지 커밋 제외)                                                                                  |
| `releaseCommitsSkipped` | 릴리스 커밋이라 근거에서 뺀 커밋 `{ sha, subject, files }[]`                                                         |
| `unmeasuredCommits`     | sources에 걸렸지만 부모가 없거나 비교가 실패해 못 잰 커밋 `{ sha, subject, files }[]`                                  |
| `configError`           | 등록 파일을 못 읽어 내장 추출기만으로 추천했을 때만 온다                                                             |

git 레포가 아니거나 커밋이 없으면 `candidates`가 빈 배열이다. 오류로 치지 않는다.

### 지식 그림 렌더

렌더는 기존 [`render`](#render) 그대로다. `knowledge.draft.json`이나 `knowledge-link.draft.json`을 `irPath`로 준다. 결과 파일은 다른 뷰처럼 `knowledge.html`, `knowledge-link.html`과 각 `.shared.html`이다.

```json
{ "action": "render", "irPath": ".gestalt/architecture/knowledge-link.draft.json" }
```
