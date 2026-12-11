# 온보딩 IR 칸

`ges_onboarding guide`의 `document`와 `example`이 기준이다. 이 문서는 칸마다 무엇을 쓰는지만 적는다. 칸 이름이나 한도가 이 문서와 guide가 다르면 guide를 따른다.

## 최상위

| 칸 | 쓰는 것 |
|---|---|
| `version` | `1` |
| `slug` | 저장 폴더 이름. 영문 소문자와 숫자, `-`로 64자까지 |
| `repo.name` | 레포 이름(40자까지) |
| `repo.traits` | 레포 특성 꼬리표 1~6개. 화면에는 글자로만 나온다. 고르는 법은 [traits.md](./traits.md) |
| `reader` | 처음 보이는 쪽. `developer` 또는 `nontech`. 사용자가 고른 값을 넣는다. HTML에 기본 독자로 박혀서 주소에 `?reader=`를 안 붙여도 그쪽이 먼저 보인다 |
| `evidence[]` | 근거 목록(80개까지). `{ id, kind: doc|commit|pr|code, location, note? }` |
| `commands[]` | 명령 목록(40개까지). `{ name, plain, detail? }` |
| `questions` | 네 질문 `what`, `principle`, `why`, `start` |
| `features[]` | 핵심 기능 1~12개 |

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

| 질문 | 답할 것 | 그림 |
|---|---|---|
| `what` | 이 레포가 누구에게 무엇을 해 주나 | 필수 |
| `principle` | 그 일을 어떤 구조와 순서로 하나 | 필수 |
| `why` | 왜 다른 방식이 아니라 이 방식인가. 근거는 문서의 설계 절, PR 본문, 큰 커밋 본문 | 필수 |
| `start` | 무엇을 바꾸려면 어디서 시작하나. `entries[1..10]`에 `{ task, place, command?, evidence }` | 표가 대신한다 |

## 기능

```json
{
  "id": "search",
  "name": "재료 검색",
  "summary": { "developer": "...", "nontech": "..." },
  "commands": ["npm run dev"],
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

## 그림 데이터에서 자주 걸리는 것

- `node-graph`의 노드 좌표는 `x` 0~560, `y` 0~260이다. `group`은 `groups` 배열의 번호다. `steps`가 없는데 `at`을 쓰면 오류다.
- `group-map`의 `href`는 페이지 안 앵커(`#feature-<id>` 같은)만 쓴다.
- `stepper.sides`(곁가지)는 `from` 카드가 `to` 카드보다 앞이거나 같아야 한다. `stepper.loops`는 뒤 카드에서 앞 카드로 돌아간다.
- `sequence.loops`는 메시지 id로 반복 구간을 묶는다. 구간끼리 겹치면 `SEQUENCE_LOOP_OVERLAP` 오류다.
- `bar-horizontal`의 값은 `max`를 넘을 수 없다.
- 그림 안 수치는 설명의 `evidence`가 근거가 된다. 근거 없이 수치를 넣지 않는다.
