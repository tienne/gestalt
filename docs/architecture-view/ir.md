## 누가 무엇을 하나

`ges_architecture`는 Passthrough 도구다. 서버는 LLM을 부르지 않는다.

| 맡는 쪽                   | 하는 일                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 세션 (Claude Code 등)     | 맥락 소스를 고르고 코드를 탐색한다. 근거 달린 IR을 JSON으로 쓴다. 미해결 질문을 사용자에게 묻는다                               |
| 서버 (`ges_architecture`) | IR을 스키마로 검증하고 근거 파일과 줄을 확인한다. 이전 실행과 병합해 노드 id와 설명, 흐름을 물려준다. 좌표를 계산해 HTML을 쓴다 |

탐색은 세션 모델의 판단이 필요한 일이라 세션에 둔다. 검증과 렌더는 같은 입력에 같은 결과가 나와야 하는 일이라 서버에 둔다. 세션이 그린 그림을 서버가 다시 보지 않으면 근거 없는 실선이 그대로 나가게 된다.

---

## IR 구조

IR(중간 표현)은 세션이 서버에 넘기는 JSON이다. 스키마는 [`schemas/architecture-ir.schema.json`](../../schemas/architecture-ir.schema.json)에 있고 `start` 응답의 `schemaPath`가 이 파일의 절대 경로를 준다. 서버는 같은 구조를 zod로 다시 파싱한다 (`packages/viewer/src/architecture/ir-schema.ts`).

| 필드            | 내용                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion` | `"1.0.0"` 고정                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `view`          | `screen-chain` 또는 `deploy-path`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `packs`         | 선택. 이 IR이 쓰는 [어휘 팩](#어휘-팩) id 목록. 안 적으면 `web-product`와 `harness`로 읽는다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `repos`         | `{ id, name, root?, remote?, head? }`. `root`는 로컬 경로다. 상대 경로면 `repoRoot` 기준으로 푼다. `root`가 없으면 [문서 묶음 레포](#문서-묶음-레포)다. `head`는 render가 저장할 때 적는 커밋 해시라 세션이 쓰지 않는다. [`status`](./mcp-tool.md#status)가 이 값으로 그림이 낡았는지 본다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `nodes`         | `{ id, kind, label, repo, parent?, displayName?, displayNameInferred?, group?, description?, summary?, environment?, engine?, account?, provider?, region?, exposure?, placedIn?, platforms?, platformEvidence?, displayKind?, renderClass?, columns?, evidence[] }`. `parent`는 이 노드를 담는 노드의 id다. [포함 관계](#포함-관계)에서 설명한다. 이름 두 필드는 [표시 이름](#표시-이름)에서, 인프라 필드는 [서빙 인프라](#서빙-인프라)에서, `provider`와 `region`, `exposure`, `placedIn`은 [인프라 구성 레벨](#인프라-구성-레벨)에서, `displayKind`와 `renderClass`는 [범용 component](#범용-component)에서, `columns`는 [테이블 컬럼](#테이블-컬럼)에서 설명한다. `description`은 카드의 설명 줄과 서랍에 나온다. 비우면 validate가 경고한다 ([검증 규칙](./validation.md#검증-규칙)). `summary`는 선택이고 이 노드를 누르면 열리는 드릴다운 레벨의 요약이다. `service`, `micro_app`, `gateway`, `app_module`, `feature`처럼 레벨을 여는 노드와 묶음 부모에 단다 ([레벨](./drilldown.md#레벨)). `group`은 [서버 묶음 테두리](./drilldown.md#서버-묶음-테두리)에서 설명한다 |
| `edges`         | `{ id, from, to, kind, evidence[], lineStyle }`. `lineStyle`은 `solid` 또는 `dashed`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `unresolved`    | `{ id, subject: { nodeId?, edgeId?, stepId?, transitionId?, messageId? }, question, answer? }`. `messageId`는 질문별 그림의 메시지 id다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `flows`         | 선택. 도메인 흐름이다. 보통 서비스 하나에 딸리고 서비스 없이 따로 설 수도 있다. [도메인 흐름](./flows.md#도메인-흐름)에서 설명한다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `projections`   | 선택. 질문 하나에 답하는 그림이다. [질문별 그림](./flows.md#질문별-그림)에서 설명한다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `stages`        | 선택. 기술 그림을 왼쪽에서 오른쪽으로 나누는 구간이다. `{ id, label, nodes?, kinds?, repos? }`이고 배열 순서가 왼쪽부터다. [구간](./drilldown.md#구간)에서 설명한다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `groups`        | 합친 IR에만 있다. `{ id, name, members }`이고 `members`는 그 제품 분석에 있던 노드 id다. [분석 합치기](./storage.md#분석-합치기)에서 설명한다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `sourcesUsed`   | 이번 실행이 간 본 맥락 소스. `{ via, identifier, readOnly, probeHit, visibility }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `generatedAt`   | 생성 시각 문자열. HTML에 그대로 찍힌다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `summary`       | 선택. 전체 레벨의 요약이다. 그림이 무엇을 보여 주는지 1~3문장으로 쓴다. 드릴다운으로 그리면 전체 레벨(`root`)의 요약이 되고 비우면 validate가 `LEVEL_SUMMARY_MISSING` 경고를 낸다 ([레벨](./drilldown.md#레벨))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `note`          | 선택. 일러두기다. 그림이 다루는 범위와 읽는 법처럼 요약에 안 맞는 안내를 쓴다. 값이 있으면 드릴다운 HTML의 데이터 블록에 최상위 `note`로 실린다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

근거(`evidence`) 하나는 `{ type, location, visibility, updatedAt?, excerpt?, command?, observedAt? }`다. 뒤의 두 필드는 `live` 근거에만 쓴다.

짧은 예시다. 레포 이름과 경로는 가짜다.

```json
{
  "schemaVersion": "1.0.0",
  "view": "screen-chain",
  "repos": [
    { "id": "acme-web", "name": "acme-web", "root": "../acme-web" },
    { "id": "acme-api", "name": "acme-api", "root": "../acme-api" }
  ],
  "nodes": [
    {
      "id": "s-orders",
      "kind": "screen",
      "label": "/orders",
      "repo": "acme-web",
      "evidence": [
        { "type": "code", "location": "acme-web:src/routes.tsx:42", "visibility": "public" }
      ]
    },
    {
      "id": "e-orders-get",
      "kind": "endpoint",
      "label": "GET /api/v1/orders/{}",
      "repo": "acme-api",
      "evidence": [
        {
          "type": "code",
          "location": "acme-api:src/orders/controller.ts:18",
          "visibility": "public"
        }
      ]
    }
  ],
  "edges": [
    {
      "id": "c-1",
      "from": "s-orders",
      "to": "e-orders-get",
      "kind": "calls",
      "lineStyle": "solid",
      "evidence": [
        {
          "type": "code",
          "location": "acme-web:src/pages/orders.tsx:27",
          "visibility": "public",
          "excerpt": "api.get(`/api/v1/orders/${id}`)"
        }
      ]
    }
  ],
  "unresolved": [],
  "sourcesUsed": [
    {
      "via": "repo",
      "identifier": "CLAUDE.md",
      "readOnly": true,
      "probeHit": true,
      "visibility": "public"
    }
  ],
  "generatedAt": "2026-10-01T09:00:00Z"
}
```

### 노드 kind

아래 표는 `web-product`와 `harness` 팩의 kind다. `packs`를 안 적은 IR이 쓰는 어휘가 이것이다. 다른 팩의 kind는 [어휘 팩](#어휘-팩)에 있다.

| kind               | 뷰           | 뜻                                                                                                                                                     |
| ------------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `service`          | screen-chain | 사용자가 쓰는 FE 앱이나 제품                                                                                                                           |
| `micro_app`        | screen-chain | 서비스를 이루는 마이크로 프론트엔드 앱 하나. label은 federation 설정의 `name`이다                                                                      |
| `feature`          | screen-chain | 서비스 안의 기능영역. 페이지보다 한 단계 위인 제품 단위 (예: 등록모드, 대시보드, 설정)                                                                 |
| `screen`           | screen-chain | 사용자가 보는 화면이나 페이지                                                                                                                          |
| `gateway`          | screen-chain | 요청을 받아 다른 서버로 넘기는 서버                                                                                                                    |
| `endpoint`         | screen-chain | 백엔드 HTTP 엔드포인트. label은 `METHOD /정규화 경로` 꼴. `protocol: "mcp"`면 MCP 도구이고 label은 도구 이름이다 ([MCP 도구](#mcp-도구))               |
| `app_module`       | screen-chain | 엔드포인트를 처리하는 백엔드 모듈이나 컨트롤러                                                                                                         |
| `external_service` | screen-chain | 모듈이 부르는 다른 서비스, 외부 API, 메시지 브로커                                                                                                     |
| `datastore`        | screen-chain | 테이블이 사는 DB 클러스터나 캐시 클러스터 (RDS, Aurora, Redis 등). `repo`는 클라우드 조회용 가짜 레포로 두고 label은 `<엔진>:<클러스터 식별자>` 꼴이다 |
| `db_table`         | screen-chain | 모듈이 읽고 쓰는 테이블                                                                                                                                |
| `client`           | screen-chain | 플러그인을 읽어 들이는 AI 클라이언트 (Claude Code, Codex, Grok 등). 근거는 그 클라이언트가 읽는 매니페스트 줄이다                                      |
| `skill`            | screen-chain | SKILL.md 하나. 사용자가 고르는 입구라 웹의 화면 자리에 선다                                                                                            |
| `agent`            | screen-chain | AGENT.md 하나. 스킬이나 다른 에이전트가 띄우는 서브에이전트                                                                                            |
| `workflow`         | deploy-path  | 배포를 시작하는 CI 워크플로와 그 트리거                                                                                                                |
| `build`            | deploy-path  | 빌드 잡이나 스텝                                                                                                                                       |
| `artifact`         | deploy-path  | 이미지, 번들, 패키지 같은 빌드 산출물                                                                                                                  |
| `deploy_target`    | deploy-path  | 산출물이 올라가는 클러스터, 런타임, 네이티브 앱 배포처                                                                                                 |
| `domain`           | 둘 다        | 사용자가 접속하는 도메인                                                                                                                               |
| `cdn`              | 둘 다        | CDN 배포                                                                                                                                               |
| `bucket`           | 둘 다        | 정적 번들이나 코드푸시 번들이 올라가는 버킷                                                                                                            |
| `cloud_account`    | 둘 다        | 클라우드 계정. 다른 노드의 `account`가 이 노드를 가리킨다                                                                                              |

레이아웃은 kind마다 열을 정해 왼쪽부터 놓는다. screen-chain은 `service`, `micro_app`, `feature`, `screen`이 한 열, 그다음 `gateway`, `endpoint`, `app_module`이고 `external_service`가 그 뒤, `datastore`와 `db_table`이 마지막 한 열이다. deploy-path는 `workflow`, `build`, `artifact`, `deploy_target` 다음에 인프라 레인 `bucket`, `cdn`, `domain`, `cloud_account`가 붙는다. 하네스 kind는 웹과 열을 나눠 쓴다. `client`가 서비스보다 왼쪽, `skill`이 화면 열, `agent`가 게이트웨이 열이고 MCP 도구는 엔드포인트 열에 자기 레인으로 선다 (`packages/viewer/src/architecture/layout.ts`의 `PARTITION_RANK`).

### 엣지 kind

노드 kind처럼 `web-product`와 `harness` 팩의 엣지다. 다른 팩의 엣지는 [어휘 팩](#어휘-팩)에 있다.

| kind           | from → to                                  | 근거가 되는 줄                                                                                                                |
| -------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `navigates`    | screen → screen                            | `navigate()`, `Link`, `history.push` 줄                                                                                       |
| `calls`        | screen → endpoint                          | 화면 쪽 API 호출 줄                                                                                                           |
| `calls`        | external_service → gateway                 | 클라이언트 base URL이 게이트웨이 호스트를 가리키는 줄                                                                         |
| `calls`        | skill, agent → endpoint (MCP 도구)         | 지시문의 도구 호출 줄. `actions`에 그 호출이 넘기는 action 값을 단다                                                          |
| `routes`       | gateway → endpoint, gateway, app_module    | 게이트웨이 라우트 설정의 `Path`나 `uri` 줄                                                                                    |
| `handles`      | endpoint → app_module                      | 라우트 매핑 어노테이션이나 라우터 등록 줄. MCP 도구면 도구 등록에서 핸들러로 넘기는 줄                                        |
| `uses`         | app_module → external_service, app_module  | 외부 클라이언트 호출 줄. 모듈끼리면 같은 프로세스 안의 호출 줄이다 (MCP 핸들러 → 엔진)                                        |
| `reads_writes` | app_module → db_table, datastore           | 쿼리나 엔티티 매핑 줄. 테이블 단위로 못 내려가는 캐시는 저장소로 바로 긋는다. 근거는 datasource URL이나 캐시 host 설정 줄이다 |
| `triggers`     | workflow → build                           | 워크플로의 트리거와 잡 정의 줄                                                                                                |
| `builds`       | build → artifact                           | 빌드 명령 줄                                                                                                                  |
| `produces`     | build → artifact                           | 산출물을 내보내는 줄 (이미지 push, 업로드)                                                                                    |
| `deploys_to`   | artifact → deploy_target, bucket           | 배포 명령이나 매니페스트 줄                                                                                                   |
| `resolves_to`  | domain → cdn, deploy_target                | 인프라 코드의 도메인 줄이나 CDN 별칭 조회                                                                                     |
| `origin`       | cdn → bucket, deploy_target                | 인프라 코드의 원본 정의 줄이나 CDN 원본 조회                                                                                  |
| `serves`       | bucket, deploy_target → service, micro_app | 그 번들을 버킷에 올리는 줄이나 서버로 띄우는 배포 매니페스트 줄. `micro_app`이 달린 서비스는 가리킬 수 없고 앱을 가리킨다     |
| `loads`        | micro_app → micro_app                      | 호스트 federation 설정의 `remotes` 항목 줄이나 single-spa `registerApplication` 줄                                            |
| `loads`        | client → service                           | 클라이언트가 플러그인을 읽는 매니페스트 줄                                                                                    |
| `loads`        | app_module → agent                         | 레지스트리가 에이전트 디렉토리를 훑어 AGENT.md를 읽는 줄                                                                      |
| `spawns`       | skill, agent → agent                       | 지시문에서 그 에이전트를 띄우는 줄                                                                                            |
| `invokes`      | skill → skill                              | 지시문에서 다른 스킬을 부르는 줄                                                                                              |

`routes`는 게이트웨이가 요청을 어디로 넘기는지다. 게이트웨이가 여러 단이면 앞 게이트웨이에서 뒤 게이트웨이로 `routes`를 긋고 엔드포인트로 가는 `routes`는 마지막 게이트웨이에만 단다. `gateway → app_module`은 엔드포인트를 노드로 펼치지 않은 클라이언트 호출 사슬에 쓴다.

### 포함 관계

노드의 `parent`는 이 노드를 담는 노드의 id다. 엣지가 아니라서 선으로 그리지 않는다. [드릴다운](./drilldown.md#드릴다운) 레벨을 나누는 데만 쓴다.

| kind        | parent로 가리킬 수 있는 kind      |
| ----------- | --------------------------------- |
| `screen`    | `feature`, `micro_app`, `service` |
| `feature`   | `micro_app`, `service`            |
| `micro_app` | `service`                         |
| `skill`     | `feature`, `service`              |
| `db_table`  | `datastore`                       |
| `endpoint`  | `service` (MCP 도구만)            |
| 그 밖       | parent를 가질 수 없다             |

`infra`, `data`, `process` 팩의 포함 규칙은 [어휘 팩](#어휘-팩)의 kind 표에 함께 적었다. 범용 `component`는 parent를 가질 수 없다.

parent 노드가 근거가 없어 그려지지 않으면 자식은 parent가 없는 것으로 친다.

#### 마이크로 프론트엔드

서비스 하나가 따로 배포하는 앱 여럿으로 이뤄져 있으면 앱마다 `micro_app`을 두고 서비스에 단다. 호스트가 리모트를 불러오는 관계는 `loads` 엣지다. 호스트인지 리모트인지는 따로 적지 않는다. 그 서비스 안에서 들어오는 `loads`가 없는 앱이 호스트다. 호스트가 정확히 하나면 그 앱이 사용자 진입 앱이 되고 서비스 카드의 웹 칩과 도메인은 진입 앱 것을 쓴다. 계산은 `packages/viewer/src/architecture/micro-app.ts`의 `indexMicroApps`다.

호스트를 `loads` 근거 줄 하나로 끌어내는 이유가 있다. 호스트와 리모트를 필드로 따로 적게 하면 `remotes` 설정과 그 필드가 어긋날 자리가 하나 더 생긴다.

화면을 어느 기능영역에 넣을지는 앱 메뉴나 네비게이션 정의를 먼저 본다. 그다음이 라우트 트리의 중첩이다. 레이아웃은 실제로 씌워진 것만 마지막에 본다. 메뉴에 단독 항목으로 있는 화면은 그 하나로 기능영역이 된다. 메뉴와 라우트가 엇갈리면 두 화면이 같은 API를 공유하는지도 본다. 그래도 애매할 때만 미해결 질문으로 돌린다. 사용자가 답한 경계는 `user` 근거로 남아 재실행 때 다시 묻지 않고 parent도 바꾸지 않는다.

### 표시 이름

`label`은 기술 이름이다. 모듈 이름이나 레포 이름처럼 코드에 있는 그대로 쓴다. 사람이 그 서버를 부르는 이름은 따로 있는 경우가 많아서 `displayName`에 담는다.

| 필드                  | 뜻                                                                                                                   |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `displayName`         | 사람이 부르는 이름. 예: label이 `acme-order-api`면 `주문 서버`                                                       |
| `displayNameInferred` | `true`면 문서에 그대로 있던 이름이 아니라 근거 문장을 줄여 지은 이름이다. `displayName` 없이 쓰면 `IR_PARSE_ERROR`다 |

- 박스는 첫 줄에 `displayName`을 굵게, 둘째 줄에 `label`을 작게 쓴다. `displayName`이 없으면 `label` 한 줄이다.
- 추정 이름이면 박스에 "추정" 배지가 붙고 패널 제목 아래에 지은 이름이라는 문구가 뜬다.
- 패널 제목, 드릴다운 레벨 제목, 빵부스러기, 두 노드 선택 표도 `displayName`을 먼저 쓴다.
- `.shared.html`에도 이름은 그대로 보인다. 가리는 건 근거뿐이다.
- 병합 키가 아니다. `displayName`을 바꾸거나 새로 달아도 노드 id는 유지된다. [재실행과 노드 id](./storage.md#재실행과-노드-id)를 본다.
- 렌더 옵션 `reader`에 explain audience를 주면 큰 이름과 작은 이름의 순서가 바뀐다. `peer`와 `junior`는 `label`을 크게, 나머지는 `displayName`을 크게 쓴다. 옵션이 없으면 지금 출력 그대로다. 지금은 레벨 지도 카드에만 걸리고 질문별 그림의 카드는 그대로다.
- `node-label.ts`의 `nodeLabel()`은 두 이름을 늘 다 채워 낸다. `displayName`이 비면 `label`로, `label`이 비면 `displayName`으로, 둘 다 비면 id로 메운다. IR에 원래 빈 쪽이 있던 노드는 `nodeLabelWarnings()`가 `NODE_LABEL_MISSING` 한 건으로 묶는다. validate 경고 목록에는 아직 안 들어가 있다.
- 노드 설명과 요약에서 뽑는 용어 칩(`termChipsForNodes`)의 뜻풀이는 `packages/engine/src/explain/terms.ts`가 용어를 바로 풀어 줬다고 판정한 문장을 그대로 쓴다. 사전을 따로 두지 않아서 풀어 준 문장이 없는 용어는 칩이 안 된다.
- 카드 제목이 경로나 파일 이름 꼴이면 validate가 `NODE_TITLE_PATHLIKE`, 설명 글은 대부분 한글인데 `displayName`에 한글이 없으면 `DISPLAY_NAME_LANGUAGE` 경고를 낸다. 둘 다 render는 막지 않는다 ([검증 규칙](./validation.md#검증-규칙)).

### MCP 도구

AI 하네스나 MCP 서버 레포에서는 MCP 도구가 API 자리에 선다. 따로 kind를 두지 않고 `endpoint`에 필드를 단다. 매칭과 드릴다운, 핸들러로 가는 `handles`를 HTTP 엔드포인트와 같은 길로 태우려는 것이다. 읽는 사람에게만 API 대신 **MCP 도구** 칩과 레인으로 보인다 (`packages/viewer/src/architecture/types.ts`의 `displayKindOf`).

| 필드        | 쓰는 노드      | 뜻                                                                 |
| ----------- | -------------- | ------------------------------------------------------------------ |
| `protocol`  | `endpoint`     | `http`(기본) 또는 `mcp`. 다른 kind에 달면 `IR_PARSE_ERROR`다       |
| `mcpServer` | `mcp` endpoint | 도구를 등록한 MCP 서버 이름                                        |
| `actions`   | `mcp` endpoint | 도구가 `action` 인자로 받는 값. 서버의 enum이나 분기 그대로 적는다 |

- `parent`에는 그 도구를 내놓는 서비스를 단다. 서버 패키지를 서비스로 따로 세웠으면 그 서비스, 아니면 플러그인 `service`다. 스킬 없이 클라이언트가 도구를 바로 부르는 순수 MCP 서버 레포에서 서비스와 서버를 잇는 선이 이 값에서 나온다 ([하네스 레포](./drilldown.md#하네스-레포)). HTTP 엔드포인트에는 parent를 못 단다. 달면 `INVALID_PARENT_KIND`다.
- 노드는 도구 하나에 하나다. action마다 나누면 카드가 action 수만큼 늘어 어느 스킬이 어느 도구를 쓰는지가 묻힌다.
- 스킬이나 에이전트에서 도구로 가는 `calls`에는 그 호출이 넘기는 action을 엣지 `actions`에 단다. 도구의 `actions`에 없는 값이면 `UNKNOWN_MCP_ACTION`이다.
- `client`, `skill`, `agent`가 하나라도 든 IR을 **하네스 IR**로 본다. 하네스에만 거는 규칙(아래 [근거와 선 모양](./validation.md#근거와-선-모양)의 md 근거)이 이걸로 켜진다. 웹 IR은 예전대로 돈다.

### 서빙 인프라

정적 웹 서비스는 도메인 → CDN → 버킷 → 서비스 순으로 요청을 받는다. SSR 웹 서비스는 버킷 자리에 서버(`deploy_target`)가 서고 CDN 없이 도메인이 서버를 바로 가리키기도 한다. 이 사슬을 노드로 두면 서비스가 어디서 서빙되는지 그림에서 읽힌다. 스킬이 실제 클라우드를 조회하는 절차는 AWS 하나만 있고 비용과 트래픽은 싣지 않는다. 벤더와 리전, 네트워크 안 자리까지 그리는 건 [인프라 구성 레벨](#인프라-구성-레벨)이고 AWS와 GCP, Azure를 그린다.

| 필드               | 쓰는 노드                                                     | 뜻                                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `environment`      | 인프라 구성 레벨 kind 전부 (`types.ts`의 `INFRA_LEVEL_KINDS`) | 환경 이름. 같은 레인 안에서 `prod`, `stage`, `qa`, `dev` 순으로 놓이고 그 밖의 환경, 환경 없음이 뒤에 선다                                                                                               |
| `engine`           | `datastore`, `deploy_target`, `cluster`                       | `mysql`, `redis`, `lambda` 같은 엔진이나 런타임 이름. `datastore`는 아는 엔진이면 종류 칩에 그 로고가 서고 비우면 `label`에서 찾는다. 인프라 구성 레벨에서는 세 kind 모두 이 값으로 공식 아이콘을 고른다 |
| `account`          | 아무 노드 (`cloud_account` 제외)                              | 이 노드가 속한 `cloud_account` 노드의 id. 양 끝 노드의 계정이 다른 선은 다른 색으로 그린다                                                                                                               |
| `platforms`        | `service`                                                     | `web`, `android`, `ios` 중 이 서비스가 배포되는 것                                                                                                                                                       |
| `platformEvidence` | `service`                                                     | 플랫폼별 근거 목록. `{ "android": [근거], "ios": [근거] }` 꼴                                                                                                                                            |

마이크로 프론트엔드면 사슬을 앱마다 따로 싣고 `serves`는 각자 자기 앱을 가리킨다. 호스트 사슬의 도메인이 사용자가 들어오는 진입 도메인이고 리모트 사슬은 호스트가 런타임에 번들을 받아 오는 곳이다. 앱이 달린 서비스를 `serves`로 가리키면 거부한다. 서비스 하나로 모으면 어느 도메인이 진입이고 어느 CDN이 리모트인지 그림에서 안 갈려서다.

플랫폼은 근거가 있어야 칩이 붙는다. 웹은 버킷이나 배포 대상이 `serves`로 그 서비스를 서빙하면 따로 적지 않아도 웹으로 친다. Android와 iOS는 `platforms`에 적고 `platformEvidence`에 근거를 달아야 한다. `platforms`에 적었는데 근거가 없으면 칩을 안 붙이고 `auto:platform:<노드 id>:<플랫폼>` 질문을 만든다.

웹 칩은 서빙 방식에 따라 "웹"과 "웹(SSR)"으로 갈린다. 정적 웹이 흔한 경우라 괄호를 붙이지 않는다. 서빙하는 노드 중 prod나 환경 없는 것만 먼저 보고 하나도 없으면 전체를 본다. 그중 배포 대상이 하나라도 있으면 SSR이고 버킷만 있으면 정적이다. 정적 파일은 버킷에 두고 일부 경로만 서버가 받는 구성도 서버가 렌더를 맡는 쪽이라 SSR로 친다. stage에만 SSR 서버가 있고 prod는 버킷이면 정적이다. 전체보기가 prod 기준이라 칩도 prod를 따른다. 앱 카드는 자기 사슬로 칩을 따로 판정한다.

id에는 클라우드 계정 ID(12자리 숫자)와 CDN 배포 ID, 저장소의 클러스터 식별자를 넣지 않는다. id는 공유본에서도 가릴 수 없어서다. `prod-web`이나 `ds:redis-common`처럼 별칭으로 짓고 실제 ID는 `label`에 둔다.

### 인프라 구성 레벨

인프라 노드를 클라우드 벤더의 테두리 안에 겹겹이 담아 그리는 레벨이다. 레벨 id는 `infra`이고 제목은 "인프라 구성"이다 (`drilldown.ts`의 `INFRA_LEVEL_ID`). 벤더, 리전, VPC, 서브넷 테두리 안에 아이콘 타일을 세우고 타일 사이를 직각 선으로 잇는다. 클라우드 벤더가 내놓는 아키텍처 그림과 같은 꼴이다. 배치는 `packages/viewer/src/architecture/infra-layout.ts`, 선 경로는 `packages/viewer/src/architecture/infra-router.ts`가 맡는다. 아이콘은 `packages/viewer/src/architecture/vendor-icons.ts`가 진입점이고 이름 표는 `vendor-icon-keys.ts`, 내려받기와 캐시는 `vendor-icon-cache.ts`에 있다.

이 레벨에 서는 kind는 `network`, `subnet`, `cluster`, `workload`, `firewall`, `domain`, `cdn`, `bucket`, `cloud_account`, `deploy_target`, `datastore`다 (`types.ts`의 `INFRA_LEVEL_KINDS`). 그중 prod와 환경 없는 노드만 그린다. 전체 레벨과 같은 기준이다. 환경을 안 적은 노드라도 `placedIn`이나 `parent`로 올라가다 prod가 아닌 환경의 자리를 만나면 뺀다. stage VPC에만 `environment`를 적으면 그 안 서브넷과 서버도 함께 빠진다. stage나 dev 노드는 이 레벨에 안 서고 환경별로 박스를 나누는 그림도 아직 없다.

**새 필드를 하나라도 적어야 레벨이 생긴다.** 위 kind 노드 중 이 레벨에 그려지는 노드 가운데 하나라도 `provider`, `region`, `exposure`, `placedIn` 중 하나를 적었을 때만 만든다. kind만 맞아서는 안 생긴다. 이 필드를 안 쓰는 옛 IR은 HTML이 바이트까지 예전과 같아야 해서다. 레벨이 없으면 인프라용 스타일과 스크립트, 구름 아이콘, 루트의 `data-icons` 속성도 싣지 않는다. 레벨이 있으면 `service` 노드가 없어도 드릴다운 HTML이 된다.

| 필드       | 쓰는 노드                               | 뜻                                                                                               |
| ---------- | --------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `provider` | 위 kind 전부                            | `aws`, `gcp`, `azure` 중 하나. 어느 벤더 박스에 들어갈지 정한다                                  |
| `region`   | 위 kind 전부                            | 리전 이름. 리전 박스의 라벨이 된다                                                               |
| `exposure` | `subnet`                                | `public` 또는 `private`. AWS 서브넷 박스의 색과 아이콘을 정한다                                  |
| `placedIn` | `deploy_target`, `datastore`, `bucket`  | 이 노드가 놓인 `network`, `subnet`, `cluster` 노드의 id. 자기 자신은 못 가리킨다                 |
| `engine`   | `datastore`, `deploy_target`, `cluster` | 엔진이나 런타임 이름. 공식 아이콘을 고르는 데 쓴다. [서빙 인프라](#서빙-인프라) 표와 같은 필드다 |

`provider`와 `region`을 안 적으면 `placedIn`, `parent`, `account` 순으로 따라가 물려받는다 (`infra-placement.ts`의 `resolveInfraPlacement`). 위 kind가 아닌 노드는 건너뛰고 물려주지도 않는다. 적은 값이 물려받을 값과 다르면 그림은 적은 값을 따르고 validate가 `INFRA_PLACEMENT_CONFLICT` 경고를 낸다. `placedIn`이 없는 노드를 가리키면 `PLACED_IN_NOT_FOUND`, 가리킨 노드가 `network`, `subnet`, `cluster`가 아니면 `INVALID_PLACED_IN_KIND`로 거부한다.

#### 벤더별 박스

타일이 어느 박스에 들어갈지는 `placedIn`을 먼저 보고 없으면 `parent`를 본다. 둘 중 같은 벤더의 `network`나 `subnet`을 가리키면 그 박스에 들어가고 `cluster`를 가리키면 그 클러스터와 같은 박스에 선다. 가리키는 곳이 없으면 아래 표의 기본 자리에 선다.

| 벤더  | 박스 순서                          | 가리키는 곳이 없는 노드의 자리                                                       |
| ----- | ---------------------------------- | ------------------------------------------------------------------------------------ |
| AWS   | AWS Cloud > 리전 > VPC > 서브넷    | `domain`과 `cdn`은 Cloud 안 리전 밖. 나머지는 리전 안 VPC 밖. 리전이 없으면 Cloud 안 |
| GCP   | Google Cloud > VPC > 리전 > 서브넷 | kind와 상관없이 VPC 밖 Cloud 안. 리전 박스는 VPC 안에만 선다                         |
| Azure | Azure > 리전 > VNet > 서브넷       | `domain`과 `cdn`은 리전 밖. 나머지는 리전 안 VNet 밖. 리전이 없으면 Azure 안         |

- **`cloud_account`, `network`, `subnet`은 박스로 그린다.** 벤더가 정해진 경우만 그렇고 벤더를 모르면 타일로 선다. 박스 라벨을 누르면 그 노드 서랍이 열린다.
- **계정이 여럿이면 계정마다 벤더 박스가 따로 선다.** 라벨은 그 `cloud_account`의 `displayName`이고 없으면 `label`이다. 계정을 안 적은 노드는 그 벤더 계정이 하나뿐이면 그 계정 박스에 들어간다. 계정 노드가 없으면 라벨은 `AWS Cloud`, `Google Cloud`, `Azure` 중 하나다.
- **`exposure` 없는 AWS 서브넷은 중립 박스다.** 이름이나 라우팅으로 public인지 추정하지 않는다. public과 private 색은 `exposure`를 적어야 붙는다.
- **벤더를 끝내 모르는 노드**는 벤더 박스 없이 왼쪽에 타일 격자로 선다.
- 한 박스 안 타일은 한 줄에 넷까지 서고 넘치면 다음 줄로 간다 (`INFRA_MAX_COLS`). 순서는 kind 순위 다음 id 순이라 입력 순서와 상관없이 같은 자리에 선다.
- 테두리 색과 모서리, 타일 모양 같은 벤더 규칙은 그 벤더 박스 안에만 쓴다. AWS 서비스 아이콘은 배경 없는 타일에, GCP와 Azure 아이콘은 흰 타일에 놓인다.

#### 노드 아이콘

노드마다 벤더와 kind로 공식 아이콘 하나를 고른다 (`vendorIconKey`). 표는 개요다. 정확한 이름 표는 `vendor-icon-keys.ts`의 `KIND_ICONS`, `ENGINE_ICONS`, `DATASTORE_ICONS`에 있다.

| kind            | AWS                                               | GCP                                             | Azure                                            |
| --------------- | ------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------ |
| `domain`        | Route 53                                          | Cloud DNS                                       | DNS                                              |
| `cdn`           | CloudFront                                        | Cloud CDN                                       | Front Door                                       |
| `bucket`        | S3                                                | Cloud Storage                                   | Storage                                          |
| `network`       | VPC                                               | VPC                                             | VNet                                             |
| `subnet`        | public, private 그룹 아이콘                       | 없음                                            | Subnet                                           |
| `firewall`      | WAF                                               | Cloud Armor                                     | NSG                                              |
| `cluster`       | `engine`을 따르고 없으면 EKS                      | `engine`을 따르고 없으면 GKE                    | `engine`을 따르고 없으면 AKS                     |
| `workload`      | 속한 클러스터의 아이콘                            | Compute Engine                                  | Container Apps                                   |
| `deploy_target` | `engine`: Lambda, Fargate, EC2, ECS 등            | `engine`: Cloud Run, App Engine 등              | `engine`: App Service, Functions 등              |
| `datastore`     | `engine`이나 `label`: RDS, Aurora, ElastiCache 등 | `engine`이나 `label`: Cloud SQL, Memorystore 등 | `engine`이나 `label`: SQL Database, Cosmos DB 등 |
| `cloud_account` | AWS Cloud 로고 (박스 라벨)                        | Google Cloud 로고 (박스 라벨)                   | Azure 로고 (박스 라벨)                           |

- `deploy_target`과 `cluster`의 `engine`은 소문자 영숫자로 줄인 값이 표의 이름과 정확히 같아야 한다. `app-runner`와 `apprunner`는 같은 값이다.
- `datastore`는 `engine`(없으면 `label`) 안에 표의 이름이 들어 있으면 그 제품으로 본다. `aurora-mysql`은 Aurora다.
- 표에 없으면 공식 아이콘 없이 내장 선 아이콘으로 선다. 엔진 로고가 있는 저장소는 그 로고를 쓴다.

#### 선

- 박스로 그린 노드에 닿는 선과 자기 자신으로 가는 선은 그리지 않는다. 레벨의 선 목록도 그림과 맞춘다.
- 선은 직각으로 꺾이고 노드 상자를 관통하지 않는다. 꺾는 횟수가 적은 길을 고르고 동점이면 늘 같은 길을 고른다.
- 양 끝이 둘 다 AWS 타일이면 한 색 선에 열린 화살촉을 단다. 그 밖의 선은 일반 선 색에 꽉 찬 화살촉이다. 점선 엣지는 점선이다.
- 선 글자는 엣지 kind 이름(범례와 같은 글자)이고 고정폭 글꼴이다. 가장 긴 구간 가운데에 두고 박스 라벨이나 타일과 겹치면 구간을 따라 비킨다.

#### 들어가는 길

- 전체 레벨 지도 위쪽 카드 줄에 인프라 카드가 하나 선다. 카드에는 쓰인 벤더와 노드 수, 선 수가 나온다. 질문별 그림이 없으면 줄 제목은 "인프라 구성"이고 둘 다 있으면 "다른 그림"이다. 질문별 그림만 있으면 제목은 예전 그대로 "질문별 그림"이다.
- 서비스 레벨의 인프라 카드와 전체 레벨의 저장소 카드를 누르면 이 레벨로 들어간다. 이미 들어갈 레벨이 있는 노드는 그 레벨을 그대로 쓴다.
- 서랍에는 클라우드와 리전, 놓인 곳 줄이 더 붙는다.
- 이 레벨에서는 포커스를 쓰지 않는다. 포커스 버튼이 숨고 `#/focus/infra/<id>` 주소도 무시한다. 두 항목 경로 보기는 막지 않았고 열면 전체 레벨의 선 기준으로 길을 찾는다.

#### 아이콘 캐시

공식 아이콘은 render 때 벤더가 배포하는 패키지에서 받아 홈 아래에 캐시하고 HTML에는 data URI로 넣는다. 받는 일은 `handleRender`가 한 번만 해서 원본과 공유본이 같은 아이콘을 쓴다.

| 벤더  | 패키지                     | 받는 곳                                      |
| ----- | -------------------------- | -------------------------------------------- |
| AWS   | AWS Architecture Icons     | 안내 페이지에서 zip 주소를 찾아 받는다       |
| GCP   | Google Cloud product icons | 고정 주소의 core products zip과 category zip |
| Azure | Azure Public Service Icons | 안내 페이지에서 zip 주소를 찾아 받는다       |

- **위치**는 `~/.gestalt/architecture-icons/`다 (`gestaltPath('architecture-icons')`). `GESTALT_HOME`을 절대 경로로 주면 `$GESTALT_HOME/.gestalt/architecture-icons/`다. 벤더별 폴더에 필요한 SVG만 풀어 두고 zip은 버린다. 받은 이름과 출처 주소, 받은 시각은 `manifest.json`에 적는다.
- **모드**는 `GESTALT_ARCH_ICONS` 환경 변수로 정한다.

| 값            | 동작                                                                |
| ------------- | ------------------------------------------------------------------- |
| `auto` (기본) | 캐시에 없는 아이콘만 네트워크로 받는다                              |
| `offline`     | 캐시만 쓴다. 캐시에 없으면 내장 아이콘이다. 테스트가 이 값으로 돈다 |
| `off`         | 캐시도 안 보고 늘 내장 아이콘이다                                   |

- **제한 시간**은 안내 페이지 15초, zip 패키지 120초다. 벤더끼리는 따로 받아서 한 벤더가 실패해도 나머지는 캐시에 쓴다.
- **받는 곳과 크기를 제한한다.** 리다이렉트를 따라간 최종 주소가 https이고 벤더 도메인(`aws.amazon.com`, `awsstatic.com`, `services.google.com`, `learn.microsoft.com`, `arch-center.azureedge.net`과 그 하위)일 때만 받는다. zip은 300MB, 항목 수는 20000개를 넘으면 버린다. 풀어 둔 SVG에 스크립트나 이벤트 핸들러, `foreignObject`가 있으면 쓰지 않는다.
- **첫 render는 느릴 수 있다.** 캐시가 비어 있으면 벤더 패키지 zip을 받느라 수십 초가 걸린다. 그다음부터는 캐시를 쓴다. 기다리기 어려우면 `GESTALT_ARCH_ICONS=offline`으로 두고 내장 아이콘으로 그린다.
- **실패해도 render는 안 깨진다.** 타임아웃이나 네트워크 오류, 패키지에 이름이 없는 경우 모두 그 아이콘만 내장 선 아이콘으로 돌리고 stderr에 로그를 남긴다. 패키지에 이름이 없으면 manifest에 빈 항목을 남겨 다음 render가 다시 받으러 가지 않는다. 빈 항목은 30일이 지나면 다시 받아 본다. 벤더가 패키지에 새 아이콘을 넣었을 수 있어서다. 네트워크 실패는 남기지 않아 다음 render가 다시 시도한다. 그래서 오프라인에서 `auto`로 두면 render마다 받기를 시도하고 느려진다. 그럴 때는 `offline`이나 `off`로 둔다.
- **레포에 커밋하지 않는다.** 벤더 패키지를 다시 배포해도 되는지 확인하지 못해서다. 그래서 아이콘 파일을 레포에 두지 않고 각자 홈에 받는다.
- **받은 SVG는 손대지 않는다.** 색을 바꾸지 않고 크기만 맞춰 그대로 넣는다. Azure 아이콘은 Microsoft가 자르거나 뒤집거나 모양을 바꾸는 걸 막고 있어서 특히 그렇다.
- **출처를 적는다.** 공식 아이콘을 하나라도 받은 벤더만 캔버스 아래 줄에 패키지 이름을 적고 상표가 각 소유자의 것이라는 문장을 붙인다.
- 벤더 안내 페이지 구조가 바뀌면 zip 주소를 못 찾는다. 그래도 render는 내장 아이콘으로 끝나고 `iconStats`의 `fallback` 수가 늘어난다.

### 테이블 컬럼

`db_table` 노드는 `columns`에 컬럼 목록을 적을 수 있다. 테이블 구조를 묻는 [테이블 관계](./flows.md#테이블-관계) 그림이 이 목록을 그린다.

| 필드                       | 뜻                                                                                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `name`                     | 컬럼 이름. 한 테이블 안에서 겹치면 `IR_PARSE_ERROR`다                                                                              |
| `type`                     | 소스에 적힌 SQL 타입 그대로                                                                                                        |
| `pk`, `nullable`, `unique` | 기본 키, NULL 허용, 유일 제약. 그림에서 PK, NULL, UQ 배지가 된다                                                                   |
| `references`               | 외래 키. `{ table, column?, onDelete? }`이고 `table`은 `db_table` 노드 id다. `onDelete`는 `CASCADE`, `SET NULL` 같은 동작 이름이다 |
| `evidence`                 | 이 컬럼을 적은 줄. 외래 키면 그 제약을 적은 줄이다. 선 모양이 이 근거로 정해진다                                                   |

`columns`는 `db_table`에만 쓴다. 다른 kind에 적으면 `IR_PARSE_ERROR`다. 외래 키 대상 테이블이 `columns`를 적었으면 `references.column`이 그 안에 있어야 한다. 대상이 `columns`를 안 적었으면 컬럼 이름은 따지지 않고 선은 대상 테이블 머리에 붙는다.

---

## 어휘 팩

웹 제품 kind로는 서브넷이나 데이터셋, 결재 양식을 그릴 수 없다. 그래서 kind 목록과 레인, 열 순위, parent 규칙, 색, 아이콘, 칩 글자, 엣지 양 끝 규칙을 팩 단위로 묶었다 (`packages/viewer/src/architecture/packs/`). IR은 최상위 `packs`에 쓰는 팩을 적는다.

```json
{ "schemaVersion": "1.0.0", "view": "screen-chain", "packs": ["infra"], "repos": [ ... ], "nodes": [ ... ] }
```

- `packs`를 안 적으면 `web-product`와 `harness`로 읽는다 (`LEGACY_PACK_IDS`). 팩을 나누기 전 어휘 전부라서 옛 IR이 그대로 읽힌다.
- 팩은 `requires`로 다른 팩을 끌어온다. `infra`를 적으면 `generic`도 함께 쓰는 셈이다.
- 적은 팩(끌어온 팩 포함)에 없는 kind를 노드나 엣지에 쓰면 `KIND_NOT_IN_PACKS`로 거부한다. 어느 범례로 읽을지 정할 수 없어서다. 없는 팩 id를 적으면 `UNKNOWN_PACK`이다.
- 페이지에는 IR이 쓰는 팩의 색과 아이콘, 칩 글자만 싣는다. 그래서 팩을 더해도 `packs`를 안 적은 그림의 HTML은 바이트까지 예전과 같다. 서비스 구조, 흐름, 하네스, 배포 경로, 합친 그림을 가짜 IR로 그린 해시가 `tests/unit/architecture/legacy-snapshot.test.ts`에 있다.

| 팩            | 끌어오는 팩   | 드릴다운      | 그리는 대상                                                   |
| ------------- | ------------- | ------------- | ------------------------------------------------------------- |
| `web-product` | 없음          | `web-product` | 웹 제품. 서비스, 기능영역, 화면, API, 서버, 저장소, 배포 경로 |
| `harness`     | `web-product` | `web-product` | AI 하네스와 MCP 서버. 클라이언트, 스킬, 에이전트              |
| `generic`     | 없음          | `none`        | 맞는 팩이 없는 구성 요소. [범용 component](#범용-component)   |
| `infra`       | `generic`     | `tree`        | 네트워크, 서브넷, 클러스터, 워크로드, 방화벽                  |
| `data`        | `generic`     | `tree`        | 원천, 토픽, 처리 작업, 데이터셋, 리포트                       |
| `process`     | `generic`     | `tree`        | 조직, 역할, 양식, 업무 시스템                                 |
| `knowledge`   | `generic`     | `tree`        | 문서 묶음, 문서, 화면 문서. [knowledge 팩](#knowledge-팩)     |

드릴다운 전략은 팩마다 하나다. `web-product`는 전체에서 서비스, 기능영역, 화면으로 내려가는 지금 그림이고 `tree`는 parent 포함 관계로 레벨을 나눈다([tree 드릴다운](./drilldown.md#tree-드릴다운)). `none`은 평면 한 장이다. 팩을 섞으면 `web-product`, `tree`, `none` 순으로 앞선 것을 고른다 (`packs/index.ts`의 `vocabularyOf`). `generic`을 끌어와도 `tree` 팩의 전략이 덮이지 않는다.

### 범용 component

`generic` 팩의 kind는 `component` 하나다. 맞는 팩이 없을 때 무엇이든 이 kind로 그린다. 종류는 노드에 직접 적는다.

| 필드          | 뜻                                                                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `displayKind` | 칩에 그대로 찍히는 종류 이름 (예: 배치 잡, 결재 문서)                                                                                          |
| `renderClass` | 색과 아이콘을 고르는 분류. `actor`, `client`, `service`, `gateway`, `store`, `queue`, `external`, `infra`, `step`, `state`, `document` 중 하나 |

- `component`에는 두 필드가 다 있어야 한다. 하나라도 빠지면 `IR_PARSE_ERROR`다.
- `component`가 아닌 노드에는 두 필드를 쓸 수 없다. 팩 kind는 자기 색과 아이콘이 따로 있다.
- `component`는 parent를 가질 수 없다. parent 없는 `component`는 드릴다운 전체 레벨에 서고 그 사이 선은 묶지 않고 그대로 긋는다.
- 흐름 단계의 `refs`로 가리킬 수 있다.

엣지 kind는 셋이고 양 끝을 가리지 않는다.

| kind         | 뜻   |
| ------------ | ---- |
| `connects`   | 연결 |
| `sends`      | 보냄 |
| `depends_on` | 의존 |

같은 종류의 `component`를 여러 그림에서 반복해 쓰게 되면 팩을 따로 만드는 편이 낫다. 팩은 데이터만 더하면 되고 렌더러와 드릴다운 코드는 안 고친다 (`packs/types.ts`의 `VocabularyPack`).

### infra 팩

네트워크 안에 서브넷이, 그 안에 클러스터와 워크로드가 들어간다. 포함 관계가 깊어서 parent 나무로 한 단계씩 내려가며 본다.

이 팩의 kind는 모두 [인프라 구성 레벨](#인프라-구성-레벨)에도 선다. parent 나무 레벨은 그대로 두고 `provider`나 `region` 같은 필드를 적으면 벤더 박스로 한 장에 담은 레벨이 따로 붙는다.

| kind       | 칩       | 레인     | parent로 가리킬 수 있는 kind   |
| ---------- | -------- | -------- | ------------------------------ |
| `firewall` | 방화벽   | 경계     | `network`, `subnet`            |
| `network`  | 네트워크 | 네트워크 | 없음                           |
| `subnet`   | 서브넷   | 네트워크 | `network`                      |
| `cluster`  | 클러스터 | 실행     | `network`, `subnet`            |
| `workload` | 워크로드 | 실행     | `network`, `subnet`, `cluster` |

| 엣지 kind | 뜻        | from → to                            |
| --------- | --------- | ------------------------------------ |
| `peers`   | 피어링    | network → network                    |
| `allows`  | 통신 허용 | firewall → subnet, cluster, workload |

### data 팩

원천에서 토픽과 처리 작업을 지나 데이터셋에 쌓이고 리포트로 나간다. 파이프라인 안에 처리 작업이, 웨어하우스 안에 데이터셋이 들어간다.

| kind        | 칩         | 레인 | parent로 가리킬 수 있는 kind |
| ----------- | ---------- | ---- | ---------------------------- |
| `source`    | 원천       | 원천 | 없음                         |
| `topic`     | 토픽       | 통로 | 없음                         |
| `pipeline`  | 파이프라인 | 처리 | 없음                         |
| `job`       | 처리 작업  | 처리 | `pipeline`                   |
| `warehouse` | 웨어하우스 | 저장 | 없음                         |
| `dataset`   | 데이터셋   | 저장 | `warehouse`                  |
| `report`    | 리포트     | 활용 | 없음                         |

| 엣지 kind   | 뜻          | from → to           |
| ----------- | ----------- | ------------------- |
| `feeds`     | 데이터 공급 | 가리지 않는다       |
| `publishes` | 발행        | source, job → topic |

### process 팩

누가 어느 조직에 있고 어떤 시스템과 양식으로 일을 넘기는지 그린다. 순서가 중요한 업무 절차는 [도메인 흐름](./flows.md#도메인-흐름)으로 그린다. 이 팩은 그 흐름에 나오는 사람과 시스템이 어디 속하는지를 잡는다.

| kind       | 칩          | 레인   | parent로 가리킬 수 있는 kind |
| ---------- | ----------- | ------ | ---------------------------- |
| `org_unit` | 조직        | 사람   | `org_unit`                   |
| `role`     | 역할        | 사람   | `org_unit`                   |
| `form`     | 양식        | 양식   | 없음                         |
| `system`   | 업무 시스템 | 시스템 | 없음                         |

| 엣지 kind    | 뜻   | from → to                             |
| ------------ | ---- | ------------------------------------- |
| `hands_over` | 넘김 | org_unit, role → org_unit, role       |
| `approves`   | 승인 | org_unit, role → form                 |
| `records`    | 기록 | org_unit, role, system → form, system |

엣지 양 끝 규칙을 어기면 하네스 엣지와 같은 `INVALID_HARNESS_EDGE_ENDS`로 거부한다. 규칙을 팩의 `edgeKinds.ends` 한 곳에서 읽어서다.

### knowledge 팩

문서 레포를 지도로 그린다. 분류나 도메인 같은 묶음 안에 문서가, 디자인 영역 안에 화면 문서가 들어간다. 세션이 IR을 손으로 쓰지 않는다. [`scan_docs`](./mcp-tool.md#scan_docs)와 [`link_docs`](./mcp-tool.md#link_docs)가 이 팩으로 초안을 쓴다.

| kind            | 칩        | 레인      | parent로 가리킬 수 있는 kind |
| --------------- | --------- | --------- | ---------------------------- |
| `doc_group`     | 문서 묶음 | 묶음      | `doc_group`                  |
| `document`      | 문서      | 문서      | `doc_group`                  |
| `design_screen` | 화면 문서 | 화면 문서 | `doc_group`                  |

| 엣지 kind   | 뜻   | from → to                                     |
| ----------- | ---- | --------------------------------------------- |
| `describes` | 설명 | 지식 문서 → 기술 노드. 늘 점선이다            |
| `indexes`   | 안내 | document → document, design_screen, doc_group |

- 문서 노드는 파일 하나이고 label이 레포 기준 경로다. 그래서 재실행 병합 키가 경로를 따른다.
- 뷰는 둘이다. `knowledge`는 문서 지도만 그리고 `knowledge-link`는 기술 그림에 문서를 엮는다. `knowledge-link`에서 문서는 카드로 서지 않고 기술 카드의 배지와 서랍으로 보인다.

### 문서 묶음 레포

업무 절차나 조직처럼 코드가 없는 대상은 근거가 위키 문서와 사람 말뿐이다. 그런 출처는 `root` 없는 레포로 적는다.

```json
"repos": [{ "id": "wiki", "name": "acme-wiki" }]
```

- 노드의 `repo`는 이 별칭을 가리킨다.
- 이 레포를 가리키는 `code` 근거는 확인할 파일이 없어서 `CODE_EVIDENCE_IN_DOC_REPO`로 거부한다. 문서면 `doc` 근거로 적는다.
- 근거가 `doc`과 `user`뿐이라 선은 전부 점선이다.
- `packs`를 적었고 `web-product`가 빠진 IR은 제목을 따로 단다. 노드 없이 흐름만 있으면 "업무 흐름"이고 그 밖은 "구성 요소 연결"이다.

---

## 스택 카탈로그와 레이어 증거

`stack-catalog.ts`는 레포에서 자주 보이는 도구를 항목마다 하는 일, 언제 고르나, 대안과 함께 한글로 적은 표다. [Bento](https://github.com/lhz56/bento)의 카탈로그에서 골라 다시 썼고 고지는 레포 루트 `THIRD_PARTY_NOTICES`에 있다.

- 매처는 `npm:`, `pip:`, `go:`, `env:`, `file:` 다섯 종류다. `env:`는 환경 변수 이름의 앞부분을, `file:`은 경로 정규식을 본다. `matchStack()`이 매니페스트 의존성과 환경 변수 이름, 파일 목록을 받아 맞은 항목과 근거(매처, 출처 파일, 개발 의존성 여부)를 낸다.
- `judgeLayers()`는 증거가 있을 때만 `ui`와 `server` 레이어를 붙인다. 증거는 항목의 `layers`에 적힌 매처가 운영 의존성으로 걸렸거나 소스에서 import된 경우다. 개발 의존성과 테스트, 문서, 예제 파일의 import는 치지 않는다. 붙인 레이어마다 어떤 파일의 어떤 매처로 붙였는지 남긴다.
- `tool-card.ts`의 도구 카드는 세 칸 문구를 카탈로그 항목에서 그대로 가져온다.
- viewer는 매니페스트나 소스를 직접 읽지 않는다. 신호를 모아 넘기는 건 apps 층의 몫이다.
