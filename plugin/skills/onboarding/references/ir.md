# 온보딩 IR 칸

`ges_onboarding guide`의 `document`와 `example`이 기준이다. 이 문서는 칸마다 무엇을 쓰는지만 적는다. 칸 이름이나 한도가 이 문서와 guide가 다르면 guide를 따른다.

## 최상위

| 칸            | 쓰는 것                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --- | ------------------------ |
| `version`     | `1`                                                                                                                                               |
| `slug`        | 저장 폴더 이름. 영문 소문자와 숫자, `-`로 64자까지                                                                                                |
| `repo.name`   | 레포 이름(40자까지)                                                                                                                               |
| `repo.traits` | 레포 특성 꼬리표 1~6개. 화면에는 글자로만 나온다. 고르는 법은 [traits.md](./traits.md)                                                            |
| `repo.kind`   | 선택. `harness`, `web-app`, `library`, `cli`, `generic` 중 하나. 칩 표 기본 칸을 고른다. 없으면 `generic`                                         |
| `map`         | 선택. 화면 맨 앞의 기능 지도. 아래 [기능 지도](#기능-지도)                                                                                        |
| `reader`      | 처음 보이는 쪽. `developer` 또는 `nontech`. 사용자가 고른 값을 넣는다. HTML에 기본 독자로 박혀서 주소에 `?reader=`를 안 붙여도 그쪽이 먼저 보인다 |
| `evidence[]`  | 근거 목록(80개까지). `{ id, kind: doc                                                                                                             | commit | pr  | code, location, note? }` |
| `commands[]`  | 명령 목록(40개까지). `{ name, plain, detail? }`                                                                                                   |
| `questions`   | 네 질문 `what`, `principle`, `why`, `start`                                                                                                       |
| `features[]`  | 핵심 기능 1~12개                                                                                                                                  |

## 설명 하나

네 질문과 기능 단계가 같은 꼴을 쓴다.

```json
{
  "head": { "developer": "...", "nontech": "..." },
  "body": { "developer": "...", "nontech": "..." },
  "visual": { "catalogId": "flow", "data": { "steps": [{ "label": "요청" }] } },
  "evidence": ["readme", "api"],
  "verified": true
}
```

- `head`는 한 줄 답이다. 화면에서 장면 제목으로 크게 나온다.
- `body`는 그 답을 두세 문장으로 푼다.
- `evidence`는 `evidence[]`의 id만 쓴다(8개까지). 없는 id는 `EVIDENCE_REF_UNKNOWN` 오류다.
- `verified: true`인데 `evidence`가 비면 `VERIFIED_WITHOUT_EVIDENCE` 오류다.

## 네 질문

| 질문        | 답할 것                                                                                   | 그림          |
| ----------- | ----------------------------------------------------------------------------------------- | ------------- |
| `what`      | 이 레포가 누구에게 무엇을 해 주나                                                         | 필수          |
| `principle` | 그 일을 어떤 구조와 순서로 하나                                                           | 필수          |
| `why`       | 왜 다른 방식이 아니라 이 방식인가. 근거는 문서의 설계 절, PR 본문, 큰 커밋 본문           | 필수          |
| `start`     | 무엇을 바꾸려면 어디서 시작하나. `entries[1..10]`에 `{ task, place, command?, evidence }` | 표가 대신한다 |

## 기능

```json
{
  "id": "search",
  "name": "재료 검색",
  "summary": { "developer": "...", "nontech": "..." },
  "commands": ["npm run dev"],
  "facts": {
    "columns": [],
    "rows": [
      {
        "column": "api",
        "chips": [{ "text": "GET /recipes", "evidence": ["api"], "verified": true }]
      }
    ]
  },
  "stages": [
    { "kind": "flow", "...": "설명 하나와 같은 칸. 그림 필수" },
    { "kind": "example", "...": "실제 입력 하나를 넣었을 때 무슨 일이 일어나는지" },
    { "kind": "why", "...": "이 기능을 이렇게 만든 이유" },
    { "kind": "more", "...": "더 깊이 보려면 어디를 읽나" }
  ]
}
```

- 네 단계를 이 순서로 하나씩 둔다. 빠지면 `FEATURE_STAGE_MISSING`, 순서가 틀리면 `FEATURE_STAGE_ORDER` 오류다.
- `example`은 그 레포에서 실제로 넣을 법한 값 하나를 끝까지 따라간다. 테스트 코드의 입력값이나 문서의 사용 예가 좋은 출처다.
- `commands`는 `commands[]`에 적은 `name`만 쓴다.
- `facts`는 선택이다. 아래 [칩 표](#칩-표)를 본다.

## 기능 지도

```json
{
  "map": {
    "groups": [
      {
        "id": "find",
        "name": "찾기",
        "summary": { "developer": "...", "nontech": "..." },
        "features": ["search"],
        "evidence": ["readme"],
        "verified": true
      }
    ]
  }
}
```

- `groups`는 1~8개다. 카드마다 이름, 요약, 속한 기능 이름이 나오고 카드를 누르면 `features`의 첫 기능으로, 기능 이름을 누르면 그 기능으로 간다.
- `features`는 `features[].id`만 쓴다(1~12개). 없는 id는 검사에서 막힌다.
- `verified: false`인 묶음은 카드에 "확인 안 됨"이 붙는다.

## 칩 표

```json
{
  "columns": [{ "key": "skill", "label": { "developer": "스킬", "nontech": "부르는 이름" } }],
  "rows": [
    {
      "column": "skill",
      "chips": [{ "text": "/review", "evidence": ["review-skill"], "verified": true }]
    }
  ]
}
```

- `columns`(0~6개)가 비면 guide의 `factColumns[repo.kind]`를 쓴다. `label`은 글자 하나면 두 독자에게 같이 보이고 `{ developer, nontech }`면 토글을 따라 바뀐다.
- `rows`(1~6개)는 칸마다 한 줄이다. `column`은 쓰는 칸 목록의 `key`만 쓰고 같은 칸을 두 번 쓰지 않는다. 칩은 줄마다 1~12개이고 `text`는 60자까지다.
- 칩의 `evidence`는 `evidence[]`의 id만 쓴다(4개까지). 있으면 칩이 첫 근거로 이어진다. `verified: false`인 칩에는 "확인 안 됨"이 붙는다.

### 검사가 막는 것

지도와 칩 표의 참조는 lint가 아니라 스키마 검사에서 본다. `validate`가 `INVALID_ONBOARDING` 코드에 경로를 달아 돌려준다.

| 경로                                                                    | 막는 것                                          |
| ----------------------------------------------------------------------- | ------------------------------------------------ |
| `map.groups.N.features.M`                                               | `features`에 없는 기능 id                        |
| `map.groups.N.id`                                                       | 묶음 id가 두 번 나옴                             |
| `features.N.facts.columns.M.key`                                        | 칸 key가 두 번 나옴                              |
| `features.N.facts.rows.M.column`                                        | 쓰는 칸 목록에 없는 key, 같은 칸 줄이 두 번 나옴 |
| `map.groups.N.evidence.M`, `features.N.facts.rows.M.chips.K.evidence.J` | `evidence`에 없는 근거 id                        |

### lint가 경고하는 것

아래 둘은 `validate`의 `warnings`로 나오고 render를 막지 않는다.

| 코드                                  | 경로                                                                | 걸리는 경우                                                                                                        |
| ------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `MAP_FACTS_VERIFIED_WITHOUT_EVIDENCE` | `map.groups.N.verified`, `features.N.facts.rows.M.chips.K.verified` | `verified: true`인데 `evidence`가 비었다                                                                           |
| `MAP_FEATURE_IN_MANY_GROUPS`          | `map.groups.N.features.M`                                           | 앞 묶음에 이미 든 기능을 또 넣었다. 첫 묶음은 두고 두 번째 묶음부터 걸린다. 어느 묶음에도 안 든 기능은 보지 않는다 |

## 그림 데이터에서 자주 걸리는 것

- `node-graph`의 노드 좌표는 `x` 0~560, `y` 0~260이다. `group`은 `groups` 배열의 번호다. `steps`가 없는데 `at`을 쓰면 오류다.
- `iso-scene`은 `node-graph`와 같은 데이터를 받고 노드마다 `shape`(box, slab, cylinder, hex, figure, tower, rack, building, ghost)와 `glyph`(globe, server, laptop, database, user, lock, unlock, shield, key, envelope, sealed, card, bank, bolt, hourglass, gear, cloud, phone, eye, warning, check, signal, doc, chip)를 더 적을 수 있다. 안 적으면 `human: true`는 사람, 나머지는 톱니 아이콘을 얹은 상자로 그린다. `flavor`는 `dts`(흐름)와 `wks`(사람과 신뢰 경계) 가운데 하나다. 좌표를 입체 칸(가로 48, 세로 30)의 반 칸 단위로 반올림하므로 노드끼리 가로 72px이나 세로 45px 이상 띄운다(한 축만 넘겨도 된다). 그보다 가까우면 위치에 따라 바닥에서 겹쳐 `ISO_SCENE_OVERLAP` 오류가 난다. 같은 단계에 보이는 라벨이 겹치면 `ISO_SCENE_LABEL_OVERLAP` 경고다.
- `group-map`의 `href`는 페이지 안 앵커(`#feature-<id>` 같은)만 쓴다.
- `stepper.sides`(곁가지)는 `from` 카드가 `to` 카드보다 앞이거나 같아야 한다. `stepper.loops`는 뒤 카드에서 앞 카드로 돌아간다.
- `sequence.loops`는 메시지 id로 반복 구간을 묶는다. 구간끼리 겹치면 `SEQUENCE_LOOP_OVERLAP` 오류다.
- `bar-horizontal`의 값은 `max`를 넘을 수 없다.
- 그림 안 수치는 설명의 `evidence`가 근거가 된다. 근거 없이 수치를 넣지 않는다.
