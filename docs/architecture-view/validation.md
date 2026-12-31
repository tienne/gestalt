## 근거와 선 모양

근거는 다섯 종류다. 선 모양은 근거 종류로 정해진다.

| type   | location                                                                                                                 | 선   |
| ------ | ------------------------------------------------------------------------------------------------------------------------ | ---- |
| `code` | `<repoId>:<relPath>:<line>`. `repoId`는 `repos[].id`, `relPath`는 레포 루트 기준 상대 경로                               | 실선 |
| `spec` | OpenAPI, proto 같은 API 명세 안의 정의 위치                                                                              | 실선 |
| `doc`  | 문서 링크나 경로. `updatedAt`에 수정일                                                                                   | 점선 |
| `user` | 질문 id와 답한 날짜. 답 원문은 질문의 `answer`에 둔다                                                                    | 점선 |
| `live` | 조회로 찾은 리소스 종류 (예: `aws:cloudfront`). `command`에 실행한 명령, `observedAt`에 조회 시각(ISO 8601, 시간대 포함) | 점선 |

엣지에 `code`나 `spec` 근거가 하나라도 있으면 실선이고 없으면 점선이다. 서버는 IR에 적힌 `lineStyle`을 믿지 않고 근거로 다시 계산해 덮어쓴다. 사용자가 "그렇다"고 답한 연결도 점선이다. 코드로 확인했다는 뜻이 아니어서다.

`live`도 같은 이유로 점선이다. 조회 결과는 지금 클라우드가 그렇게 돼 있다는 사실이지 코드가 그렇게 만든다는 증거는 아니다. 인프라 코드 줄이 함께 있으면 실선이 된다.

하네스 IR에서는 SKILL.md와 AGENT.md 줄을 `code` 근거로 받는다. 세션이 실제로 읽고 따르는 지시문이라 코드와 같은 자리다. 다만 `skill`, `agent` 노드와 그 둘에서 나가는 엣지에서만이다. 그 밖의 노드나 엣지에 md 줄을 `code`로 달면 `MD_CODE_EVIDENCE`로 거부한다. README나 docs의 언급까지 실선이 되면 문서에 적힌 계획과 실제 동작이 그림에서 안 갈린다. 스킬 묶음 `feature`처럼 문서로만 확인한 것은 `doc` 근거로 단다. 웹 IR은 README 줄을 `code`로 써 온 결과가 있어 이 규칙을 걸지 않는다.

`live` 근거는 `command`와 `observedAt`이 둘 다 있어야 한다. 다른 종류의 근거는 두 필드를 쓸 수 없다. 어기면 `IR_PARSE_ERROR`다. `command`는 서버가 [CLI 명령 판정](./storage.md#cli-명령-판정)으로 다시 본다.

---

## 검증 규칙

`validate`와 `render`는 같은 검증을 탄다 (`packages/viewer/src/architecture/validator.ts`). 아래 쉰넷은 IR 전체를 거부한다.

| 에러 코드                            | 언제                                                                                                                                                                                                                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOLID_EDGE_WITHOUT_EVIDENCE`        | `lineStyle: "solid"`인데 `code`나 `spec` 근거가 없다. 근거가 0개인 실선도, `doc`, `user`, `live` 근거만 있는 실선도 여기 걸린다                                                                                                                                                                        |
| `CODE_EVIDENCE_NOT_FOUND`            | `code` 근거의 위치가 `<repoId>:<relPath>:<line>` 꼴이 아니거나, `repoId`가 `repos`에 없거나, 경로가 절대 경로이거나 레포 루트 밖을 가리키거나, 파일이 없거나, 줄 번호가 파일 범위 밖이다. 파일이 없는데 git 이력에 옮겨진 기록이 있으면 `movedTo`에 고쳐 쓸 위치(`<repoId>:<새 경로>:<line>`)를 싣는다 |
| `PRIVATE_EXCERPT_PRESENT`            | `visibility: "private"` 근거에 `excerpt`가 들어 있다. private `live` 근거면 조회 응답 원문을 넣었다는 문구가 따로 나온다                                                                                                                                                                               |
| `LIVE_COMMAND_NOT_READ_ONLY`         | `live` 근거의 `command`가 [CLI 명령 판정](./storage.md#cli-명령-판정)에서 `allow`가 아니다                                                                                                                                                                                                                         |
| `ACCOUNT_NOT_FOUND`                  | `account`가 가리키는 노드가 `nodes`에 없다. 비슷한 노드 id가 있으면 `suggestion`에 하나 싣는다                                                                                                                                                                                                         |
| `INVALID_ACCOUNT_KIND`               | `account`가 `cloud_account`가 아닌 노드를 가리킨다                                                                                                                                                                                                                                                     |
| `PLACED_IN_NOT_FOUND`                | `placedIn`이 가리키는 노드가 `nodes`에 없다. 비슷한 노드 id가 있으면 `suggestion`에 하나 싣는다                                                                                                                                                                                                        |
| `INVALID_PLACED_IN_KIND`             | `placedIn`이 `network`, `subnet`, `cluster`가 아닌 노드를 가리킨다                                                                                                                                                                                                                                     |
| `COLUMN_REFERENCE_NOT_FOUND`         | 컬럼 `references.table`이 `nodes`에 없거나, 대상 테이블이 `columns`를 적었는데 `references.column`이 그 안에 없다                                                                                                                                                                                      |
| `INVALID_COLUMN_REFERENCE_KIND`      | 컬럼 `references.table`이 `db_table`이 아닌 노드를 가리킨다                                                                                                                                                                                                                                            |
| `CLOUD_ID_IN_ID`                     | 노드나 엣지 id에 계정 ID 꼴(12자리 숫자)이 들었거나, `cdn` 노드 id에 CDN 배포 ID 꼴이 들었다                                                                                                                                                                                                           |
| `DANGLING_EDGE`                      | 엣지의 `from`이나 `to`가 `nodes`에 없다. 비슷한 노드 id가 있으면 `suggestion`에 하나 싣는다                                                                                                                                                                                                            |
| `PARENT_NOT_FOUND`                   | `parent`가 가리키는 노드가 `nodes`에 없다. 비슷한 노드 id가 있으면 `suggestion`에 하나 싣는다                                                                                                                                                                                                          |
| `PARENT_CYCLE`                       | `parent`를 따라가면 자기 자신으로 돌아온다                                                                                                                                                                                                                                                             |
| `INVALID_PARENT_KIND`                | [포함 관계](./ir.md#포함-관계) 규칙에 어긋난다. parent를 가질 수 없는 kind에 달았거나 담을 수 없는 kind를 가리킨다                                                                                                                                                                                            |
| `DUPLICATE_GROUP_ID`                 | `groups`에 같은 id가 둘 있다                                                                                                                                                                                                                                                                           |
| `GROUP_MEMBER_NOT_FOUND`             | `groups[].members`의 id가 `nodes`에 없다                                                                                                                                                                                                                                                               |
| `SERVES_SERVICE_WITH_APPS`           | `serves`가 `micro_app`이 달린 서비스를 가리킨다                                                                                                                                                                                                                                                        |
| `INVALID_LOADS_ENDS`                 | `loads`가 `micro_app → micro_app`, `client → service`, `app_module → agent` 중 어느 것도 아니다. 스킬에서 에이전트로 가는 선은 `loads`가 아니라 `spawns`다                                                                                                                                             |
| `INVALID_HARNESS_EDGE_ENDS`          | `spawns`가 스킬이나 에이전트에서 에이전트로 가지 않거나 `invokes`가 스킬끼리가 아니다. 스킬이나 에이전트의 `calls`가 `endpoint` 밖을 가리켜도 여기 걸린다. 다른 팩의 엣지가 [어휘 팩](./ir.md#어휘-팩)의 from → to 규칙을 어겨도 같은 코드다                                                                  |
| `INVALID_CALL_ACTIONS`               | 엣지 `actions`를 MCP 도구로 가는 `calls`가 아닌 엣지에 달았다                                                                                                                                                                                                                                          |
| `UNKNOWN_MCP_ACTION`                 | 엣지 `actions`에 도구 노드의 `actions`에 없는 값이 있다                                                                                                                                                                                                                                                |
| `MD_CODE_EVIDENCE`                   | 하네스 IR에서 `skill`, `agent` 노드와 그 둘에서 나가는 엣지 밖에 md 파일 줄을 `code` 근거로 달았다                                                                                                                                                                                                     |
| `FLOW_SERVICE_NOT_FOUND`             | 흐름에 `service`를 적었는데 `nodes`에 없거나 `service` 노드가 아니다                                                                                                                                                                                                                                   |
| `DUPLICATE_FLOW_ID`                  | 흐름, 단계, 전이 id가 흐름 전체에서 겹치거나 한 흐름 안에서 행위자 id가 겹친다                                                                                                                                                                                                                         |
| `FLOW_ACTOR_NOT_FOUND`               | 단계의 `actor`가 그 흐름의 `actors`에 없다                                                                                                                                                                                                                                                             |
| `FLOW_STEP_NOT_FOUND`                | 전이의 `from`이나 `to`가 그 흐름의 `steps`에 없다                                                                                                                                                                                                                                                      |
| `FLOW_REF_NOT_FOUND`                 | 단계의 `refs`가 `nodes`에 없다                                                                                                                                                                                                                                                                         |
| `INVALID_FLOW_REF_KIND`              | 단계의 `refs`가 `screen`, `endpoint`, `feature`, `micro_app`, `skill`, `agent`, `component`가 아닌 노드를 가리킨다                                                                                                                                                                                     |
| `SOLID_TRANSITION_WITHOUT_EVIDENCE`  | 전이가 `lineStyle: "solid"`인데 `code`나 `spec` 근거가 없다                                                                                                                                                                                                                                            |
| `DUPLICATE_STAGE_ID`                 | 구간 id가 겹친다                                                                                                                                                                                                                                                                                       |
| `STAGE_NODE_NOT_FOUND`               | 구간의 `nodes`가 `nodes`에 없다                                                                                                                                                                                                                                                                        |
| `STAGE_NODE_TWICE`                   | 한 노드가 두 구간의 `nodes`에 함께 올라 있다                                                                                                                                                                                                                                                           |
| `UNKNOWN_PACK`                       | `packs`에 없는 팩 id가 있다                                                                                                                                                                                                                                                                            |
| `KIND_NOT_IN_PACKS`                  | 노드나 엣지의 kind가 IR이 적은 팩(끌어온 팩 포함)에 없다                                                                                                                                                                                                                                               |
| `CODE_EVIDENCE_IN_DOC_REPO`          | `code` 근거가 `root` 없는 [문서 묶음 레포](./ir.md#문서-묶음-레포)를 가리킨다                                                                                                                                                                                                                                 |
| `DUPLICATE_PROJECTION_ID`            | 질문별 그림 id가 겹친다                                                                                                                                                                                                                                                                                |
| `DUPLICATE_MESSAGE_ID`               | 메시지 id가 겹친다. 질문별 그림을 넘어서도 겹치면 안 된다                                                                                                                                                                                                                                              |
| `PROJECTION_NODE_NOT_FOUND`          | `participants`, `sides[].nodes`, 메시지 `from`이나 `to`가 `nodes`에 없다. `participants`를 적었는데 메시지 끝이 거기 없어도 여기 걸린다                                                                                                                                                                |
| `PROJECTION_EDGE_NOT_FOUND`          | 메시지 `edge`가 `edges`에 없다                                                                                                                                                                                                                                                                         |
| `PROJECTION_EDGE_MISMATCH`           | 메시지 `edge`가 메시지의 두 끝을 잇는 엣지가 아니다                                                                                                                                                                                                                                                    |
| `PROJECTION_BLOCK_NOT_FOUND`         | 메시지 `block`이 그 그림의 `blocks`에 없다                                                                                                                                                                                                                                                             |
| `PROJECTION_BLOCK_SPLIT`             | 한 묶음의 메시지가 이어져 있지 않고 중간에 끊겼다가 다시 나온다                                                                                                                                                                                                                                        |
| `SOLID_MESSAGE_WITHOUT_EVIDENCE`     | 메시지가 실선인데 자기 근거와 가리킨 엣지 근거 어디에도 `code`나 `spec`이 없다                                                                                                                                                                                                                         |
| `PROJECTION_EMPTY`                   | `sequence`나 `dataflow` 그림에 메시지가 하나도 없다. `lifecycle` 그림이 가리킨 흐름에 `state`를 단 단계가 하나도 없거나 `blueprint` 그림이 가리킨 흐름에 갈림길 말고 단계가 하나도 없거나 `er` 그림의 `participants`가 비어 있어도 여기 걸린다                                                         |
| `PROJECTION_FLOW_NOT_FOUND`          | `lifecycle`이나 `blueprint` 그림의 `flow`가 `flows`에 없다                                                                                                                                                                                                                                             |
| `PROJECTION_SHAPE_FIELD`             | 모양에 안 맞는 필드를 썼다. [질문별 그림](./flows.md#질문별-그림)의 모양별 필드 표를 본다                                                                                                                                                                                                                        |
| `DUPLICATE_PHASE_ID`                 | 한 sequence 그림 안에서 구간 id가 겹친다                                                                                                                                                                                                                                                               |
| `PROJECTION_PHASE_MESSAGE_NOT_FOUND` | 구간 `from`이나 `to`가 그 그림의 `messages`에 없다                                                                                                                                                                                                                                                     |
| `PROJECTION_PHASE_REVERSED`          | 구간 `from`이 `to`보다 뒤 메시지다                                                                                                                                                                                                                                                                     |
| `PROJECTION_PHASE_OVERLAP`           | 구간이 앞 구간과 겹친다. 구간 배열이 메시지 순서를 안 따라도 여기 걸린다                                                                                                                                                                                                                               |
| `PROJECTION_PHASE_GAP`               | 첫 구간이 첫 메시지에서 시작하지 않거나, 구간 사이에 어느 구간에도 안 든 메시지가 있거나, 마지막 구간이 마지막 메시지에서 끝나지 않는다                                                                                                                                                                |
| `INVALID_DESCRIBES_FROM`             | `describes` 엣지가 `document`나 `design_screen`이 아닌 노드에서 나간다                                                                                                                                                                                                                                 |
| `SOLID_DESCRIBES`                    | `describes` 엣지가 실선이다. 문서가 가리킨 연결은 파일이 있어도 점선이다                                                                                                                                                                                                                               |

`checkFiles: false`를 넘기면 `CODE_EVIDENCE_NOT_FOUND`의 파일 존재와 줄 범위 확인을 건너뛴다. 기본값은 `true`다.

`suggestion`은 늘 하나다. 못 찾은 id와 글자 차이(대소문자 무시, 이웃 글자 자리바꿈은 한 번으로 셈)가 id 길이의 3분의 1 이내(최소 1, 최대 3)인 노드 id 가운데 가장 가까운 것이고 거리가 같으면 `nodes`에서 앞에 있는 것이다. 가까운 게 없으면 키 자체가 안 온다. 후보를 여럿 보이면 세션이 그중 하나를 확인 없이 고르기 쉬워서 하나만 싣는다 (`packages/viewer/src/architecture/did-you-mean.ts`).

`movedTo`는 render와 validate가 지난 실행 IR의 `repos[].head` 이후 git 이력에서 rename을 찾아 채운다. head가 없는 레포는 최근 커밋 200개를 본다. 스테이징한 rename도 넣고 a→b→c처럼 여러 번 옮긴 파일은 마지막 경로를 준다. 옮긴 경로의 파일이 지금 없거나 레포 밖이면 후보에서 뺀다. 줄 번호는 그대로 옮겨 적으므로 세션이 그 줄을 다시 확인한다. 에러는 그대로 거부이고 세션이 후보를 보고 근거 위치를 고쳐 다시 낸다.

거부하지 않고 알리기만 하는 경고도 있다. 성공 응답의 `warnings`에 실리고 render를 막지 않는다. 경고가 없으면 키 자체가 안 온다.

| 경고 코드                        | 언제                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_DESCRIPTION_MISSING`       | 그리는 노드 중 `description`이 없거나 공백뿐이다. 해당 노드 id를 정렬해 `nodeIds`에 모은다. 경고는 이 코드 하나로 한 번만 온다                                                                                                                                                                                                                                                                                                                                                                            |
| `NODE_TITLE_PATHLIKE`            | 그리는 노드 중 카드 제목(`displayName`, 없으면 `label`)이 경로나 파일 이름 꼴이다. 앞뒤 공백을 걷은 제목에 공백과 한글이 없고 아래 셋 중 하나면 경로로 본다. 슬래시나 역슬래시가 있다. `sqlite:.gestalt/events.db`처럼 소문자 scheme 뒤에 콜론과 경로가 온다. 정해 둔 확장자(`ts`, `json`, `md`, `db`, `yml` 등)로 끝난다. `Next.js`처럼 대문자로 시작하는 `이름.js`는 프레임워크 이름이라 뺀다 (`isPathlikeTitle`). `endpoint` 노드는 보지 않는다. 걸린 노드 id를 정렬해 `nodeIds`에 모으고 한 건만 온다 |
| `DISPLAY_NAME_LANGUAGE`          | 그리는 노드 가운데 `description`이 있는 노드의 절반 넘게 설명에 한글이 들어 있는데 `displayName`에 한글이 한 글자도 없는 노드가 있다. `displayName`이 없거나 공백뿐인 노드는 보지 않는다. 걸린 노드 id를 정렬해 `nodeIds`에 모으고 한 건만 온다. 옮기면 안 되는 고유명사면 경고를 그대로 둬도 된다                                                                                                                                                                                                        |
| `LEVEL_SUMMARY_MISSING`          | 드릴다운으로 그리는데 요약이 없거나 공백뿐인 레벨이 있다. 전체 레벨은 IR 최상위 `summary`, 나머지는 그 레벨을 여는 노드의 `summary`를 본다. 흐름, 질문, 인프라 구성 레벨은 보지 않는다. 레벨 id를 `levelIds`에, 여는 노드 id를 `nodeIds`에 모아 한 건만 온다. 평면 그림에는 안 온다. [레벨](./drilldown.md#레벨)에 있다                                                                                                                                                                                                 |
| `FLOW_STEP_DESCRIPTION_MISSING`  | 그리는 흐름의 그리는 단계 중 `description`이 없거나 공백뿐인 단계가 있다. 흐름마다 한 건씩 흐름 id 순으로 오고 `flowId`와 걸린 단계 id를 모은 `stepIds`가 붙는다. 단계 서랍에 거기서 하는 일이 안 나온다                                                                                                                                                                                                                                                                                                  |
| `LIFECYCLE_OVER_BUDGET`          | `lifecycle` 그림 하나가 한 장에 읽히는 양을 넘는다. 그림마다 하나씩 오고 `subjectId`는 그림 id, `counts`는 띠별 상태 수와 전이 수다. 기준은 [상태 흐름](./flows.md#상태-흐름)에 있다                                                                                                                                                                                                                                                                                                                                |
| `BLUEPRINT_OVER_BUDGET`          | `blueprint` 그림 하나의 단계 열이 6을 넘는다. 그림마다 하나씩 오고 `subjectId`는 그림 id, `counts.stages`는 열 수다. 기준은 [서비스 블루프린트](./flows.md#서비스-블루프린트)에 있다                                                                                                                                                                                                                                                                                                                                |
| `ER_OVER_BUDGET`                 | `er` 그림 하나가 테이블 5개, 한 테이블의 컬럼 8개, 외래 키 선 6개 중 하나를 넘는다. 그림마다 하나씩 오고 `subjectId`는 그림 id, `counts`는 테이블 수와 가장 긴 테이블의 컬럼 수, 선 수다. 기준은 [테이블 관계](./flows.md#테이블-관계)에 있다                                                                                                                                                                                                                                                                       |
| `INFRA_PLACEMENT_CONFLICT`       | 노드에 적은 `provider`나 `region`이 `placedIn`, `parent`, `account`에서 물려받을 값과 다르다. 필드마다 하나씩 오고 `field`는 `provider`나 `region`, `nodeIds`는 걸린 노드 id다. 그림은 노드에 적은 값을 따른다. [인프라 구성 레벨](./ir.md#인프라-구성-레벨)에서 설명한다                                                                                                                                                                                                                                        |
| `DELTA_OVER_BUDGET`              | 구조 변경 그림이 바뀐 곳 주변으로 좁혀도 구성 요소 8개, 관계 10개, 변경 목록 8줄 중 하나를 넘는다. render에서만 오고 `subjectId`는 view, `counts`는 그린 구성 요소 수와 관계 수, 변경 목록 줄 수다                                                                                                                                                                                                                                                                                                        |
| `CODE_EVIDENCE_EXCERPT_MISMATCH` | public `code` 근거에 적은 `excerpt`가 그 줄 내용과 다르다. 코드가 바뀌어 줄이 밀렸을 때 난다. 앞뒤 공백을 걷고 줄이 excerpt로 시작하면 맞은 것으로 본다. 근거마다 하나씩 오고 근거의 주인 id와 `evidenceIndex`가 붙는다. `candidates`에는 위아래 200줄 안에서 excerpt와 맞는 줄 번호가 가까운 순으로 최대 3개 실린다. 못 찾았으면 비어 있다. 재실행 때 이 경고가 나오면 후보 줄로 고친다                                                                                                                  |
| `SECRET_MASKED`                  | render가 LLM 글자 칸에서 비밀값을 가렸다. 가린 자리마다 하나씩 오고 주인 id(`nodeId`, `edgeId`, `flowId`, `projectionId`, `questionId` 등)와 `field` 경로만 붙는다. 값은 싣지 않는다. render에서만 온다. [비밀값 가림](#비밀값-가림)에 있다                                                                                                                                                                                                                                                               |
| `IGNORED_FILE_TRACKED`           | 퍼블릭 레포인데 `.gitignore`가 막을 산출물을 git이 이미 추적한다. 파일이 여럿이어도 한 건이고 `paths`에 경로를 모은다. render에서만 오고 `git rm --cached`는 안내만 한다. [커밋 정책](#커밋-정책)에 있다                                                                                                                                                                                                                                                                                                  |
| `LABEL_CHANGED_ID_LOST`          | 지난 실행에서 설명이나 요약, 답 달린 질문이 있던 노드가 이번 IR의 어느 노드와도 짝이 안 났는데 같은 `kind`와 `repo`의 짝 없는 노드가 있다. label과 id를 함께 바꿨는데 code 근거 파일로도 하나로 못 좁힌 경우다. `previousId`, `previousLabel`, `kind`, `repo`, `candidates`가 붙는다. render에서만 온다. [재실행과 노드 id](./storage.md#재실행과-노드-id)에 있다                                                                                                                                                     |
| `MERGE_KEY_DUPLICATE`            | 이번 IR에 같은 병합 키(kind, repo, 정규화한 label)를 쓰는 노드가 둘 이상이고 지난 실행에 그 키가 있다. 첫 노드만 지난 id를 받아서 순서만 바뀌어도 id가 뒤바뀐다. `key`와 `nodeIds`가 붙는다. render에서만 온다                                                                                                                                                                                                                                                                                            |
| `FLOW_DROPPED`                   | 이번 IR에 없는 지난 흐름을 이어 싣지 못해 사라졌다. `reason`은 가리키던 노드가 없어진 `node_gone`, 노드를 하나도 안 가리킨 `no_refs`, 단계나 전이의 `code` 근거 파일이 없거나 줄이 범위 밖인 `evidence_stale`, 이번 흐름과 단계나 전이 id가 겹친 `id_conflict` 중 하나다. `flowId`와 `missingNodeIds`가 붙는다. render에서만 온다                                                                                                                                                                         |
| `PROJECTION_DROPPED`             | 이번 IR에 없는 지난 질문별 그림(투영)을 근거가 낡아 이어 싣지 못했다. `reason`은 메시지의 `code` 근거 파일이 없거나 줄이 범위 밖인 `evidence_stale` 하나다. `projectionId`가 붙고 message에는 투영 title을 싣지 않는다. 아직 필요한 그림이면 근거를 다시 찾아 이번 IR에 적는다. render에서만 온다                                                                                                                                                                                                         |

설명이 비면 카드에 설명 줄이 안 붙고 서랍에서도 그 노드가 무엇인지 안 나온다. 그래도 거부하지 않는 건 설명이 없다고 그림이 틀리지는 않아서다. 공백뿐인 설명을 없는 것으로 치는 판정은 레이아웃 높이와 같다 (`packages/viewer/src/architecture/types.ts`의 `hasCardDescription`).

`NODE_TITLE_PATHLIKE`, `DISPLAY_NAME_LANGUAGE`, `LEVEL_SUMMARY_MISSING`, `FLOW_STEP_DESCRIPTION_MISSING` 넷은 작성 품질 경고다. 근거와 선은 맞아도 읽는 사람이 카드 제목이나 레벨, 단계를 못 읽는 자리를 짚는다. 같은 이유로 거부하지 않는다. 요약과 단계 설명의 공백 판정도 `hasCardDescription`을 쓴다.

근거 없는 실선을 미해결로 조용히 돌리지 않고 거부하는 이유가 있다. 실선은 확인했다는 주장이라, 근거 없이 나온 실선 하나가 그림 전체를 못 믿게 만든다.

반대로 아래 경우는 에러가 아니다. 그리기 대상에서 빠지고 미해결 질문이 자동으로 생긴다 (`autoUnresolved`).

- 근거가 0개인 점선 엣지. 질문 id는 `auto:edge:<엣지 id>`다.
- 근거가 0개인 노드. 질문 id는 `auto:node:<노드 id>`다.
- 근거가 있어도 양 끝 노드 중 하나가 그리기 대상에서 빠진 엣지. 이 엣지에는 질문을 따로 만들지 않는다.
- `platforms`에 적었는데 근거가 없는 플랫폼. 질문 id는 `auto:platform:<노드 id>:<플랫폼>`이다. 웹은 그려지는 버킷이 `serves`로 서빙하면 묻지 않는다.
- 근거가 0개인 흐름 단계. 질문 id는 `auto:step:<단계 id>`다.
- 근거가 0개인 흐름 전이. 질문 id는 `auto:transition:<전이 id>`다. 근거가 있어도 양 끝 단계 중 하나가 빠지면 그리지 않는다.
- 자기 근거도 가리킨 엣지 근거도 없는 질문별 그림 메시지. 질문 id는 `auto:message:<메시지 id>`다. 근거가 있어도 양 끝 노드 중 하나가 빠지면 그리지 않는다.
- 근거가 0개인 외래 키 컬럼. 질문 id는 `auto:fk:<테이블 id>:<컬럼 이름>`이고 `subject.nodeId`는 그 테이블이다. er 그림이 없어도 그려지는 테이블이면 묻는다.
- 앱이 둘 이상인 서비스에 호스트가 정확히 하나가 아닐 때. 질문 id는 `auto:entry:<서비스 id>`다. 호스트가 없으면 진입 앱을 묻고 여럿이면 그 후보 이름을 함께 보이며 `remotes` 설정이 어느 앱에 있는지 묻는다.

그리기 대상은 그대로 두고 질문만 더하는 경우도 있다. 사람이 하는 단계인데 들어오고 나가는 전이가 하나씩이고 나가는 전이가 다른 길로도 닿는 단계로 합류하면 그 단계는 두 상태를 잇기만 하는 동작일 수 있다. 상태 값이 없거나 앞 단계로 되돌아가면 `auto:as-transition:<단계 id>` 질문을 만들어 전이로 적을지 묻는다. 정정이나 되돌리기, 결제처럼 끼어드는 동작이 여기 걸린다. 들어온 단계로 바로 돌아가는 단계는 그 단계를 되돌린 것이라 묻지 않는다. 갈림길(`kind: "decision"`)도 묻지 않는다. 길을 가르는 자리라서 전이 하나로 줄일 수 없다. 세션이 그 단계에 다른 질문을 달았어도 이 질문은 따로 선다.

나가는 전이가 없는 단계도 묻는다. 착석이나 취소처럼 흐름이 끝나는 단계는 `terminal: true`를 달아 뺀다. 표시가 없는 단계에는 `auto:dead-end:<단계 id>` 질문을 만들어 다음에 어디로 가는지 묻는다. 미루기처럼 줄로 돌아가는 단계가 선을 빠뜨리면 그림만 봐서는 흐름이 거기서 끝난 것처럼 읽혀서다. 이 질문도 id로 겹침을 본다.

그리는 갈림길은 두 가지를 더 묻는다. 나가는 전이가 하나뿐이면 `auto:branch:<단계 id>` 질문을 만들어 다른 조건일 때 어디로 가는지 묻는다. 길이 하나면 갈림길이라 부를 까닭이 없어서다. 나가는 전이가 아예 없으면 이 질문 대신 위 `auto:dead-end`가 선다. 나가는 전이 가운데 `condition`도 `label`도 없는 것에는 `auto:condition:<전이 id>` 질문을 만들어 어떤 조건일 때 그 길로 가는지 묻는다. 근거가 없는 전이는 `auto:transition`이 먼저 묻기 때문에 이 질문을 만들지 않는다. 둘 다 id로 겹침을 본다.

자동 질문은 노드를 `displayName`(없으면 label)으로 부른다. 문장은 아래 꼴이다.

- 노드: `"X"가 어디에 정의돼 있는지 못 찾았어요. 위치를 알려주실 수 있나요?`
- 엣지: `"A"에서 "B"로 가는 연결을 코드나 문서에서 확인하지 못했어요. 실제로 이어져 있나요?`
- 길이 하나뿐인 갈림길: `"X"에서 갈리는 길이 하나뿐이에요. 다른 조건일 때는 어디로 가나요?`
- 조건 없는 갈림길 전이: `"X"에서 "Y"로 가는 길은 어떤 조건일 때인가요?`

같은 대상을 묻는 질문이 IR의 `unresolved`에 이미 있으면 자동 질문을 또 만들지 않는다.

이 밖에 `prepareIr`가 앞에서 거르는 에러가 넷 있다. `ir`이나 액션별 필수 입력이 빠지면 `MISSING_INPUT`, 스키마 위반이면 `IR_PARSE_ERROR`, `view` 인자와 `ir.view`가 다르면 `VIEW_MISMATCH`다. validate와 render에 넘긴 IR에 스키마에 없는 칸이 있으면 `UNKNOWN_FIELD`다. 칸마다 하나씩 오고 `path`에 입력 JSON 경로(`nodes[2].discription` 꼴), `suggestion`에 그 자리에서 쓸 수 있는 칸 이름 중 가장 가까운 하나가 붙는다. 예전에는 모르는 칸을 조용히 버려서 `discription`처럼 오타 난 설명이 에러 없이 사라졌다. 저장된 IR을 다시 읽는 자리(`status`, 지난 실행 IR 읽기, `merge`, 문서 액션)는 예전 IR이 막히지 않게 그대로 모르는 칸을 버린다.

실패 응답은 모두 같은 꼴이다.

```json
{
  "ok": false,
  "errors": [{ "code": "SOLID_EDGE_WITHOUT_EVIDENCE", "message": "...", "edgeId": "c-1" }]
}
```

`errors[]` 항목에는 해당하면 `nodeId`, `edgeId`, `flowId`, `stepId`, `transitionId`, `projectionId`, `messageId`, `phaseId`, `evidenceIndex`, `path`, `suggestion`, `movedTo`가 붙는다.

---

## 공개 범위와 shared 렌더

근거와 맥락 소스마다 `visibility`가 붙는다.

| 출처                                                                                 | visibility | excerpt     |
| ------------------------------------------------------------------------------------ | ---------- | ----------- |
| 레포에 커밋된 파일 (코드, `CLAUDE.md`, `AGENTS.md`, `docs/`, `.gestalt/memory.json`) | `public`   | 실어도 된다 |
| 홈 아래 파일 (`~/.claude/CLAUDE.md`, `~/.claude/projects/*/memory/`)                 | `private`  | 금지        |
| KB 검색 결과, MCP 도구 응답, 스킬 조회 결과                                          | `private`  | 금지        |
| 사용자 답                                                                            | `private`  | 금지        |
| 클라우드 조회 결과 (`live`)                                                          | `private`  | 금지        |

private 근거의 원문은 세 겹으로 막는다.

1. `validate`가 private 근거의 `excerpt`를 `PRIVATE_EXCERPT_PRESENT`로 거부한다.
2. 저장하는 IR에서 private 근거의 `excerpt`를 지운다 (`stripPrivateExcerpts`).
3. 공유용 HTML(`.shared.html`)은 private 근거의 `location`까지 빼고 `type`과 `visibility`만 남긴다 (`redactForSharing`). 패널에는 출처 종류만 보인다.

`live` 근거는 `public`으로 적었어도 공유본에서 `type`, `visibility`, `observedAt`만 남는다. 명령과 리소스 위치에 계정 ID나 리소스 이름이 들어가기 때문이다. 공유본은 노드 이름(`label`, `displayName`, `description`, `summary`)과 IR 최상위 `summary`와 `note`, 흐름의 제목, 행위자, 단계 글자, 전이의 누른 것(`trigger`)과 조건(`condition`), 메모(`label`), 질문 문장, 레벨 제목과 요약, 상태 이름, 구간 이름, 제품 그룹 이름에 든 계정 ID도 가린다. `db_table` 노드는 컬럼 이름과 타입, 외래 키 대상 컬럼, `onDelete`에 든 계정 ID도 가린다. `cdn` 노드는 CDN 배포 ID도 가린다. 인프라 노드의 `region`에 든 계정 ID도 가린다. [인프라 구성 레벨](./ir.md#인프라-구성-레벨)의 박스 라벨 가운데 노드가 아닌 것(리전 이름, 계정 노드가 없을 때의 기본 Cloud 라벨)과 박스 id(`data-box-id`)도 같은 규칙으로 가린다. 노드인 박스의 라벨과 타일 이름, `aria-label`, `title`은 이미 가린 노드 이름에서 꺼낸다. 자동 질문도 공유본에 싣고 질문 문장은 같은 규칙으로 가린다.

지식 문서 그림(`knowledge`, `knowledge-link`)의 공유본은 문서 정보도 줄인다 (`maskDocInfo`).

- 문서 제목(`displayName`)과 경로(`label`, `doc.path`)는 남긴다.
- 본문에서 온 글자는 뺀다. 절 제목, 구멍 설명과 담당, 화면 이름과 썸네일이 여기 든다. 남는 건 숫자와 날짜, 참거짓뿐이다.
- 질문 안내 표의 키워드는 `(공유본이라 가림)` 하나로 바꾼다. 안내가 어느 문서를 가리키는지는 남는다.
- 문서 노드 자기 근거는 `private`이라 위치가 빠지고 `type`과 `visibility`만 남는다.
- `describes` 선이 가리킨 파일 경로는 문서 밖 레포의 경로라 가린다. 확인 여부와 커밋 날짜만 남는다.
- 노드의 CODEOWNERS 담당도 빠진다. 그래서 공유본에는 "담당 없음" 배지가 안 붙는다.

두 HTML 모두 페이지가 쓰는 필드만 싣는다. `repos`는 `id`와 `name`만 들어가고 `root`와 `remote`는 빠진다. `sourcesUsed`도 HTML에 들어가지 않는다. 그래서 로컬 경로나 사용한 도구 이름이 공유본으로 새지 않는다.

> ⚠️ 다른 사람에게 넘길 때는 `.shared.html`만 넘긴다. `.html`은 private 근거의 위치가 그대로 보이는 본인용이다.

### 비밀값 가림

LLM이 쓴 글자에 API 키나 비밀번호가 섞여 들어와도 네 산출물(본인용 HTML, 저장 IR JSON, 공유본 `.shared.html`, 구조 변경 그림 HTML)에 원문이 남지 않게 render가 가린다 (`packages/viewer/src/architecture/secret-mask.ts`). 대상은 public 근거의 `excerpt`와 code가 아닌 근거의 `location`, 노드의 `label`, `displayName`, `description`, `summary`부터 흐름과 질문별 그림, 질문 문장, IR 최상위 `summary`와 `note`까지 LLM이 채운 글자 칸 전부다. 첫 render는 근거 `excerpt`를 코드 줄과 맞춰 보는 검증이 끝난 뒤에 가린다. 저장 IR에서 다시 들어온 가린 `excerpt`는 `[비밀값]` 앞부분만 코드 줄과 맞춘다. 가린 자리 앞에 남은 글자가 없으면 줄 범위만 본다.

가리는 규칙은 여덟 겹이다.

1. 서비스가 정한 꼴이 뚜렷한 키 (GitHub, GitLab, Slack, AWS, Google, Stripe, OpenAI, Anthropic, npm, Hugging Face, SendGrid 등)
2. `-----BEGIN ... PRIVATE KEY-----`부터 `END`까지. `END`가 없으면 글 끝까지 가린다
3. JWT, 그리고 DB 접속 주소(`postgres://user:비밀번호@host`)의 비밀번호. 사용자와 호스트는 남긴다
4. `password`, `apiKey`, `client_secret`, `token`처럼 비밀 같은 이름에 대입한 따옴표 값
5. URL 쿼리와 fragment에서 키가 비밀 같은 이름이거나 `sig`, `signature`, `X-Amz-Signature`, `X-Amz-Credential`, `code`, `key`인 값. 키는 남기고 값만 가린다
6. 비밀 같은 이름에 따옴표 없이 대입한 값(`password=...`, `export API_KEY=...`, `TOKEN := ...`). `:` 뒤 값은 숫자와 글자가 섞였거나 무작위 글자처럼 보일 때만 가린다. `auth: Keycloak`, `Authorization: Bearer`, `token: AccessToken`, `apiKey: z.string()` 같은 산문과 타입 선언은 그대로 둔다. 바깥 이름이 비밀 이름이 아니어도 값 안에 든 대입(`Environment=DB_PASSWORD=...`, `cfg=f(password=...)`)은 따로 보고 가린다. 명령행 인자(`--password=...`)도 같다
7. 이름이 없어도 따옴표 안에 든 무작위 긴 글자
8. 산문 속 따옴표 없는 글자 중 대소문자와 숫자가 고루 섞인 생성 키 꼴

놓치는 쪽보다 멀쩡한 값을 가리는 쪽을 택한다. 그래도 아래는 비밀이 아니라서 놔둔다. 환경변수와 템플릿 참조(`process.env.API_KEY`, `${API_TOKEN}`, `env(...)`), `changeme`나 `여기에-키-입력` 같은 안내 문구, 웹 페이지에 박으라고 만든 공개 키(`pk_live_`, `pk_test_` 등), 일반 URL과 비밀번호 없는 접속 주소, 프로젝트 파일 경로, UUID와 커밋 해시, ULID, CamelCase 식별자, 알파벳을 차례로 늘어놓은 지어낸 키가 여기 든다. 코드 근거의 `token = getToken()`이나 `token = this.token`처럼 함수 호출과 멤버 참조를 대입한 줄도 값이 아니라서 놔둔다. 다만 이름이 비밀번호 꼴이고 값에 숫자가 있으면 호출로 보지 않고 가리는 경우가 있다. 이름이 .env 대문자 꼴이거나 값이 대문자로 시작하거나 값의 첫 괄호 앞에 숫자가 있을 때다(`password=Hunter(2)`, `DB_PASSWORD=Summer(2024)`). code 근거의 `location`(`<repoId>:<경로>:<줄>`)은 가리지 않고 문서 근거 URL의 `#절` 앵커도 남긴다.

가린 자리는 고정 표식 `[비밀값]`으로 바꾼다. 표식은 어느 규칙에도 안 걸려서 두 번 가려도 결과가 같다. 저장 IR은 디스크에 쓸 때 한 번 더 가린다. 공유본은 `redactForSharing`이 private 근거 축약과 계정 ID 가림을 마친 뒤 다시 가린다. 그래서 가림 이전에 저장한 IR을 다시 그려도 표식이 겹치지 않는다.

가린 자리마다 render 응답에 `SECRET_MASKED` 경고가 한 건씩 온다. 같은 자리는 한 번만 싣는다. 경고에는 위치(`nodeId`나 `edgeId`, `flowId`, `projectionId`, `questionId` 같은 주인 id와 `field` 경로)만 들어가고 값이나 값의 일부는 안 들어간다. 경고 문구에 노드 이름이 섞이는 다른 경고도 같은 규칙으로 문구를 가린다.

### 콘텐츠 보안 정책(CSP)

두 HTML 모두 `<meta http-equiv="Content-Security-Policy">`를 싣는다. 인라인 `<script>`와 `<style>` 본문마다 sha256 해시를 뽑아 허용 목록에 넣으므로 render가 쓴 스크립트 말고는 돌지 않는다. 같은 IR이면 해시도 같아서 렌더 바이트는 그대로 결정적이다. 인라인 이벤트 핸들러(`onclick=` 등)는 쓰지 않는다.

| 지시어                                      | 본인용                  | 공유본            |
| ------------------------------------------- | ----------------------- | ----------------- |
| `default-src`                               | `'none'`                | `'none'`          |
| `script-src`, `style-src`, `style-src-elem` | 본문 해시               | 본문 해시         |
| `style-src-attr`                            | `'unsafe-inline'`       | `'unsafe-inline'` |
| `img-src`                                   | `data:`                 | `data:`           |
| `base-uri`, `form-action`                   | `'none'`                | `'none'`          |
| `connect-src`                               | `http://127.0.0.1:7894` | `'none'`          |

공유본은 `connect-src 'none'`을 직접 적어 어디로도 요청을 못 보내게 한다. 본인용은 [라이브 Ask](./flows.md#라이브-ask) 서버 주소 한 줄만 연다. 디스크에 쓰는 HTML에는 기본 포트 7894가 들어가고 서버가 다른 포트로 떴으면 내줄 때 그 포트로 바꿔 끼운다. file://로 연 본인용 HTML은 출처가 달라서 이 줄이 있어도 요청이 안 나간다. `style-src-attr 'unsafe-inline'`은 레이아웃 좌표를 `style` 속성으로 넣기 때문에 남긴다. Safari 15.4나 Firefox 108보다 오래된 브라우저는 `style-src-attr`를 몰라 `style-src`의 해시 규칙만 보므로 `style` 속성이 막혀 배치가 깨질 수 있다.

데이터 블록(`<script type="application/json">`)에 IR을 실을 때는 `<`, `>`, `&`와 줄 구분 문자(U+2028, U+2029)를 `\u` 이스케이프로 바꾼다. 그래서 글자 칸에 `</script>`나 `<!--`가 들어와도 블록이 일찍 닫히지 않는다. 페이지 스크립트는 글자를 `textContent`로만 넣고 `innerHTML`을 쓰지 않는다. 글자 방향을 뒤집는 bidi 제어 문자는 보이는 표식으로 바꿔 그린다.

### 커밋 정책

render는 그릴 때마다 레포 공개 여부를 보고 `.gestalt/architecture/.gitignore`를 맞춘다. 공개 여부는 이 순서로 정한다.

1. `git remote get-url origin`으로 원격 주소를 읽는다. 원격이 없으면 퍼블릭으로 본다.
2. GitHub 주소가 아니면 퍼블릭으로 본다.
3. `gh repo view <owner/repo> --json visibility`로 묻는다 (타임아웃 5초). `PRIVATE`면 프라이빗, `PUBLIC`이면 퍼블릭이다. 엔터프라이즈 조직 안에서만 보이는 `INTERNAL`은 조직 밖에 안 보이니 프라이빗으로 본다.
4. gh가 없거나 실패했거나 응답을 못 읽었으면 퍼블릭으로 본다.

애매하면 퍼블릭으로 보는 이유는 본인용 산출물이 공개 레포에 올라가는 쪽이 더 큰 사고라서다. 공개 여부를 못 읽어도 render는 막히지 않는다.

| 공개 여부 | `.gitignore`가 막는 파일                                                                                                                       | 커밋할 수 있는 파일                              |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 퍼블릭    | 본인용 HTML(`*.html`), 저장 IR(`*.json`), 질문별 그림(`views/`), 본인용 구조 변경 그림, 쓰다 남은 임시 파일(`*.tmp`), 격리 파일(`*.corrupt-*`) | `<그림>.shared.html`, `<그림>.delta.shared.html` |
| 프라이빗  | 없음                                                                                                                                           | 전부                                             |

임시 파일은 산출물을 원자적으로 쓰려고 잠깐 만드는 `<파일>.<pid>.<uuid>.tmp`다. 이름에 `.shared.html`이 들어 있어도 끝이 `.tmp`라 예외에 안 걸리고 무시된다. 격리 파일은 스키마가 안 맞아 옮겨 둔 저장 IR이라 가림 이전 원문일 수 있다. 막을 꼴을 나열하는 이유는 허용 목록(`*` 뒤에 예외)으로 쓰면 관리 구역이 든 `.gitignore` 자신까지 무시되어서다.

render가 쓰는 줄은 `# >>> gestalt architecture`와 `# <<< gestalt architecture` 표식 사이의 관리 구역에만 있다. 사람이 그 밖에 적은 줄은 건드리지 않는다. 프라이빗이 되면 관리 구역만 걷어내고 관리 구역만 있던 파일은 지운다.

퍼블릭인데 막을 파일을 git이 이미 추적하고 있으면 `IGNORED_FILE_TRACKED` 경고가 한 건 온다. 파일이 여럿이어도 한 건이고 `paths`에 레포 루트 기준 경로를 모은다. 문구에는 `git rm --cached -- <경로>` 명령을 안내만 한다. 서버는 이 명령을 실행하지 않으므로 다음 커밋에서 뺄지는 사람이 정한다. 프라이빗이던 레포가 퍼블릭으로 바뀐 경우도 다음 render 때 `.gitignore`를 갱신하고 이 경고를 내는 데까지만 한다. 이미 커밋된 이력은 손대지 않는다.

---

## 결정적 렌더

같은 IR을 넣으면 같은 바이트의 HTML이 나온다. 그림을 커밋하거나 diff로 비교할 수 있게 하려는 것이다.

- **좌표는 서버가 계산한다.** elkjs의 `layered` 알고리즘을 쓰고 방향은 오른쪽, `randomSeed`는 `1`로 고정한다. 노드 크기는 실제 폰트 측정 대신 글자 수로 잰다(한글 같은 전각 문자는 두 칸). 실행 환경의 폰트에 결과가 흔들리지 않게 하려는 것이다.
- **입력 순서를 지운다.** 노드와 엣지는 id로 정렬한 뒤 ELK에 넘기고 결과도 다시 id로 정렬한다. 정렬은 로캘을 타지 않는 코드 유닛 비교다. 좌표는 소수 둘째 자리에서 반올림한다.
- **JSON도 키를 정렬해 싣는다.** HTML 안의 IR 데이터는 키 순서를 고정해 직렬화한다.
- **외부 스크립트가 없다.** SVG와 패널 스크립트, 스타일이 HTML 한 파일 안에 다 들어 있다. 오프라인에서도 열린다.
- **시각을 새로 찍지 않는다.** HTML에 나오는 시각은 IR의 `generatedAt`뿐이다.

예외가 하나 있다. [인프라 구성 레벨](./ir.md#인프라-구성-레벨)이 있으면 같은 IR이어도 [아이콘 캐시](./ir.md#아이콘-캐시) 상태에 따라 HTML이 갈린다. 캐시에 공식 아이콘이 있으면 data URI로 들어가고 없으면 내장 아이콘이 들어간다. 출처 줄도 공식 아이콘을 받은 벤더만 적는다. 캐시 상태가 같으면 바이트도 같다. 어느 쪽으로 그렸는지는 루트 `<html>`의 `data-icons="official:N fallback:M"` 속성과 render 응답의 `stats.iconStats`에서 보인다. 둘은 같은 수다. 인프라 구성 레벨이 없는 그림에는 이 속성이 없고 캐시와 상관없이 바이트가 같다. 그림을 커밋해 diff로 비교하려면 `GESTALT_ARCH_ICONS=offline`이나 `off`로 캐시 상태를 고정한다.

노드와 선, 레인 제목을 누르면 오른쪽 서랍에 설명과 출처가 뜬다. 무엇이 나오는지는 [조작](./drilldown.md#조작)에 있다. `http`나 `https`로 시작하는 근거 위치는 링크가 된다.
