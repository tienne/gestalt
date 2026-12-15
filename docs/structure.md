# 구조 추출

레포에서 구조를 뽑아 공통 형식 하나로 담고 두 시점을 비교한다. 구조란 패키지 사이 의존, 공개 API, DB 스키마, 화면과 API 라우트, CI 잡, MCP 도구 입력, 플러그인 자산처럼 이름으로 가리킬 수 있고 바뀌면 리뷰어가 알아야 하는 것들이다.

코드 그래프 패키지(`packages/code-graph/src/structure/`)에 있고 그래프 DB는 안 쓴다. 레포 파일을 바로 읽는다. 커밋 시점은 체크아웃 없이 git 객체에서 읽어서 작업 트리를 건드리지 않는다. 대부분의 추출기는 파일만 읽고 외부 명령을 돌리는 추출기는 [신뢰 장치](#신뢰-장치)를 거쳐야 돈다.

"구조 추출, 공통 형식, 비교"로 이어지는 흐름은 [githubnext/projections](https://github.com/githubnext/projections)의 아이디어를 가져와 직접 구현했다. 내장 추출기 대부분도 projections의 추출기를 옮긴 것이다. 그 CLI를 부르지는 않는다.

**이럴 때 쓴다.**

- PR이 공개 API 시그니처나 MCP 도구 입력 칸, CI 잡 순서를 바꿨는지 diff 대신 구조 단위로 보고 싶을 때
- 구조 스냅샷을 커밋해 두고 의도하지 않은 구조 변경을 검사로 잡고 싶을 때
- 에이전트가 낯선 레포의 패키지 구성과 도구 목록을 JSON 한 벌로 받아야 할 때

---

## 명령

`gestalt structure` 아래에 하위 명령이 있다. 명령 이름은 임시다. 구조 추출 기반이 자리 잡으면 다시 정한다(`src/cli/index.ts`의 주석).

| 명령                                      | 하는 일                                                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `list`                                    | 내장 추출기와 [등록 파일](#등록-파일과-사용자-추출기)의 사용자 추출기 목록                             |
| `extract`                                 | 한 시점의 구조를 뽑고 추출기별 시간을 낸다                                                             |
| `diff <base> [head]`                      | 두 시점의 구조를 비교한다. `head`를 비우면 작업 트리와 비교한다                                        |
| `determinism`                             | 같은 시점에서 추출기를 두 번 돌려 출력이 바이트까지 같은지 본다                                        |
| `snapshot adopt`                          | 지금 구조를 스냅샷 파일로 쓴다                                                                         |
| `snapshot check`                          | 스냅샷과 지금 구조를 비교한다                                                                          |
| `snapshot update`                         | adopt한 스냅샷 중 바뀐 것만 다시 쓰고 레지스트리에서 빠진 추출기의 스냅샷을 지운다                     |
| `render <extractor>`                      | 추출기 하나의 구조를 그림으로 그려 PNG로 쓴다. `--open`이면 Blick 화면에 연다([구조 그림](#구조-그림)) |
| `sweep <base> [head]`                     | 커밋마다 구조 변경량을 세어 많이 바꾼 커밋부터 세운다([sweep](#sweep))                                 |
| `bookmark save`, `list`, `remove`, `open` | 비교 지점을 이름으로 저장하고 다시 연다([북마크](#북마크))                                             |
| `trust list`, `trust revoke <id>`         | 이 레포에 기억한 추출기와 렌더러 신뢰를 보여주고 하나씩 지운다([신뢰 목록과 해제](#신뢰-목록과-해제))  |

### 공통 옵션

`list`부터 `snapshot update`, `render`, `sweep`이 받는다. `bookmark` 아래 명령은 `--repo-root`와 `--json`만 받고 `bookmark open`은 `--trust`도 받는다.

| 옵션                   | 기본값        | 설명                                                                     |
| ---------------------- | ------------- | ------------------------------------------------------------------------ |
| `--repo-root <path>`   | 현재 디렉토리 | 레포 루트                                                                |
| `--extractor <ids...>` | 전부          | 돌릴 추출기 ID. 여러 개를 공백으로 띄워 적는다                           |
| `--json`               | 꺼짐          | 사람이 읽는 출력 대신 에이전트가 파싱할 JSON                             |
| `--trust`              | 꺼짐          | 외부 명령을 돌리는 추출기를 이번 실행에서만 전부 믿는다. 기억하지 않는다 |

`list`에 `--extractor`를 주면 그 추출기만 보여준다. `list`는 추출기를 돌리지 않으므로 `--trust`를 줘도 달라지는 게 없다. `--trust`가 없을 때 무엇을 믿는지는 [신뢰 장치](#신뢰-장치)에 있다.

`render`와 `bookmark open`에서는 `--trust`가 [사용자 렌더러](#렌더러)까지 이번 실행에서 믿게 한다. `render`는 그릴 추출기를 인자로 받으므로 `--extractor`를 쓰지 않는다.

### 명령별 옵션

| 옵션             | 받는 명령                | 설명                                                                |
| ---------------- | ------------------------ | ------------------------------------------------------------------- |
| `--ref <ref>`    | `extract`, `determinism` | 읽을 커밋이나 브랜치. 비우면 작업 트리                              |
| `--no-cache`     | `extract`, `diff`        | 커밋 시점 캐시를 안 쓴다                                            |
| `--rules <path>` | `diff`                   | 레포 루트 기준 규칙 파일. 기본 `.gestalt-structure/rules.yaml`      |
| `--dir <path>`   | `snapshot *`             | 레포 루트 기준 스냅샷 디렉토리. 기본 `.gestalt-structure/snapshots` |

스냅샷 명령은 늘 작업 트리를 읽는다. 캐시는 커밋 시점에만 쓰므로 스냅샷 명령에는 `--no-cache`가 없다.

### 종료 코드

| 명령                                | 1로 끝나는 경우                                                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `list`                              | 없음                                                                                                                         |
| `extract`                           | 추출기 하나라도 오류를 냈을 때                                                                                               |
| `diff`                              | base나 head 어느 쪽에서든 추출기가 오류를 냈을 때. 구조가 바뀐 것만으로는 0이다                                              |
| `determinism`                       | 두 실행의 출력이 한 추출기라도 다르거나 오류가 났을 때                                                                       |
| `snapshot check`                    | 스냅샷과 다른 추출기(`changed`)나 오류(`error`)가 있을 때                                                                    |
| `snapshot adopt`, `snapshot update` | 오류가 있을 때                                                                                                               |
| `render`, `bookmark open`           | 북마크나 렌더러를 못 찾았을 때, 렌더러 신뢰가 없을 때, 추출기가 실패했거나 그 시점에 돌 파일이 없을 때, 렌더러가 실패했을 때 |
| `sweep`                             | 커밋 하나라도 비교 중에 추출기 오류가 났을 때. 순위는 그대로 낸다                                                            |
| `bookmark save`                     | 이름이 비었거나 겹칠 때(`--force` 없이), 북마크 파일이 깨졌을 때                                                             |
| `bookmark remove`                   | 그 이름의 북마크가 없을 때                                                                                                   |

신뢰가 없거나 툴체인을 못 찾아 건너뛴 추출기는 오류로 치지 않는다. 리포트의 `skipped`에만 남고 종료 코드는 0이다.

모르는 추출기 ID나 풀리지 않는 ref처럼 명령 자체가 실패하면 `structure: <메시지>`를 stderr에 찍고 1로 끝난다. 등록 파일이 JSON이 아니거나 칸 형식이 틀렸을 때, 사용자 추출기 ID가 내장 ID와 겹칠 때도 같다.

```text
$ gestalt structure extract --extractor nope
structure: 모르는 추출기: nope (등록된 것: aspire-app-model, azure-what-if, bundler-dependencies, ...)
```

### 예시

아래 출력은 전부 gestalt 레포에서 돌린 결과다. 시간은 실행마다 다르다. 긴 줄은 `...`로 줄였다.

```bash
pnpm tsx bin/gestalt.ts structure extract
```

```text
시점 worktree  전체 384ms
  frontend-components  항목 16  관계 18  27ms
  frontend-routes  항목 3  관계 0  33ms
  github-actions  항목 10  관계 14  10ms
  mcp-tools  항목 315  관계 297  123ms
  plugin-assets  항목 121  관계 129  43ms
  tetragon-policies  항목 0  관계 0  2ms
  ts-public-api  항목 285  관계 284  34ms
  workspace-deps  항목 9  관계 23  2ms
  swift-public-api  건너뜀(untrusted): swift
  해당 파일 없음: aspire-app-model, azure-what-if, bundler-dependencies, ...
```

`swift-public-api`는 레포에 있는 `.swift` 파일 하나에 걸렸지만 `swift`를 돌려야 해서 건너뛰었다. 에이전트 세션에서 돌린 출력이라 신뢰를 묻지 않았다. `tetragon-policies`는 YAML 파일이면 다 읽어 보고 정책이 없으면 항목 없이 끝난다.

커밋 시점을 두 번 뽑으면 두 번째는 캐시에서 꺼낸다.

```bash
pnpm tsx bin/gestalt.ts structure extract --ref HEAD
```

```text
시점 7cb4b2ae9c1fa0a8802f7d78a5df90bb0f44f0c9  전체 84ms
  frontend-components  항목 16  관계 18  1ms (캐시)
  frontend-routes  항목 3  관계 0  0ms (캐시)
  github-actions  항목 10  관계 14  0ms (캐시)
  mcp-tools  항목 315  관계 297  1ms (캐시)
  ...
```

스킬 하나를 더한 커밋을 비교하면 바뀐 파일이 걸린 추출기만 돈다.

```bash
pnpm tsx bin/gestalt.ts structure diff aaaf27a3~1 aaaf27a3
```

```text
바뀐 파일 1개, 구조 변경 1개
plugin-assets  추가 1  삭제 0  수정 0  관계 +0 -0 ~0
  + plugin-skill:plugin/skills/promo

[base]
시점 796576fa544b2f1072ebe6ec238c1a3e3ad4670f  전체 99ms
  plugin-assets  항목 120  관계 129  47ms
  해당 파일 없음: aspire-app-model, azure-what-if, bundler-dependencies, ...
  바뀐 파일과 무관: frontend-components, frontend-routes, github-actions, mcp-tools, swift-public-api, tetragon-policies, ts-public-api, workspace-deps
[head]
시점 aaaf27a3105a7d883ac2d67d695319895b1d0a67  전체 88ms
  plugin-assets  항목 121  관계 129  37ms
  해당 파일 없음: aspire-app-model, azure-what-if, bundler-dependencies, ...
  바뀐 파일과 무관: frontend-components, frontend-routes, github-actions, mcp-tools, swift-public-api, tetragon-policies, ts-public-api, workspace-deps
```

줄 앞의 `+`는 추가, `-`는 삭제, `~`는 수정이다. 수정 줄은 괄호 안에 바뀐 칸을 적는다(`~ mcp-tool:ges_code_graph (attributes.description, attributes.fields)`).

`diff`는 리뷰의 구조 변경 요약과 같은 길로 비교한다. head 시점의 [규칙 파일](./structure-rules.md)을 읽어 이름 바뀜과 위험 등급을 걸고 새로 생긴 의존 금지 위반을 찾는다. 규칙 파일이 없거나 깨졌으면 [기본 위험 규칙](./structure-rules.md#기본-위험-규칙)만 건다. 출력 맨 위에 어느 규칙을 걸었는지, 요약 한 줄, 공개 API 깨짐과 의존 방향 변화, 규칙 위반 절이 붙고 그 아래에 추출기별 변경이 나온다.

```text
바뀐 파일 1개, 구조 변경 2개
규칙 파일 없음, 기본 위험 규칙만 건다 (.gestalt-structure/rules.yaml)
요약 위험 high, 공개 API 깨짐 2, 의존 방향 변화 0, 나머지 0 (06d0ea1c3e → worktree)
[공개 API 깨짐]
  - [high] 삭제 `solo#gone` (ts-public-api, ts-export) 규칙 public-api-removed
  - 삭제 `solo -> solo#gone` (ts-public-api, exports)
ts-public-api  추가 0  삭제 1  수정 0  이름 바뀜 0  관계 +0 -1 ~0  위험 high
  ...
```

`--json`에는 `changedFiles`, `diffs`, `base`, `head` 말고도 `rules`(`source`, `errors`), `violations`, `summary`가 실린다. 위반이 있어도 종료 코드는 추출 오류만 보고 정한다. 위반으로 막으려면 [`gestalt structure rules --base`](./structure-rules.md#gestalt-structure-rules)를 쓴다.

`diff`는 두 시점을 그대로 맞댄다. merge-base를 따로 잡지 않으므로 `diff main`은 main 끝과 작업 트리를 비교한다. main이 그 사이 앞서 나갔으면 main 쪽 변경이 거꾸로 섞여 나온다. 브랜치에서 바꾼 것만 보려면 `git merge-base main HEAD`로 구한 커밋을 base로 준다.

```bash
pnpm tsx bin/gestalt.ts structure determinism
```

```text
determinism 통과 (worktree)
  frontend-components  같음  9866바이트
  frontend-routes  같음  1396바이트
  github-actions  같음  9638바이트
  mcp-tools  같음  152373바이트
  plugin-assets  같음  111301바이트
  tetragon-policies  같음  95바이트
  ts-public-api  같음  185228바이트
  workspace-deps  같음  14807바이트
시점 worktree  전체 370ms
  ...
```

다르면 추출기마다 처음 어긋난 글자 위치와 그 앞뒤 40자씩을 1차, 2차로 나눠 보여준다.

### JSON 출력

`--json`을 주면 명령마다 이런 모양이 나온다.

| 명령          | 최상위 칸                                                                    |
| ------------- | ---------------------------------------------------------------------------- |
| `list`        | 추출기 배열. `id`, `family`, `riskTier`, `description`, `sources`, `version` |
| `extract`     | `documents`(추출기별 문서 전체), `report`                                    |
| `diff`        | `changedFiles`, `diffs`, `base`(리포트), `head`(리포트)                      |
| `determinism` | `point`, `ok`, `results`, `report`                                           |
| `snapshot *`  | `ok`, `entries`, `report`, `written`, `removed`                              |

`diff --json`의 `diffs`에는 돌았지만 바뀐 게 없는 추출기의 빈 비교도 실린다. MCP 응답은 빈 비교를 뺀다.

`report`는 한 시점에서 추출기마다 무슨 일이 있었는지 담는다.

| 칸                | 내용                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------ |
| `point`           | `worktree` 또는 커밋 sha                                                             |
| `ran`             | 돈 추출기. `durationMs`, `cacheHit`, `itemCount`, `relationCount`                    |
| `notApplicable`   | 레포에 sources 파일이 없거나 켜는 옵션이 없어 안 돈 추출기                           |
| `notAffected`     | 두 시점 비교에서 바뀐 파일이 sources에 안 걸려 안 돈 추출기                          |
| `skipped`         | 건너뛴 추출기와 까닭(`untrusted`, `toolchain-missing`), 돌리려던 명령 이름(`detail`) |
| `warnings`        | 툴체인을 못 찾아 건너뛴 추출기마다 한 줄                                             |
| `errors`          | 추출하다 던진 추출기와 메시지                                                        |
| `totalDurationMs` | 전체 시간                                                                            |

시간은 기록만 한다. 느리다고 실패로 치지 않는다.

---

## MCP 액션

`ges_code_graph` 도구 안에 `structure_` 접두로 열 개가 있다. `structure_`로 시작하는 액션은 그래프 DB 없이 바로 레포를 읽는다.

| Action                       | CLI 대응          | 하는 일                                             |
| ---------------------------- | ----------------- | --------------------------------------------------- |
| `structure_extract`          | `extract`         | 한 시점의 구조와 추출기별 시간                      |
| `structure_diff`             | `diff`            | 두 시점 비교                                        |
| `structure_determinism`      | `determinism`     | 두 번 돌려 바이트 비교                              |
| `structure_snapshot_adopt`   | `snapshot adopt`  | 지금 구조를 스냅샷으로 쓴다                         |
| `structure_snapshot_check`   | `snapshot check`  | 스냅샷과 비교                                       |
| `structure_update_snapshots` | `snapshot update` | 바뀐 스냅샷만 다시 쓰고 빠진 추출기 스냅샷을 지운다 |
| `structure_sweep`            | `sweep`           | 커밋마다 구조 변경량을 세어 순위를 낸다             |
| `structure_bookmark_save`    | `bookmark save`   | 비교 지점을 이름으로 저장한다                       |
| `structure_bookmark_list`    | `bookmark list`   | 저장한 북마크 목록                                  |
| `structure_bookmark_remove`  | `bookmark remove` | 북마크를 지운다                                     |

그림을 그려 화면에 여는 일은 `ges_code_graph`가 아니라 `ges_blick`의 `open_projection`이 한다([Blick 구조 그림 화면](./blick.md#구조-그림-화면)). `bookmark open`에 해당하는 액션도 `open_projection`에 `bookmark`를 넘기는 것이다.

갱신 액션만 이름 꼴이 다르다. `structure_snapshot_update`가 아니라 `structure_update_snapshots`다.

### Parameters

| Parameter     | Type       |                               Required                               | 쓰는 액션                                                      | Description                                                                             |
| ------------- | ---------- | :------------------------------------------------------------------: | -------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `repoRoot`    | `string`   |                                  Y                                   | 전부                                                           | 레포 절대 경로                                                                          |
| `ref`         | `string`   |                                  N                                   | `structure_extract`, `structure_determinism`                   | 읽을 커밋이나 브랜치. 비우면 작업 트리                                                  |
| `base`        | `string`   | `structure_diff`, `structure_sweep`, `structure_bookmark_save`에서 Y | 왼쪽 세 액션                                                   | 비교 기준 ref. 없으면 `{ "error": "structure_diff needs base" }`처럼 오류를 돌려준다    |
| `head`        | `string`   |                                  N                                   | `structure_diff`, `structure_sweep`, `structure_bookmark_save` | 비교 대상 ref. 비우면 `structure_diff`와 북마크는 작업 트리, `structure_sweep`은 `HEAD` |
| `extractors`  | `string[]` |                                  N                                   | 북마크 셋 말고 전부                                            | 돌릴 추출기 ID. 비우면 내장과 등록 파일의 사용자 추출기 전부                            |
| `snapshotDir` | `string`   |                                  N                                   | 스냅샷 액션 셋                                                 | 레포 루트 기준 스냅샷 디렉토리. 기본 `.gestalt-structure/snapshots`                     |
| `commitLimit` | `number`   |                                  N                                   | `structure_sweep`                                              | 최근 커밋부터 이만큼만 본다. 기본 200, 최대 2000                                        |
| `bookmarkTop` | `number`   |                                  N                                   | `structure_sweep`                                              | 상위 n개 커밋을 북마크로 저장한다. 최대 20. 이름은 `sweep-<sha 7자>`다                  |
| `name`        | `string`   |                       북마크 저장과 삭제에서 Y                       | `structure_bookmark_save`, `structure_bookmark_remove`         | 북마크 이름                                                                             |
| `extractor`   | `string`   |                          북마크 저장에서 Y                           | `structure_bookmark_save`                                      | 그릴 추출기 ID                                                                          |
| `renderer`    | `string`   |                                  N                                   | `structure_bookmark_save`                                      | 렌더러 ID. 비우면 열 때 기본 렌더러                                                     |
| `note`        | `string`   |                                  N                                   | `structure_bookmark_save`                                      | 메모                                                                                    |
| `force`       | `boolean`  |                                  N                                   | `structure_bookmark_save`                                      | 같은 이름이 있으면 덮어쓴다                                                             |

MCP에는 캐시를 끄는 칸이 없다. 커밋 시점을 읽으면 늘 캐시를 쓴다.

`--trust`에 해당하는 칸도 없다. MCP 액션은 사람에게 묻지 못하므로 CLI에서 승인해 기억해 둔 신뢰만 쓴다. 신뢰가 없는 추출기는 `report.skipped`에 `untrusted`로 남는다([신뢰 장치](#신뢰-장치)).

### 응답

| Action                      | 응답                                                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `structure_extract`         | `report`, `summary`(추출기별 항목 수와 관계 수). `extractors`를 줬을 때만 `documents`도 싣는다                                                       |
| `structure_diff`            | `changedFiles`, `diffs`(바뀐 게 있는 추출기만), `base`, `head`, `rules`, `violations`, `summary`. CLI `diff`처럼 규칙 파일이나 기본 위험 규칙을 건다 |
| `structure_determinism`     | CLI `--json`과 같다                                                                                                                                  |
| 스냅샷 액션 셋              | CLI `--json`과 같다                                                                                                                                  |
| `structure_sweep`           | [sweep](#sweep)의 결과. `bookmarkTop`을 줬으면 `bookmarks`(`saved`, `existing`)도 싣는다                                                             |
| `structure_bookmark_save`   | `saved`(저장한 북마크), `hint`                                                                                                                       |
| `structure_bookmark_list`   | `path`(북마크 파일 경로), `bookmarks`                                                                                                                |
| `structure_bookmark_remove` | `removed`(지웠으면 `true`), `name`                                                                                                                   |

북마크 액션이 실패하면(이름이 겹침, 파일이 깨짐) `{ "error": "<메시지>" }`를 돌려준다.

`structure_extract`가 문서 전체를 추출기를 골랐을 때만 싣는 건 크기 때문이다. gestalt 레포에서 직렬화한 문서는 `ts-public-api` 하나만 몇 MB가 된다. core와 design-system, engine의 와일드카드 exports를 파일마다 진입점으로 펴기 때문이다. 전체 구조가 필요하면 추출기를 하나씩 골라 부른다.

```json
{
  "action": "structure_extract",
  "repoRoot": "/path/to/repo",
  "extractors": ["workspace-deps"]
}
```

---

## 공통 형식

추출기마다 결과는 `StructureDocument` 하나다. 비교기와 스냅샷은 이 형식만 읽고 어느 추출기가 냈는지는 모른다.

```json
{
  "schemaVersion": 1,
  "extractor": "workspace-deps",
  "items": [
    {
      "attributes": { "dependencies": { "...": "..." }, "private": true },
      "id": "workspace-package:@gestalt/conductor",
      "kind": "workspace-package",
      "name": "@gestalt/conductor",
      "path": "packages/conductor/package.json"
    }
  ],
  "relations": [
    {
      "attributes": { "via": ["dependencies", "imports"] },
      "from": "workspace-package:@gestalt/code-graph",
      "id": "depends-on(workspace-package:@gestalt/code-graph -> workspace-package:@gestalt/core)",
      "kind": "depends-on",
      "to": "workspace-package:@gestalt/core"
    }
  ]
}
```

| 칸              | 설명                                                                                  |
| --------------- | ------------------------------------------------------------------------------------- |
| `schemaVersion` | 형식 버전. 지금 1이다. 버전이 다른 문서는 읽을 때 오류를 내고 서로 비교하지 않는다    |
| `extractor`     | 문서를 낸 추출기 ID                                                                   |
| `items`         | **항목**. 패키지, 공개 심볼, CI 잡, MCP 도구처럼 이름으로 가리킬 수 있는 구조 한 단위 |
| `relations`     | **관계**. 두 항목 사이의 방향 있는 연결. 의존, needs 순서, 참조 같은 것               |

항목은 `id`, `kind`, `name`, `attributes`에 선택 칸 `path`를 둔다. 관계는 `id`, `kind`, `from`, `to`, `attributes`를 둔다. `attributes`가 비교 대상 내용이다.

### 안 변하는 ID

항목 ID는 `종류:키1#키2` 꼴이다. 키는 대상의 자연 키만 쓴다. 패키지 이름이나 워크플로 파일 경로와 잡 이름 같은 것이다.

```text
workspace-package:@gestalt/core
gha-job:.github/workflows/ci.yml#test
ts-export:@tienne/gestalt#ACClassification
```

줄 번호나 해시, 추출 순서는 ID에 넣지 않는다. 그런 값이 들어가면 내용만 바뀐 항목이 삭제와 추가로 갈라져서 비교기가 수정으로 못 잡는다. 종류 이름은 소문자와 숫자, 하이픈만 쓴다. 키의 `\`는 `/`로 바꾸고 앞뒤 공백을 걷는다. 키가 비면 오류다.

관계 ID는 `종류(출발 ID -> 도착 ID)` 꼴이다. 종류와 양 끝이 같으면 같은 관계다.

```text
needs(gha-job:.github/workflows/ci.yml#deploy -> gha-job:.github/workflows/ci.yml#test)
```

### 바이트가 같게 나오는 직렬화

같은 구조면 머신이 달라도 바이트까지 같은 JSON이 나온다. 스냅샷과 fixture 기대값을 바이트로 비교할 수 있는 이유다.

- 항목과 관계를 ID 순으로 정렬한다. 정렬은 코드 단위 비교다. `localeCompare`는 로캘에 따라 순서가 달라져서 안 쓴다
- 객체 키를 재귀로 정렬하고 `undefined` 칸은 뺀다. 배열 순서는 건드리지 않는다. GitHub Actions 스텝처럼 순서에 뜻이 있는 목록은 그대로 남는다
- 들여쓰기 두 칸에 끝 줄바꿈 하나를 붙인다
- `path`의 `\`는 `/`로 바꾼다

문서로 감쌀 때 ID가 겹치거나 관계 끝이 없는 항목을 가리키면 그 추출기를 오류로 처리한다. 추출기 버그가 문서에 실리지 않게 하려는 것이다.

### 비교 규칙

두 문서를 ID로 맞댄다. 한쪽에만 있으면 추가나 삭제다. ID가 같으면 항목은 `name`과 `kind`, `attributes`를, 관계는 `attributes`를 비교한다. 다르면 수정이고 바뀐 칸을 `name`이나 `attributes.<키>` 꼴로 적는다. `kind`는 ID에 들어 있어서 실제로 수정으로 나오는 일은 거의 없다.

`path`는 비교하지 않는다. 선언을 다른 파일로 옮기기만 한 건 구조 변경이 아니어서다.

한 시점에서 추출기가 안 돌았으면 그쪽을 빈 문서로 본다. 한쪽에서라도 오류가 난 추출기는 비교에서 뺀다. 비교하면 전부 추가나 삭제로 보이기 때문이다.

리뷰와 로컬 PR의 구조 변경 요약은 [내장 기본 위험 규칙](./structure-rules.md#기본-위험-규칙)으로 공개 API 삭제나 DB 칸 삭제 같은 변경에 위험 등급을 단다. 레포에 `.gestalt-structure/rules.yaml`이 있으면 거기에 더해 ID가 달라도 이름만 바뀐 항목을 짝짓고 레포가 정한 위험 등급과 의존 금지 규칙을 건다. `diff` 명령은 규칙 없이 ID로만 비교한다. 규칙 파일 형식은 [구조 규칙](./structure-rules.md)에 있다.

---

## 내장 추출기

46종이 일곱 묶음(family)에 나뉘어 있다. 묶음은 같은 종류의 구조를 모은 단위다. 같은 묶음의 추출기는 공통 틀 하나에 종류별 설정을 붙여 만들어서 항목 종류와 관계 이름이 비슷하게 나온다. 묶음 배정과 projections 쪽 추출기 이름은 `packages/code-graph/src/structure/extractors/catalog.ts`에 있다. 테스트가 이 표와 실제로 등록된 추출기를 맞대어 본다.

먼저 들어온 다섯 종(`workspace-deps`, `ts-public-api`, `github-actions`, `mcp-tools`, `plugin-assets`)과 프론트 추출기 두 종(`frontend-routes`, `frontend-components`)은 아래에 절을 따로 두고 나머지는 [묶음별 목록](#묶음별-목록)에 한 줄씩만 적는다. 실제 목록과 sources는 `gestalt structure list`로 본다.

| ID                    | family                | 읽는 파일(sources)                                                                                                                                                                  | 항목                                                             | 관계                      |
| --------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------- |
| `workspace-deps`      | `dependency-manifest` | `package.json`, `**/package.json`, `pnpm-workspace.yaml`                                                                                                                            | `workspace-package`                                              | `depends-on`              |
| `ts-public-api`       | `public-api`          | `package.json`, `**/package.json`, `**/*.{ts,tsx,mts,cts}`, `tsconfig.base.json`, `tsconfig.json`, `**/project.json`                                                                | `ts-entry`, `ts-export`                                          | `exports`                 |
| `github-actions`      | `infra-ci`            | `.github/workflows/*.yml`, `.github/workflows/*.yaml`                                                                                                                               | `gha-workflow`, `gha-job`                                        | `contains`, `needs`       |
| `mcp-tools`           | `public-api`          | `**/*.{ts,mts,js,mjs}`                                                                                                                                                              | `mcp-tool`, `mcp-input-field`, `mcp-action`                      | `has-field`, `has-action` |
| `plugin-assets`       | `generic`             | `**/SKILL.md`, `**/AGENT.md`, `**/agents/*.md`, `**/hooks/hooks.json`, `**/.claude-plugin/*.json`, `**/.codex-plugin/*.json`, `**/.grok-plugin/*.json`, `**/.agents/plugins/*.json` | `plugin-skill`, `plugin-agent`, `plugin-hook`, `plugin-manifest` | `references`              |
| `frontend-routes`     | `routes`              | `**/*.{tsx,jsx}`, `**/*{route,Route,router,Router}*.{ts,js}`                                                                                                                        | `page`, `layout`, `mount`, `unresolved`                          | `uses`                    |
| `frontend-components` | `generic`             | `**/*.{tsx,jsx}`                                                                                                                                                                    | `component`, `external-component`                                | `renders`                 |

일곱 종 모두 `read-only`라 파일만 읽는다. `github-actions`를 뺀 여섯은 기본 제외 목록(`DEFAULT_EXCLUDE`)을 건다. 테스트 fixture나 빌드 산출물을 레포 구조로 읽으면 예제 레포의 패키지나 도구가 진짜 구조에 섞이기 때문이다. generic의 `renderer-scenarios`도 같은 목록을 건다. 테스트 fixture 아래 둔 시나리오 문서를 읽으려면 [등록 파일](#등록-파일과-사용자-추출기)에서 이 추출기의 `sources`를 그 경로로 좁히고 `exclude`를 `["**/node_modules/**"]`로 덮어쓴다.

```text
**/node_modules/**  **/dist/**  **/build/**  **/coverage/**
**/tests/**  **/test/**  **/__tests__/**  **/fixtures/**
**/*.test.*  **/*.spec.*
```

`mcp-tools`는 여기에 `**/*.d.ts`를, `plugin-assets`는 `**/_shared/**`와 `**/README.md`를 더 뺀다. 프론트 추출기 둘은 `**/*.{test,spec,stories}.{tsx,jsx}`와 storybook 디렉토리(`storybook`, `.storybook`)를 더 뺀다.

글롭은 `**`(디렉토리 0개 이상), `*`(슬래시 빼고 아무거나), `?`, `{a,b}`만 안다.

### 묶음별 목록

위험 등급(`riskTier`)이 `read-only`면 파일만 읽는다. `toolchain`이면 괄호 안 명령을 돌리므로 [신뢰](#신뢰-장치)가 있어야 돈다. 미리 뽑아 둔 출력 파일을 옵션으로 주면 명령 없이 도는 추출기가 많다. 그 옵션은 [명령 없이 돌리기](#명령-없이-돌리기)에 모았다.

#### dependency-manifest

| ID                           | 위험 등급              | 읽는 것                                                                           |
| ---------------------------- | ---------------------- | --------------------------------------------------------------------------------- |
| `workspace-deps`             | `read-only`            | 워크스페이스 패키지와 패키지 사이 의존. [아래 절](#workspace-deps)                |
| `bundler-dependencies`       | `read-only`            | `Gemfile.lock`이 고정한 gem과 의존. lock이 없으면 gemspec 선언                    |
| `cargo-dependencies`         | `toolchain` (`cargo`)  | `cargo metadata`가 푼 크레이트와 의존                                             |
| `go-dependencies`            | `read-only`            | `go.mod`가 요구하는 모듈과 버전, replace와 exclude                                |
| `mix-dependencies`           | `read-only`            | `mix.lock`이 고정한 Hex와 Git 패키지, `mix.exs`가 선언한 의존                     |
| `nuget-dependencies`         | `toolchain` (`dotnet`) | `dotnet restore`가 푼 NuGet 의존(`project.assets.json`)                           |
| `openrewrite-data-tables`    | `read-only`            | OpenRewrite 데이터 테이블의 소스 파일별 외부 패키지와 빌드 프로젝트별 아티팩트    |
| `python-dependencies`        | `read-only`            | Python 프로젝트 파일과 uv, poetry, pdm lock이나 requirements 파일이 고정한 패키지 |
| `swift-package-dependencies` | `toolchain` (`swift`)  | Swift 패키지의 타깃과 제품, 패키지 의존과 `Package.resolved` 버전                 |
| `xcode-modules`              | `read-only`            | Xcode 타깃과 모듈 이름, 타깃 의존과 Swift 패키지 제품 의존                        |

#### public-api

| ID                  | 위험 등급             | 읽는 것                                                                  |
| ------------------- | --------------------- | ------------------------------------------------------------------------ |
| `ts-public-api`     | `read-only`           | 패키지 진입점에서 내보내는 TS 심볼과 시그니처. [아래 절](#ts-public-api) |
| `mcp-tools`         | `read-only`           | MCP 도구 이름과 액션 enum, 입력 스키마 칸. [아래 절](#mcp-tools)         |
| `dotnet-public-api` | `read-only`           | C# 소스에서 프로젝트 밖으로 보이는 타입과 멤버 선언                      |
| `go-public-api`     | `toolchain` (`go`)    | `go list`가 고른 패키지에서 밖으로 보이는 함수, 타입, 상수, 변수         |
| `rust-public-api`   | `toolchain` (`cargo`) | rustdoc JSON에서 크레이트 밖으로 보이는 아이템과 시그니처                |
| `swift-public-api`  | `toolchain` (`swift`) | Swift symbol graph의 public과 open 심볼 선언                             |

#### db-schema

| ID                  | 위험 등급               | 읽는 것                                                                       |
| ------------------- | ----------------------- | ----------------------------------------------------------------------------- |
| `django-migrations` | `read-only`             | Django 마이그레이션의 operations를 순서대로 재생한 테이블과 외래키            |
| `django-schema`     | `toolchain` (`python3`) | 프로젝트의 Django를 불러 모델 `_meta`에서 읽은 실제 테이블과 외래키           |
| `ecto-schema`       | `read-only`             | Ecto `schema` 매크로의 테이블, 칸, `belongs_to` 외래키                        |
| `efcore-schema`     | `toolchain` (`dotnet`)  | `dotnet ef dbcontext script`가 낸 DDL로 읽은 EF Core 테이블과 외래키          |
| `go-orm-schema`     | `read-only`             | GORM `AutoMigrate`와 xorm `RegisterModel`, `Sync`에 넘긴 구조체의 테이블과 칸 |
| `jpa-schema`        | `read-only`             | JPA 엔티티 애너테이션(Java, Kotlin)의 테이블과 조인 칸                        |
| `mongoose-schema`   | `read-only`             | Mongoose `new Schema(...)`와 `model(...)`로 등록한 컬렉션, 경로, `ref`        |
| `prisma-schema`     | `read-only`             | Prisma 스키마 파일의 모델, 뷰, 열거형과 관계                                  |
| `rails-schema`      | `read-only`             | Rails `db/schema.rb`나 `db/structure.sql`의 테이블, 인덱스, 외래키            |
| `sequelize-schema`  | `read-only`             | Sequelize `define`, `Model.init`, sequelize-typescript 데코레이터 모델과 연관 |
| `typeorm-schema`    | `read-only`             | TypeORM `@Entity` 클래스의 테이블, 칸, 관계, 조인 테이블                      |

#### routes

| ID                | 위험 등급   | 읽는 것                                                                     |
| ----------------- | ----------- | --------------------------------------------------------------------------- |
| `frontend-routes` | `read-only` | React Router 꼴의 화면 경로와 화면 컴포넌트. [아래 절](#frontend-routes)    |
| `nestjs-routes`   | `read-only` | NestJS 컨트롤러 데코레이터의 라우트별 verb, 경로, 핸들러 메서드             |
| `openapi-spec`    | `read-only` | OpenAPI 3.x와 Swagger 2.0 문서의 operation, 스키마, 공용 파라미터와 응답    |
| `phoenix-routes`  | `read-only` | Phoenix 라우터의 라우트별 verb, 경로, 컨트롤러나 LiveView 액션과 파이프라인 |
| `rails-routes`    | `read-only` | Rails `config/routes.rb`의 라우트별 verb, 경로, 컨트롤러 액션, 이름         |

#### di-graph

세 종 모두 코드를 돌리지 않고 선언만 읽어 주입 관계를 추정한다.

| ID          | 위험 등급   | 읽는 것                                                          |
| ----------- | ----------- | ---------------------------------------------------------------- |
| `dotnet-di` | `read-only` | .NET `IServiceCollection` 등록과 생성자가 요청하는 서비스        |
| `nestjs-di` | `read-only` | NestJS 모듈과 provider, 모듈 imports를 따라 찾은 주입 관계       |
| `spring-di` | `read-only` | Spring 빈과 생성자, 필드, `@Bean` 메서드가 받는 빈(Java, Kotlin) |

#### infra-ci

| ID                         | 위험 등급                 | 읽는 것                                                                                                           |
| -------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `github-actions`           | `read-only`               | GitHub Actions 워크플로와 잡, needs 관계. [아래 절](#github-actions)                                              |
| `aspire-app-model`         | `read-only`               | Aspire AppHost가 C# 소스에서 선언한 리소스와 참조, 대기 관계                                                      |
| `azure-what-if`            | `toolchain` (`az`)        | Azure what-if 결과의 리소스와 포함 관계, 참조, 리소스마다 바뀌는 내용                                             |
| `github-agentic-workflows` | `read-only`               | GitHub Agentic Workflows의 트리거, 엔진, 도구와 범위, 네트워크, 권한, safe outputs, 예산, imports, lock 파일 유무 |
| `terraform-infrastructure` | `toolchain` (`terraform`) | `terraform show -json` 결과의 리소스와 모듈, 참조, 리소스마다 plan이 할 일                                        |
| `terraform-modules`        | `read-only`               | plan 없이 `.tf` 파일에서 읽은 리소스, 데이터 소스, 모듈 호출, 변수, 출력, local과 참조                            |
| `tetragon-policies`        | `toolchain` (`helm`)      | Tetragon TracingPolicy가 관찰하거나 막는 훅과 조건, 동작, 걸리는 워크로드                                         |

#### generic

| ID                     | 위험 등급                            | 읽는 것                                                                                 |
| ---------------------- | ------------------------------------ | --------------------------------------------------------------------------------------- |
| `plugin-assets`        | `read-only`                          | 스킬과 에이전트, 훅, 플러그인 매니페스트, 스킬→에이전트 참조. [아래 절](#plugin-assets) |
| `code-statistics`      | `read-only`                          | 언어별 코드, 주석, 빈 줄 수와 그중 테스트 몫                                            |
| `command-output`       | `toolchain` (`commands`에 적은 명령) | 이름 붙인 명령의 표준 출력                                                              |
| `frontend-components`  | `read-only`                          | React 계열 컴포넌트와 JSX로 렌더링하는 다른 컴포넌트. [아래 절](#frontend-components)   |
| `renderer-scenarios`   | `read-only`                          | 렌더러 시나리오 문서(`scenarios.json`)와 그 fixture                                     |
| `repository-map`       | `read-only`                          | 폴더 계층 안의 파일과 바이트 크기                                                       |
| `scip-file-references` | `toolchain` (`scip`)                 | SCIP 색인의 파일 사이 참조                                                              |

다섯 종은 sources 파일이 있어도 옵션을 줘야 돈다. 옵션이 없으면 `notApplicable`로 남는다. 레포 전체를 훑거나 돌릴 명령을 레포가 정해야 하는 추출기라서다. 옵션은 [등록 파일](#등록-파일과-사용자-추출기)로 준다.

| ID                     | 켜는 옵션                                            |
| ---------------------- | ---------------------------------------------------- |
| `repository-map`       | `enabled: true`나 `include` 글롭 배열                |
| `code-statistics`      | `enabled: true`나 `include` 글롭 배열                |
| `command-output`       | `commands` 배열(항목마다 `id`, `command`, `label`)   |
| `scip-file-references` | `index`(미리 만든 색인 파일)나 `indexer`(명령줄)     |
| `azure-what-if`        | `whatIfJsonPath`, `templateFile`, `snapshot` 중 하나 |

### workspace-deps

`pnpm-workspace.yaml`의 `packages`를 읽는다. 없으면 루트 `package.json`의 `workspaces`를 본다. 거기 맞는 디렉토리의 `package.json`이 패키지다. 루트 `package.json`은 늘 패키지 하나로 넣고 `workspaceRoot: true`를 붙인다. 워크스페이스 설정이 없으면 루트 하나만 나온다.

- 항목 ID는 패키지 이름이다. `name`이 없으면 디렉토리 경로를 쓴다. 이름이 겹치면 오류다
- `attributes`에는 `private`와 `dependencies`가 있다. `dependencies`는 `dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies` 칸별로 이름과 범위를 담는다. 의존 범위를 올리면 수정으로 나온다. 패키지 자신의 `version`은 릴리스마다 바뀌어서 담지 않는다
- 워크스페이스 패키지끼리만 `depends-on`으로 잇는다. 의존 칸에 이름이 있거나 `package.json` `imports`의 대상이 그 패키지를 가리키면 걸린다. 두 패키지 사이는 관계 하나로 모으고 어느 칸에서 걸렸는지를 `via`에 담는다

### ts-public-api

워크스페이스 패키지(위 `workspace-deps`와 같은 방법으로 찾는다)마다 진입점을 찾고 거기서 밖으로 내보내는 심볼을 모은다.

- 진입점은 `exports`를 먼저 본다. 와일드카드 subpath(`"./src/*": "./src/*"` 같은 것)는 패턴에 맞는 소스 파일 하나하나를 진입점으로 편다. 규칙은 아래 따로 적는다. `exports`가 없으면 `types`, `typings`, `module`, `main` 순으로 하나를 쓰고 그것도 없으면 `src/index.ts`, `src/index.tsx`, `index.ts`, `index.tsx` 중 있는 걸 쓴다
- `package.json` 없이 묶인 라이브러리도 본다. 루트 tsconfig(`tsconfig.base.json`, `tsconfig.json`) `paths`에서 `*` 없는 별칭을 진입점으로 삼는다. 별칭이 그 라이브러리의 `index.ts`를 안 가리키는 `project.json` 라이브러리는 `sourceRoot`(없으면 `src`)의 `index.ts`를 진입점으로 삼는다. `@acme/socket/definition`처럼 보조 진입점 별칭만 있는 라이브러리도 본 진입점이 빠지지 않는다. 별칭 import도 `paths`로 풀어서 라이브러리 사이 re-export를 따라간다
- `dist/index.js` 같은 빌드 산출물 경로는 소스 파일로 옮겨 읽는다
- `ts-entry` 항목 ID는 패키지 이름이고 subpath가 있으면 `패키지/subpath`다. `attributes`는 `target`과 소스 파일로 풀렸는지(`resolved`)다. 와일드카드에서 편 진입점은 `pattern`에 그 exports 키를 담고 `target`은 `*` 자리를 채운 경로다
- `ts-export` 항목 ID는 `진입점#심볼`이다. `attributes`는 `kind`(`function`, `class`, `interface`, `type`, `enum`, `namespace`, `const`, `re-export` 등)와 `signature`다. 타입 표기 없는 `const`는 `const 이름`까지만 담아서 값이 바뀌어도 수정으로 안 나온다
- 시그니처는 함수 본문과 초깃값, 주석, 클래스의 private 멤버를 빼고 공백을 하나로 접는다. 구현만 바뀌면 수정으로 안 나온다
- re-export와 `export *`를 따라간다. 레포 밖 모듈은 따라가지 않고 `* from '지정자'` 같은 문자열로 남긴다
- 인터페이스와 객체 타입 별칭(`type X = { ... }`)은 필드를 `ts-field` 항목으로 하나씩 떼어 낸다. ID는 `진입점#심볼#필드`이고 `attributes`는 `kind`(`property`, `method`)와 `optional`, `readonly`, `signature`다. 심볼과 필드는 `has-field` 관계로 잇는다. 이때 심볼 쪽 `signature`는 `interface Circle { }`처럼 멤버를 뺀 꼴이라 필드를 더하거나 지워도 심볼은 수정으로 안 나온다
- 같은 이름의 인터페이스 선언이 여럿이면(선언 병합) 필드를 합친다. 같은 필드가 겹치면 양쪽 다 선택일 때만 선택으로 본다
- 와일드카드 exports는 Node의 패턴 규칙대로 편다
  - `*`에는 subpath와 대상에 같은 문자열이 들어간다. `"./src/*": "./src/*"`면 `packages/core/src/llm/llm-json.ts`가 `@gestalt/core/src/llm/llm-json.ts` 진입점이 되고 `"./*": "./dist/*.js"`면 `src/math.ts`가 `패키지/math`가 된다
  - 키의 `*` 자리는 한 글자 이상이어야 맞는다. 대상에 `*`가 둘 이상인 항목은 지원하지 않아서 진입점이 안 나온다
  - 조건부 대상은 와일드카드 없는 항목과 같은 순서(`types`, `import`, `module`, `node`, `default`, `require`)로 고른다. 고른 조건의 값이 `null`이거나 빈 배열이면 그 키는 막힌 것으로 본다. `./`로 시작하지 않는 대상은 Node가 거절하므로 배열이면 다음 원소를 보고 아니면 그 키를 건너뛴다. 배열 안 `null` 원소도 Node처럼 건너뛰고 다음 원소를 본다. 배열에서 고를 대상을 못 찾았는데 `null` 원소가 있었다면 그 키는 막힌 것으로 본다
  - 대상이 `./dist/*.js`처럼 빌드 디렉토리를 가리키면 패키지에 `src/`가 있을 때 그 아래 파일만 본다. 패키지 루트의 `vitest.config.ts` 같은 설정 파일이 진입점이 되지 않게 하려는 것이다. `src/`가 없는 패키지는 루트도 본다
  - 그 subpath에 Node가 실제로 고르는 키가 이 패턴일 때만 넣는다. `*` 없는 키가 그대로 맞거나 `*` 앞이 더 긴 키가 맞으면 그 키가 이긴다. 그 키의 대상이 `null`이면 막힌 파일이라 안 넣는다
  - 대상의 `*` 자리를 채워 와일드카드 없는 진입점과 같은 방법으로 풀었을 때 그 파일로 돌아오는 것만 넣는다. 그래서 `"./lib/*.js": "./src/*.ts"`에 `.mts` 파일은 안 맞는다
  - TS 소스(`.d.ts` 포함)만 보고 테스트와 목, 타입 테스트, 스토리 파일(`*.test.*`, `*.spec.*`, `*.test-d.*`, `*.stories.*`, `__tests__/`, `__mocks__/`)은 뺀다. 내보내는 이름이 하나도 없는 파일도 진입점으로 안 둔다. `*` 없는 진입점은 비어 있어도 남긴다
  - 같은 심볼이 여러 진입점에 나올 수 있다. 파일 진입점과 그 파일을 re-export하는 index 진입점이 둘 다 있으면 둘 다 항목이 된다
- 타입 검사기는 안 쓴다. 파일마다 구문 트리만 만든다. 커밋 시점에서도 같은 방식으로 돌아야 해서다

구조 변경 요약은 `ts-field` 변경을 이렇게 나눈다.

| 변경                             | 절                |
| -------------------------------- | ----------------- |
| 선택 필드 추가                   | 나머지(안 깨진다) |
| 새 인터페이스와 같이 생긴 필드   | 나머지(안 깨진다) |
| 있던 인터페이스에 필수 필드 추가 | 공개 API 깨짐     |
| 필드 삭제                        | 공개 API 깨짐     |
| 선택을 필수로, 필수를 선택으로   | 공개 API 깨짐     |
| 필드 타입이나 `readonly` 변경    | 공개 API 깨짐     |

필수를 선택으로 바꾸는 것도 깨짐으로 보는 건 그 값이 늘 있다고 믿고 읽던 쪽이 깨질 수 있어서다. `mcp-tools`의 입력 칸 항목(`mcp-input-field`)도 `optional` 속성이 있어서 있던 도구에 필수 칸을 더하면 같은 규칙으로 깨짐에 들어간다. 도구나 인터페이스가 같은 비교에서 새로 생겼으면 그 아래 칸은 필수여도 나머지로 간다. 그 칸을 안 넘기던 쪽이 아직 없어서다. 부모가 새것인지는 `has-field` 관계의 출발 항목이 이번에 추가됐는지로 본다.

### github-actions

`.github/workflows/` 바로 아래 YAML만 읽는다. YAML 1.2 core 스키마로 읽어서 `on:` 키가 불리언으로 바뀌지 않는다.

- `gha-workflow` 항목 ID는 파일 경로다. 이름은 워크플로 `name`이고 없으면 파일 경로다. `attributes.triggers`는 트리거 이벤트 이름 목록이다
- `gha-job` 항목 ID는 `파일#잡키`다. `attributes`에는 `needs`와 `steps`가 늘 있고 `runsOn`, `uses`, `if`는 있을 때만 들어간다
- `steps`는 순서를 지킨 라벨 목록이다. `uses`가 있으면 그 값이고 없으면 `name:<이름>`, 둘 다 없으면 `run`이다. `run` 본문은 담지 않는다
- 관계는 워크플로→잡의 `contains`와 잡→잡의 `needs`다. 없는 잡을 `needs`에 걸었으면 관계는 안 긋고 `needs` 속성에만 남는다

### mcp-tools

코드에서 MCP 도구를 등록하는 호출을 찾는다. 이름이 `tool`로 끝나는 호출(`server.tool`, `registerTool`, 직접 감싼 등록 함수)이 대상이다. 첫 인자가 문자열(또는 문자열 const)이면 도구 이름으로 보고 뒤 인자에서 설명과 zod 입력 스키마를 읽는다.

- zod 스키마는 `z.object({...})`, 감싼 호출(`guardObject(...)`), `.shape`, `.extend()`, 스프레드, `registerTool` 설정의 `inputSchema`를 따라간다. `z.enum([...BASE, "x"])`처럼 enum 배열 안의 스프레드도 펼친다. 다른 파일에서 import한 const도 따라간다
- `mcp-tool` 항목 ID는 도구 이름이다. `attributes`는 입력 칸 이름 목록(`fields`)과 `description`이다
- `mcp-input-field` 항목 ID는 `도구#칸`이다. `attributes`는 `type`(`string`, `enum`, `array<string>` 같은 zod 메서드 이름), `optional`, enum 값(`enumValues`)이다
- 액션 칸(기본 `action`)의 enum 값은 값마다 `mcp-action` 항목(`도구#값`)으로 따로 낸다. 액션 칸 자체에는 `enumValues`를 안 담는다
- 같은 이름을 두 번 등록했으면 먼저 나온 것만 남긴다. MCP 서버도 뒤엣것을 거절한다

추출기 옵션이 둘 있다.

| 옵션          | 타입       | 기본값                          | 설명                                     |
| ------------- | ---------- | ------------------------------- | ---------------------------------------- |
| `registrars`  | `string[]` | 없음(`tool`로 끝나는 이름 전부) | 주면 이 이름의 호출만 도구 등록으로 본다 |
| `actionField` | `string`   | `action`                        | 액션 enum이 들어 있는 입력 칸 이름       |

옵션은 [등록 파일](#등록-파일과-사용자-추출기)의 `extractors.mcp-tools.options`로 넣는다.

### plugin-assets

에이전트 플러그인 자산을 항목으로 낸다.

| 항목 종류         | ID 키                                                           | 이름                                            | attributes                                                   |
| ----------------- | --------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------ |
| `plugin-skill`    | `SKILL.md`가 있는 디렉토리                                      | frontmatter `name`, 없으면 디렉토리 이름        | `description`, `triggers`                                    |
| `plugin-agent`    | 파일 경로                                                       | frontmatter `name`, 없으면 디렉토리나 파일 이름 | `description`, `model`, `tier`, `tools`                      |
| `plugin-hook`     | `파일#이벤트#matcher`. 같은 matcher가 또 나오면 `#2`부터 붙인다 | `이벤트 matcher`                                | `commands`                                                   |
| `plugin-manifest` | 파일 경로                                                       | 매니페스트 `name`, 없으면 파일 경로             | 최상위 키 목록(`fields`), 마켓플레이스면 `plugins` 이름 목록 |

- frontmatter YAML이 깨진 문서도 목록에서 빼지 않고 `frontmatterError: true`만 붙인다
- `tools: Read, Grep`처럼 쉼표 문자열로 적은 목록도 배열로 읽는다
- 매니페스트의 `version`은 릴리스마다 바뀌어서 담지 않는다
- 스킬 본문이 에이전트 이름을 부르면 스킬→에이전트 `references` 관계를 긋는다. 하이픈이 든 이름은 낱말 경계로 찾는다. `architect`처럼 일반 낱말과 겹칠 수 있는 이름은 `gestalt:architect`, `role-agents/architect`, 백틱이나 따옴표로 감싼 자리만 잡는다

### frontend-routes

React Router 꼴로 적은 화면 라우트를 읽는다. JSX `<Route>` 중첩과 `{ path, element, children }` 꼴의 라우트 객체 배열을 둘 다 본다. `.tsx`와 `.jsx`는 전부 읽고 `.ts`와 `.js`는 이름에 route나 router가 들어간 파일만 읽는다. 모든 `.ts`를 읽으면 백엔드 코드의 `{ path, children }` 설정까지 라우트로 잡혀서다. 이름이 맞는 파일 안에서도 키 이름만 보지 않는다. element 값이 JSX나 함수, 컴포넌트 이름, `lazy(...)` 같은 호출이거나 children 값이 배열 리터럴, 배열로 초기화한 모듈 상수일 때만 라우트 객체로 본다. 그래야 라우트를 다루는 코드의 `{ path: path ?? null, children }` 같은 값 객체가 라우트로 안 잡힌다.

| 항목 종류    | ID                            | 뜻                                                                                                                             |
| ------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `page`       | `page:<앱>#<경로>`            | 화면 하나                                                                                                                      |
| `layout`     | `layout:<앱>#<컴포넌트>`      | 자식 라우트를 감싸는 묶음. 자식이 있는 라우트의 element가 여기로 온다. 그 아래 화면은 `uses` 관계로 레이아웃을 가리킨다        |
| `mount`      | `mount:<앱>#<경로>`           | 경로가 `/*`로 끝나고 element 컴포넌트 안에 `<Route>`가 또 있는 자리. 안쪽 라우트를 이 경로 아래로 이어 붙여 각각 `page`로 낸다 |
| `unresolved` | `unresolved:<앱>#<파일>#<식>` | 경로를 정적으로 못 읽은 라우트. `attributes.reason`에 까닭을 남긴다                                                            |

`<앱>`은 라우트 파일에서 위로 올라가며 처음 만난 `package.json`이나 `project.json`이 있는 디렉토리다. 레포 루트 하나뿐이면 ID에서 빠진다. 앱이 여럿인 모노레포에서 같은 경로를 앱마다 따로 잡으려는 것이다.

`page`와 `mount`의 `attributes`에는 이런 칸이 들어간다.

| 칸          | 내용                                                                                          |
| ----------- | --------------------------------------------------------------------------------------------- |
| `component` | 화면 컴포넌트 선언의 `파일#이름`. import를 따라 찾지 못하면 빠진다                            |
| `handler`   | element에서 읽은 컴포넌트 이름. 컴포넌트를 못 찾으면 식 글자                                  |
| `wrappers`  | element를 감싼 컴포넌트 이름 목록. `Suspense`나 인증 가드처럼 자식 하나만 감싼 것을 벗겨 낸다 |
| `redirect`  | element가 `Navigate`나 `Redirect`면 그 `to` 경로                                              |
| `index`     | index 라우트면 `true`                                                                         |
| `dynamic`   | 경로에 정적으로 못 푼 조각이 섞였으면 `true`                                                  |

경로는 정적으로 따라가 읽는다.

- 문자열과 템플릿 문자열, 상수 객체 속성(`PATHS.HOME`), enum 멤버를 import까지 따라가 푼다
- 자식 경로는 부모 경로 아래로 잇는다. `/`로 시작하는 자식 경로도 부모 경로로 시작하지 않으면 잇는다. 직접 만든 라우트 표는 `/`로 시작하는 조각을 부모에 이어 붙이는 경우가 있어서다
- 모듈 최상위 값인데 정적으로 못 푼 식이 섞이면 그 자리를 `{PATHS.X}`처럼 식 글자로 남기고 `dynamic`을 붙인다
- 함수 안 값으로 만든 경로(`routes.map((r) => <Route path={r.path} />)`의 `r.path`)는 못 읽는다. 버리지 않고 `unresolved` 항목으로 남긴다

옵션은 넷이다.

| 옵션           | 타입       | 기본값                                  | 설명                                |
| -------------- | ---------- | --------------------------------------- | ----------------------------------- |
| `routeTags`    | `string[]` | `["Route"]`                             | 라우트로 볼 JSX 태그 이름           |
| `pathKeys`     | `string[]` | `["path"]`                              | 라우트 객체에서 경로를 담은 키      |
| `childrenKeys` | `string[]` | `["children"]`                          | 라우트 객체에서 자식 배열을 담은 키 |
| `elementKeys`  | `string[]` | `["element", "Component", "component"]` | 라우트 객체에서 화면을 담은 키      |

키 옵션 셋은 라우트 객체에만 걸린다. JSX `<Route>`는 `path`, `element`, `component`, `Component` 속성을 그대로 읽는다. 라우트 표를 `link`, `subItems`, `layout` 같은 키로 적는 레포는 [등록 파일](#등록-파일과-사용자-추출기)에서 키를 더한다.

```json
{
  "extractors": {
    "frontend-routes": {
      "options": {
        "pathKeys": ["path", "link"],
        "childrenKeys": ["children", "subItems"],
        "elementKeys": ["element", "layout"]
      }
    }
  }
}
```

Next.js의 `app/`, `pages/`처럼 파일 위치가 곧 경로인 라우트는 읽지 않는다.

### frontend-components

React 계열 컴포넌트와 컴포넌트 사이 렌더링 관계를 낸다.

- 파일 최상위의 함수 선언, 클래스, 화살표 함수, `forwardRef`나 `memo`처럼 함수를 감싼 호출 가운데 본문에 JSX가 있는 것을 컴포넌트로 본다. 이름이 대문자로 시작하거나 default export여야 한다
- `component` 항목 ID는 `component:<파일>#<이름>`이다. 이름 없는 default export는 이름이 `default`다. `attributes`는 선언 꼴(`declaration`: `function`, `class`, `arrow`, `wrapped`)과 파일 밖으로 내보냈는지(`exported`)다
- 컴포넌트 본문의 JSX 태그가 다른 컴포넌트를 가리키면 `renders` 관계를 긋는다. 태그 이름은 import, re-export, `export *`, 워크스페이스 패키지 이름, tsconfig `paths`와 `baseUrl`, `lazy(() => import(...))`, 네임스페이스 접근(`UI.Button`)을 따라 선언까지 찾아간다. tsconfig는 루트 것으로 못 풀면 파일에서 가장 가까운 `tsconfig.json`을 본다
- 레포 밖 패키지에서 들여온 컴포넌트는 기본으로 버린다. 옵션 `externals: true`를 주면 `external-component` 항목(`external-component:<패키지>#<태그>`, `attributes.package`)으로 내고 `renders`로 잇는다

### typeorm-schema, sequelize-schema, mongoose-schema

TypeScript와 JavaScript 소스를 구문 트리로만 읽는다. 패키지를 불러오거나 DB에 붙지 않아서 신뢰도 툴체인도 필요 없다. 파일에 `typeorm`, `sequelize`, `mongoose` 중 해당 이름이 없으면 구문 트리를 안 만들고 넘어간다. 테스트 파일(`*.test.*`, `*.spec.*`, `__tests__/`), `.d.ts`, `dist/`, `build/`는 뺀다. 옵션 `paths`(디렉토리 목록)를 주면 그 아래만 본다.

항목 꼴은 다른 DB 스키마 추출기와 같다. `db-table`, `db-column`, `db-index`와 외래키 관계를 내고 칸에는 타입, nullable, 기본키 여부가 붙는다. 이름을 안 적은 테이블과 칸은 각 ORM이 런타임에 짓는 규칙을 따라 짓는다.

| 추출기             | 읽는 것                                                                                                                                                                                              | 이름 규칙                                                                                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `typeorm-schema`   | `@Entity`, `@ViewEntity`, 칸 데코레이터, `@Index`, `@Unique`, `@ManyToOne`과 `@OneToOne`의 `@JoinColumn`, `@ManyToMany`의 `@JoinTable`, `@Column(() => 클래스)`로 넣은 임베디드 칸, 부모 클래스의 칸 | 테이블은 클래스 이름의 snake*case, 조인 칸은 `속성 + 참조 칸`의 camelCase, 조인 테이블은 `소유 테이블*속성\_대상 테이블`                                                      |
| `sequelize-schema` | `sequelize.define`, `Model.init`, sequelize-typescript `@Table`과 `@Column`, `@ForeignKey`, 연관 메서드와 데코레이터 `belongsTo`, `hasOne`, `hasMany`, `belongsToMany`                               | 테이블은 모델 이름의 복수형(`freezeTableName`이나 `tableName`이면 그대로), 외래키는 `대상Id`(`underscored`면 `대상_id`), `id`와 `timestamps`, `paranoid` 칸을 자동으로 더한다 |
| `mongoose-schema`  | `new Schema({...})`를 `model('이름', schema)`로 등록한 것, 중첩 경로, 배열, `ref`, `index`와 `unique`, `schema.index(...)`                                                                           | 컬렉션은 모델 이름의 소문자 복수형(세 번째 인자나 `collection` 옵션이 있으면 그대로), `_id`와 `__v`, `timestamps` 칸을 더하고 중첩 경로는 `a.b`로 펼친다                      |

- 칸 정의가 상수나 식으로 만들어져 정적으로 안 풀리면 그 칸은 건너뛴다. 테이블 이름도 문자열 리터럴이 아니면 기본 이름 규칙을 쓴다
- Sequelize 연관은 `onDelete`를 직접 적었을 때만 외래키 속성에 싣는다. 기본값은 버전마다 달라서 추측하지 않는다
- Mongoose `ref`는 대상 모델의 `_id`로 가는 외래키 관계로 낸다. DB가 거는 제약이 아니라 애플리케이션이 쓰는 참조다

---

## 실행 규칙

추출기마다 이 순서로 돌지 말지를 정한다.

1. sources에 맞고 exclude에 안 맞는 파일이 하나도 없으면 그 레포에 안 맞는 추출기로 보고 건너뛴다. 옵션을 줘야 도는 추출기(`repository-map`, `command-output` 같은 것)에 그 옵션이 없을 때도 같다. 리포트의 `notApplicable`에 남는다
2. 두 시점 비교(`diff`)에서는 바뀐 파일이 그 추출기의 sources에 하나도 안 걸리면 건너뛴다. `notAffected`에 남는다. 바뀐 게 없는 구조를 다시 뽑지 않으려는 것이다
3. 외부 명령을 실제로 돌리는 추출기는 [신뢰](#신뢰-장치)가 있어야 돈다. 없으면 `skipped`에 `untrusted`로 남긴다. 신뢰가 있어도 명령을 PATH에서 못 찾으면 `warnings`에 한 줄 남기고 `toolchain-missing`으로 건너뛴다. 캐시에 결과가 있어도 이 판정을 먼저 거친다
4. 추출기 하나가 던져도 나머지는 계속 돈다. 던진 추출기는 `errors`에 남는다

외부 명령은 작업 트리를 읽을 때 레포 루트에서 돈다. 커밋을 읽을 때는 그 커밋을 `git archive`로 임시 디렉토리에 풀고 거기서 돌린 뒤 디렉토리를 지운다. 체크아웃은 건드리지 않는다. 명령 하나는 기본 5분을 넘기면 끊고 그 추출기를 `errors`에 남긴다.

`diff`에서 바뀐 파일은 `git diff --name-only --no-renames <base> [head]`로 구한다. `head`를 비우면 작업 트리의 스테이징 안 한 변경과 gitignore에 안 걸린 새 파일도 넣는다. 이름을 바꾼 파일은 옛 경로와 새 경로가 둘 다 들어간다.

작업 트리를 읽을 때 git 레포 최상위면 추적 중인 파일과 gitignore에 안 걸린 새 파일을 읽는다. 하위 디렉토리를 `--repo-root`로 주면 디렉토리를 직접 걷고 `.git`과 `node_modules`, `.gestalt`는 들어가지 않는다.

### 캐시

커밋 시점에서 뽑은 문서만 `.gestalt/structure/cache/`에 캐시한다. 작업 트리는 내용이 계속 바뀌어서 캐시하지 않는다.

- 키는 `<추출기 ID>/<커밋 sha>-v<추출기 version>-<설정 해시>`다. 설정 해시는 sources와 exclude, 옵션으로 만든다. 커밋이나 추출기 버전, 설정 중 하나라도 다르면 새로 뽑는다
- 깨졌거나 형식 버전이 다른 캐시 파일은 없는 것으로 보고 다시 뽑는다
- `diff`에서 base는 늘 커밋이라 두 번째부터 캐시를 다시 쓴다
- 추출기 코드를 고치고도 `version`을 안 올렸으면 옛 결과가 캐시에서 나온다. 그럴 때 `--no-cache`로 끄고 확인한다
- 사용자 추출기의 명령과 스크립트 내용은 키에 안 들어간다. 스크립트를 고쳤으면 등록 파일의 `version`을 올린다

---

## 신뢰 장치

외부 명령을 돌리는 추출기는 그 레포를 돌리는 사람이 믿는다고 한 뒤에만 돈다. 클론한 레포의 등록 파일이 아무 명령이나 적어 둘 수 있어서다.

| 추출기                                      | 신뢰                                                                                            |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `read-only` 내장                            | 필요 없다. 파일만 읽는다                                                                        |
| `toolchain` 내장                            | 필요하다. 다만 [미리 뽑은 출력](#명령-없이-돌리기)을 옵션으로 주면 명령을 안 돌리므로 필요 없다 |
| [사용자 추출기](#등록-파일과-사용자-추출기) | 늘 필요하다                                                                                     |

### 판정 순서

CLI는 신뢰가 필요한 추출기마다 이 순서로 본다.

1. `--trust`를 줬으면 이번 실행에서 전부 믿는다. 기억하지 않는다
2. 기억한 신뢰가 있고 지문이 맞으면 믿는다
3. 사람이 터미널 앞에 있으면 한 번 묻는다. `y`나 `yes`(대소문자 무관)면 믿고 기억한다. 그 밖의 답이면 이번 실행에서 건너뛰고 거절은 기억하지 않는다. 다음 실행에서 다시 묻는다
4. 그 밖에는 `skipped`에 `untrusted`로 남긴다. `detail`에는 돌리려던 명령 이름이 들어간다

```text
추출기 lists가 이 레포에서 `node tools/structure-lists.cjs`를 돌립니다. 믿고 기억할까요? [y/N]
```

묻는 글은 stderr로 나간다. 같은 추출기는 한 실행에서 한 번만 묻는다. `determinism`처럼 같은 추출을 두 번 도는 명령도 한 번만 묻는다.

아래 중 하나면 묻지 않고 기억한 신뢰만 쓴다.

- 환경 변수 `CI`, `CLAUDECODE`, `GESTALT_ACTOR` 중 하나가 있다. 에이전트나 CI가 도는 자리라 답할 사람이 없다
- stdin이나 stderr가 TTY가 아니다
- `--json`을 줬다. 에이전트가 파싱하는 출력이라 묻는 글이 섞이면 안 된다

MCP 액션은 늘 기억한 신뢰만 쓴다. 신뢰를 주는 파라미터가 없다. 에이전트에게 사용자 추출기를 돌리게 하려면 사람이 터미널에서 한 번 `gestalt structure extract`를 돌려 승인해 둔다.

### 저장 위치

기억한 신뢰는 `~/.gestalt/structure-trust.json`에 쌓인다. `GESTALT_HOME`을 주면 `$GESTALT_HOME/.gestalt/structure-trust.json`이다. 레포 실제 경로(심링크를 푼 경로)별로 추출기 ID마다 기록 하나를 둔다.

```json
{
  "version": 1,
  "repos": {
    "/path/to/repo": {
      "lists": {
        "extractor": "lists",
        "fingerprint": "3f0c9a1d2b4e5f60",
        "trustedAt": "2026-12-10T01:23:45.678Z"
      }
    }
  }
}
```

- 레포 밖에 두는 건 신뢰를 주는 쪽이 레포 작성자가 아니라 돌리는 사람이어서다. 레포 안에 두면 남의 레포가 신뢰 파일까지 커밋해 두고 클론한 사람의 머신에서 명령을 돌리게 할 수 있다
- 파일은 권한 0600, 디렉토리는 0700으로 만든다. 임시 파일에 쓰고 이름을 바꿔서 반쯤 쓴 파일이 안 남는다
- 파일이 없거나 깨졌으면 신뢰가 하나도 없는 것으로 본다. 깨진 파일 때문에 명령이 돌지는 않는다
- 기억한 신뢰는 [`trust list`와 `trust revoke`](#신뢰-목록과-해제)로 보고 지운다

### 지문

기록마다 지문이 붙는다. 지금 추출기의 지문이 기록과 다르면 기억한 신뢰가 없는 것으로 보고 다시 묻는다.

| 추출기        | 지문에 넣는 것                                                               |
| ------------- | ---------------------------------------------------------------------------- |
| 내장          | ID와 툴체인 이름, 옵션                                                       |
| 사용자 추출기 | ID와 등록한 명령줄(`command` 배열 전체), 명령줄에 적은 레포 안 파일의 sha256 |

내장도 옵션을 넣는 건 `command-output`의 `commands`나 `scip-file-references`의 `indexer`처럼 돌릴 명령을 옵션으로 받는 추출기가 있어서다. 등록 파일에서 옵션을 바꾸면 다시 묻는다.

사용자 추출기는 명령줄의 각 낱말을 레포 루트 기준 경로로 보고 그 자리에 파일이 있으면 내용의 sha256을 지문에 넣는다. `--config=tools/x.json`처럼 `=`가 붙은 낱말은 뒤쪽 값도 본다. `node tools/structure-lists.cjs`를 승인한 뒤 그 파일을 고치면 지문이 달라져 다시 묻는다. 절대 경로, `-`로 시작하는 옵션, `..`이 들어간 경로는 레포 밖을 가리킬 수 있어 안 본다.

- 해시는 추출하는 시점의 파일로 만든다. `diff main`이면 base는 `main` 커밋의 스크립트, head는 작업 트리의 스크립트로 지문을 따로 만든다. 두 시점의 스크립트가 다르면 각각 묻는다
- 기록은 추출기마다 하나라서 마지막에 승인한 쪽만 남는다. 위처럼 두 시점의 스크립트가 다르면 다음 실행에서 다른 쪽을 다시 묻는다(사람이 없는 자리에서는 건너뛴다)
- 스크립트 해시가 들어가기 전에 기억한 사용자 추출기 신뢰는 지문 꼴이 달라 맞지 않는다. 조용히 통과시키지 않고 한 번 다시 묻는다. 내장 추출기와 렌더러 신뢰는 지문 꼴이 그대로라 다시 안 묻는다

### 신뢰 목록과 해제

```bash
gestalt structure trust list                  # 이 레포에 기억한 신뢰
gestalt structure trust list --json
gestalt structure trust revoke lists          # 추출기 lists의 신뢰를 지운다
gestalt structure trust revoke renderer:mine  # 렌더러 mine의 신뢰를 지운다
```

`list`는 `structure-trust.json`에서 이 레포(`--repo-root`, 기본은 지금 레포) 칸만 읽어 ID 순으로 낸다. 줄마다 종류와 지금 지문과의 비교, 승인한 때가 붙는다.

```text
lists  사용자 추출기  그대로  2026-12-10T01:23:45.678Z
renderer:mine  사용자 렌더러  바뀜, 다음 실행에서 다시 물어요  2026-12-10T01:30:00.000Z
```

| 종류          | `kind`      | 대상                                                      |
| ------------- | ----------- | --------------------------------------------------------- |
| 사용자 추출기 | `user`      | 등록 파일의 `userExtractors`                              |
| 툴체인 추출기 | `toolchain` | `toolchain` 내장                                          |
| 사용자 렌더러 | `renderer`  | `renderer:<id>`. `.gestalt-structure/renderers/`의 렌더러 |
| 추출기        | `unknown`   | 지금 레지스트리에 없는 추출기 ID                          |

| 상태        | `state`   | 뜻                                                                                                        |
| ----------- | --------- | --------------------------------------------------------------------------------------------------------- |
| 그대로      | `current` | 지금 작업 트리로 만든 지문이 기록과 같다. 다음 실행에서 안 묻는다                                         |
| 바뀜        | `changed` | 명령줄이나 옵션, 스크립트, 렌더러 코드가 바뀌어 지문이 다르다. 다음 실행에서 다시 묻는다                  |
| 등록에 없음 | `missing` | 등록 파일에서 빠졌거나 렌더러 파일이 지워졌다. 등록 파일이 깨져서 못 읽어도 사용자 추출기가 이렇게 보인다 |

`--json`이면 `{ id, kind, state, trustedAt }` 배열을 낸다.

`revoke <id>`는 기록 하나를 지운다. 다음 실행에서 그 추출기나 렌더러는 다시 묻는다. 없는 ID면 `trust list`로 ID를 확인하라는 줄을 찍고 1로 끝난다. `--json`이면 `{ removed, id }`를 낸다.

### 툴체인이 없을 때

신뢰가 있어도 명령을 PATH에서 못 찾으면 그 추출기만 건너뛴다. `warnings`에 `<명령>를 찾을 수 없어 건너뜁니다`를 남기고 `skipped`에 `toolchain-missing`으로 넣는다. 오류가 아니라서 종료 코드는 0이다. 명령에 `/`가 들어 있으면 레포 루트 기준 경로로 보고 실행 권한이 있는지 본다.

### 명령 없이 돌리기

`toolchain` 내장 대부분은 툴체인이 내는 출력 파일을 옵션으로 받는다. CI에서 미리 뽑아 둔 파일을 주면 명령을 안 돌리므로 신뢰도 툴체인도 필요 없다. 명령 경로만 바꾸는 옵션도 있다.

| 추출기                       | 툴체인                 | 미리 뽑은 출력 옵션     | 명령 경로 옵션              |
| ---------------------------- | ---------------------- | ----------------------- | --------------------------- |
| `cargo-dependencies`         | `cargo`                | `metadataPath`          | `cargoPath`                 |
| `nuget-dependencies`         | `dotnet`               | `assetsPaths`           | `dotnet`                    |
| `swift-package-dependencies` | `swift`                | `manifestJsonPath`      | `swiftPath`                 |
| `go-public-api`              | `go`                   | `goListJsonPath`        | `goPath`                    |
| `rust-public-api`            | `cargo`                | `rustdocJson`           | `cargoPath`                 |
| `swift-public-api`           | `swift`                | `symbolGraphPath`       | `swiftPath`                 |
| `django-schema`              | `python3`              | `modelsJsonPath`        | `python`                    |
| `efcore-schema`              | `dotnet`               | `scriptPath`            | `dotnetPath`                |
| `azure-what-if`              | `az`                   | `whatIfJsonPath`        | `azPath`                    |
| `terraform-infrastructure`   | `terraform`            | `planJsonPath`          | `terraformPath`             |
| `tetragon-policies`          | `helm`이나 `kustomize` | `renderedManifestsPath` | `helmPath`, `kustomizePath` |
| `scip-file-references`       | `indexer`의 첫 낱말    | `index`                 | 없음                        |
| `command-output`             | `commands`마다 첫 낱말 | 없음                    | 없음                        |

- `efcore-schema`, `django-schema`, `azure-what-if`, `terraform-infrastructure`, `tetragon-policies`와 DI 셋(`nestjs-di`, `dotnet-di`, `spring-di`)은 예전에 뽑은 구조 문서를 `snapshot` 옵션으로도 받는다. 이때도 명령을 안 돌린다
- `tetragon-policies`는 `helm`이나 `kustomize` 옵션을 줬을 때만 명령을 돌린다. 둘 다 없으면 YAML만 읽는다
- `command-output`은 받은 명령을 돌리는 게 일이라 명령 없이 돌 수 없다

---

## 등록 파일과 사용자 추출기

레포마다 내장 추출기 설정을 바꾸거나 자기 추출기를 붙이는 파일이 `.gestalt-structure/config.json`이다. 스냅샷과 같은 디렉토리에 두고 함께 커밋한다. 파일이 없으면 내장 기본값으로 돈다.

```json
{
  "extractors": {
    "frontend-routes": {
      "options": {
        "pathKeys": ["path", "link"],
        "childrenKeys": ["children", "subItems"],
        "elementKeys": ["element", "layout"]
      }
    },
    "workspace-deps": {
      "exclude": ["apps/legacy/**"]
    }
  },
  "userExtractors": [
    {
      "id": "lists",
      "description": "lists 디렉토리의 목록 파일",
      "command": ["node", "tools/structure-lists.cjs"],
      "sources": ["lists/*.txt"]
    }
  ]
}
```

### extractors

추출기 ID별로 `sources`, `exclude`, `options`를 덮어쓴다. 셋 다 생략할 수 있다. 내장뿐 아니라 같은 파일의 사용자 추출기도 가리킬 수 있다.

- `sources`와 `exclude`는 기본값을 통째로 바꾼다. 기본값에 더하지 않는다
- 레지스트리에 없는 ID를 적으면 `등록 파일의 extractors에 모르는 추출기가 있습니다: <ID>`로 명령 전체가 실패한다. 오타를 조용히 넘기지 않으려는 것이다
- 옵션은 추출기마다 다르다. [내장 추출기](#내장-추출기)의 상세 절과 [명령 없이 돌리기](#명령-없이-돌리기)를 본다

### userExtractors

| 칸            | 필수 | 기본값                        | 설명                                                                          |
| ------------- | ---- | ----------------------------- | ----------------------------------------------------------------------------- |
| `id`          | 예   |                               | 소문자와 숫자, 하이픈. 내장 ID와 겹치면 `이미 등록된 추출기입니다`로 실패한다 |
| `command`     | 예   |                               | 실행 파일과 인자 배열. 비우면 실패한다                                        |
| `sources`     | 예   |                               | 읽을 파일 글롭. 여기 맞는 파일이 없으면 `notApplicable`이다                   |
| `exclude`     |      | 내장과 같은 `DEFAULT_EXCLUDE` | 뺄 글롭                                                                       |
| `version`     |      | `1`                           | 1 이상 정수. 캐시 키에 들어간다                                               |
| `family`      |      | `generic`                     | 내장 묶음 일곱 중 하나                                                        |
| `description` |      | `사용자 추출기 <id>`          | `list`에 나오는 한 줄 설명                                                    |
| `options`     |      | `{}`                          | 요청에 실어 보내는 값. `extractors.<id>.options`가 있으면 그 위에 덮는다      |
| `timeoutMs`   |      | `300000`(5분)                 | 넘기면 끊고 `errors`에 남긴다                                                 |

사용자 추출기는 늘 `riskTier: "toolchain"`이라 [신뢰](#신뢰-장치)가 있어야 돈다. `list`에는 내장과 함께 나온다.

### 실행 방식

`command`는 셸을 안 거치고 바로 실행한다. 파이프나 `&&`, 글롭 펼치기를 쓰려면 스크립트 파일로 빼서 등록한다. 현재 디렉토리는 작업 트리를 읽을 때 레포 루트, 커밋을 읽을 때 그 커밋을 푼 임시 디렉토리다. 그래서 스크립트는 받은 `files`를 현재 디렉토리 기준 상대 경로로 읽으면 두 경우 모두 맞는 내용이 나온다.

stdin으로 요청 JSON 하나가 들어온다.

```json
{
  "schemaVersion": 1,
  "extractor": "lists",
  "point": "worktree",
  "commit": null,
  "files": ["lists/menu.txt", "lists/tags.txt"],
  "options": {}
}
```

| 칸        | 내용                                                            |
| --------- | --------------------------------------------------------------- |
| `point`   | 작업 트리면 `worktree`, 커밋이면 커밋 sha                       |
| `commit`  | 커밋 sha. 작업 트리면 `null`                                    |
| `files`   | sources에 맞고 exclude에 안 맞는 파일. 레포 루트 기준 상대 경로 |
| `options` | `options` 칸 위에 `extractors.<id>.options`를 덮은 값           |

stdout에는 `{ "items": [...], "relations": [...] }`를 낸다. `relations`는 빼도 된다. [공통 형식](#공통-형식)의 문서 전체를 내도 되는데, 그때 `schemaVersion`과 `extractor`가 있으면 요청과 같아야 한다. 정렬과 ID 중복 검사는 실행기가 한다.

```js
// tools/structure-lists.cjs
const { readFileSync } = require('node:fs');

const request = JSON.parse(readFileSync(0, 'utf-8'));
const items = [];
const relations = [];
for (const file of request.files) {
  const name = file.replace(/^lists\//, '').replace(/\.txt$/, '');
  const listId = `list:${name}`;
  items.push({ id: listId, kind: 'list', name, path: file });
  const entries = new Set(
    readFileSync(file, 'utf-8')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  );
  for (const entry of entries) {
    const entryId = `entry:${name}#${entry}`;
    items.push({ id: entryId, kind: 'entry', name: entry, path: file });
    relations.push({
      id: `contains:${listId}->${entryId}`,
      kind: 'contains',
      from: listId,
      to: entryId,
    });
  }
}
process.stdout.write(JSON.stringify({ items, relations }));
```

### 출력 검사와 오류

출력이 틀리면 그 추출기만 `errors`에 남고 나머지는 계속 돈다. 메시지에 틀린 자리가 들어간다.

| 경우                                               | 메시지 예                                                                |
| -------------------------------------------------- | ------------------------------------------------------------------------ |
| 종료 코드가 0이 아니다                             | `node tools/structure-lists.cjs 실패 (종료 코드 1): <stderr 앞 다섯 줄>` |
| stdout이 JSON이 아니다                             | `stdout이 JSON이 아닙니다: ...`                                          |
| `items` 배열이 없다                                | `items 배열이 없습니다`                                                  |
| 항목의 `id`, `kind`, `name`이 빈 문자열이거나 없다 | `items[3].name가 빈 문자열이거나 문자열이 아닙니다`                      |
| `attributes`가 객체가 아니다                       | `items[3].attributes는 객체여야 합니다`                                  |
| 관계의 `id`, `kind`, `from`, `to`가 비었다         | `relations[0].to가 빈 문자열이거나 문자열이 아닙니다`                    |
| 문서 전체를 냈는데 `extractor`가 다르다            | `extractor가 other인데 등록한 ID는 lists입니다`                          |
| 항목이나 관계 ID가 겹친다                          | `항목 ID가 겹칩니다: <ID>`                                               |
| 관계 끝이 항목에 없다                              | `관계 <ID>의 끝 <ID>가 항목에 없습니다`                                  |

항목의 `path`는 생략할 수 있고 `attributes`는 빠지면 `{}`다. 등록 파일 자체가 틀렸으면(JSON이 아니거나 필수 칸이 없거나 타입이 다르면) 추출기 하나가 아니라 명령 전체가 실패한다. `userExtractors[0].command가 비었습니다`처럼 자리를 짚어 준다.

### 비교와 캐시

사용자 추출기 결과도 내장과 같은 비교기로 비교하고 스냅샷도 같은 방식으로 남는다. `diff`에서 base와 head가 둘 다 커밋이어도 등록 파일은 지금 작업 트리의 것을 쓴다. 두 시점을 같은 설정으로 뽑아야 설정 차이가 구조 변경으로 섞이지 않는다.

커밋 시점 결과는 캐시에 남는다. 캐시 키에는 `version`과 sources, exclude, 옵션 말고도 명령줄, 등록 옵션, 명령줄에 적은 스크립트 내용의 해시가 들어간다. 레포 안 경로는 [신뢰 지문](#신뢰-장치)과 같은 방식으로 해시하고 레포 밖 절대 경로는 1MiB 이하 파일만 해시한다. 그래서 커밋이 같아도 스크립트를 고치면 다시 뽑는다. 스크립트가 불러오는 다른 모듈은 해시하지 않으니 그쪽만 고쳤으면 `version`을 올린다.

---

## 스냅샷

지금 구조를 파일로 커밋해 두고 나중 구조와 비교하는 장치다. 기본 위치는 `.gestalt-structure/snapshots/<추출기 ID>.json`이다. 리뷰에 같이 올려야 하는 파일이라 gitignore 대상인 `.gestalt/` 밖에 둔다. 파일 내용은 직렬화한 문서 그대로다.

스냅샷 명령은 작업 트리를 읽는다. sources 파일이 없어 안 돈 추출기는 빈 구조로 본다. 그래서 해당 파일을 다 지운 변경도 잡힌다.

| 모드     | 하는 일                                                                                                                     | 실패 조건                              |
| -------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `adopt`  | 고른 추출기의 스냅샷을 전부 새로 쓴다                                                                                       | 추출 오류                              |
| `check`  | 스냅샷과 지금 구조를 바이트로 비교한다. 다르면 무엇이 바뀌었는지 비교 결과를 함께 보여준다                                  | `changed`나 `error`가 하나라도 있을 때 |
| `update` | adopt한 스냅샷 중 바뀐 것만 다시 쓴다. adopt 안 한 추출기는 새로 만들지 않는다. 레지스트리에 없는 ID의 스냅샷 파일은 지운다 | 추출 오류                              |

추출기마다 상태가 하나 붙는다.

| 상태        | CLI 표시    | 뜻                                                                   |
| ----------- | ----------- | -------------------------------------------------------------------- |
| `match`     | 같음        | 스냅샷과 같다                                                        |
| `changed`   | 바뀜        | 스냅샷과 다르다. 스냅샷 파일을 못 읽어도 여기로 온다                 |
| `unadopted` | 스냅샷 없음 | adopt한 적이 없다. 실패로 치지 않는다. 스냅샷을 쓸지는 레포가 고른다 |
| `error`     | 오류        | 추출이 실패했다                                                      |
| `skipped`   | 건너뜀      | 신뢰가 없거나 툴체인을 못 찾아 안 돈 추출기. 실패로 치지 않는다      |

```text
$ gestalt structure snapshot check
snapshot check 통과
  github-actions  스냅샷 없음  .gestalt-structure/snapshots/github-actions.json
  mcp-tools  스냅샷 없음  .gestalt-structure/snapshots/mcp-tools.json
  ...
```

`check`가 실패했는데 의도한 변경이면 `gestalt structure snapshot update`로 갱신하고 바뀐 스냅샷을 같이 커밋한다.

`update`는 스냅샷 디렉토리의 `.json` 파일 중 레지스트리(내장과 등록 파일의 사용자 추출기)에 없는 ID를 전부 지운다. `--extractor`로 일부만 골라도 마찬가지다. 고르지 않은 추출기의 스냅샷은 그대로 두지만 레지스트리에 아예 없는 이름은 지운다. 스냅샷 디렉토리에 다른 JSON 파일을 두지 않는다. 특히 `--dir .gestalt-structure`로 등록 파일과 같은 디렉토리를 주면 `update`가 `config.json`을 지운다. 기본 위치 `.gestalt-structure/snapshots`를 그대로 쓴다.

---

## 구조 그림

추출기 하나의 구조를 그림으로 그려 PNG로 쓴다. 표로는 안 보이는 모양(어느 종류에 항목이 몰렸는지, 바뀐 항목이 어디에 모였는지)을 한눈에 보려는 것이다. 그림은 [Blick 구조 그림 화면](./blick.md#구조-그림-화면)에 열어 사용자가 항목을 고르게 할 수도 있다.

`--base`를 주면 기본은 리뷰용 그림이다. 바뀐 항목과 영향 받는 항목, 그 부모만 묶음 카드로 그리고 나머지는 개수만 센다. 전부 보려면 `--all`을 준다. 리뷰와 로컬 PR의 [구조 변경 요약](./structure-rules.md)은 바뀐 추출기마다 이 명령 줄과 `ges_blick` 호출 줄을 맨 위에 붙인다.

```bash
gestalt structure render mcp-tools                     # 작업 트리의 mcp-tools 구조를 그린다
gestalt structure render mcp-tools --base origin/main  # origin/main 대비 바뀐 항목과 영향 받는 항목만 묶어 그린다
gestalt structure render mcp-tools --base origin/main --all  # 안 바뀐 항목까지 전부 그린다
gestalt structure render mcp-tools --base v1 --head v2 --out out/mcp.png
gestalt structure render mcp-tools --base origin/main --open  # Blick 화면에 열고 Ctrl+C까지 띄워 둔다
```

| 옵션              | 설명                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------- |
| `--base <ref>`    | 비교 기준. 주면 바뀐 항목과 영향 받는 항목만 그린다                                      |
| `--head <ref>`    | 그릴 시점. 비우면 작업 트리                                                              |
| `--all`           | `--base`를 줘도 안 바뀐 항목까지 전부 그린다                                             |
| `--renderer <id>` | 렌더러 ID. 비우면 [기본 렌더러](#기본-렌더러)를 고른다                                   |
| `--title <text>`  | 그림 제목. 기본은 추출기 ID                                                              |
| `--out <path>`    | PNG 경로. 비우면 `.gestalt/structure/renders/` 아래. `--open`과 같이 줘도 이 경로에 쓴다 |
| `--open`          | Blick 화면에 연다. 서버를 띄워 두고 Ctrl+C로 멈춘다                                      |
| `--no-cache`      | 커밋 시점 캐시를 안 쓴다                                                                 |

```text
$ gestalt structure render frontend-routes --base v1 --head v2
PNG: /path/to/repo/.gestalt/structure/renders/frontend-routes-9e4e6a02ccfc.png
바뀐 항목 5개와 영향 받는 항목 3개를 묶음 1개로 그렸어요. 안 바뀐 항목 12개는 뺐어요(전부 보려면 --all).
```

`--all`이나 한 시점 그림이면 `항목 340개 중 340개를 그렸고 변경은 51개예요.`처럼 옛 문구를 낸다. `--json`을 주면 `pngPath`, `extractor`, `renderer`, `scope`(`review`나 `all`), `items`, `drawnItems`, `changes`, `groups`(묶음 수)를 싣고 아래처럼 head만 그렸으면 `unchanged: true`도 싣는다.

### 그리는 내용

렌더러가 받는 입력은 구조 문서를 줄인 모델과 색이다.

| 칸          | 내용                                                                             |
| ----------- | -------------------------------------------------------------------------------- |
| `title`     | 그림 제목                                                                        |
| `extractor` | 추출기 ID                                                                        |
| `scope`     | `review`(바뀐 항목과 영향 받는 항목만)나 `all`(전부)                             |
| `items`     | 그린 항목. ID 순으로 정렬한다. 칸은 아래 표                                      |
| `relations` | `{ id, kind, from, to, change?, attributes? }[]`. 양 끝을 다 그린 관계만 싣는다  |
| `groups`    | 묶음. 칸은 아래 표                                                               |
| `omitted`   | `review`에서 뺀 항목, 관계, 묶음 수                                              |
| `theme`     | 배경, 글자, 선, 추가, 삭제, 변경 색. 디자인 시스템 토큰(`paper` 배경)에서 고른다 |

| 항목 칸                    | 내용                                                                                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `change`                   | `added`, `removed`, `changed`, `renamed`. `--base` 없이 그리면 없다                                                         |
| `previousName`             | 이름이 바뀐 항목의 옛 이름                                                                                                  |
| `fields`                   | 수정된 항목의 `{ field, before?, after? }[]`. 속성 전후 값                                                                  |
| `affected`                 | 자신은 안 바뀌었지만 바뀐 항목과 관계로 바로 이어진 항목                                                                    |
| `links`                    | 바뀐 항목과 잇는 관계 `{ relation, item, direction, change? }[]`                                                            |
| `risks`                    | 걸린 위험 규칙 `{ rule, level, reason? }[]`. 관계에도 같은 칸이 붙는다                                                      |
| `group`, `parent`, `depth` | 속한 묶음, 포함 관계의 부모, 묶음 안 들여쓰기 깊이                                                                          |
| `attributes`               | 지금 속성. 삭제된 항목은 지우기 전 속성이다. 안 바뀐 항목도 값을 그려야 하는 표나 막대 그림이 쓴다. 속성이 없으면 칸이 없다 |

| 묶음 칸      | 내용                                                                    |
| ------------ | ----------------------------------------------------------------------- |
| `id`, `name` | 묶음 ID와 이름. 이름은 자르지 않는다                                    |
| `basis`      | 묶은 기준. `item`(포함 사슬 맨 위 항목), `scope`(ID 범위), `kind`(종류) |
| `items`      | 그린 항목 ID                                                            |
| `counts`     | `added`, `removed`, `changed`, `renamed`, `affected` 개수               |
| `unchanged`  | 묶음 안에서 그리지 않은 항목 수                                         |
| `collapsed`  | 처음에 접힌 채로 그릴지                                                 |

- `--base`를 주면 head 문서에 `added`와 `changed`를 달고 base에만 있던 항목과 관계를 `removed`로 더한다
- 영향은 한 단계만 본다. 바뀐 항목과 포함이 아닌 관계로 바로 이어진 안 바뀐 항목이 `affected`다. 두 단계 너머까지 넣으면 의존이 많은 레포에서 그림이 다시 전체로 커져서다
- 묶음은 포함 관계(`contains`)의 맨 위 항목으로 나눈다. 포함 관계가 없으면 ID의 범위(`kind:범위:이름`의 범위, 파일 경로면 그 디렉토리)로, 그것도 없으면 종류로 나눈다
- `review`는 바뀐 항목과 영향 받는 항목이 8개를 넘는 묶음을 접은 채로 시작한다. 8개 이하면 펼친 채다. `all`은 묶음의 줄 수로 같은 기준을 건다. 접은 묶음은 PNG에서 개수와 대표 항목 세 줄, `외 N개`로 그린다. 삭제, 이름 바뀜, 수정, 추가, 영향 순으로 대표를 고른다
- 비교 범위에서 그 추출기의 sources가 하나도 안 바뀌었으면 diff가 없다. 이때는 head 시점 구조를 표시 없이 그리고 그렇게 그렸다고 알린다
- 그 시점에 추출기가 돌 파일이 없으면 그리지 않고 실패한다

### 렌더러

렌더러는 모델을 받아 도형 목록을 돌려주는 JS다. 내장과 사용자 렌더러가 같은 계약으로 같은 샌드박스에서 돈다. 내장이라고 호스트에서 바로 돌리면 계약이 내장에만 느슨해져서다.

| 렌더러                | 어디에                                                        | 그리는 모양                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `structure-groups`    | 내장(`--base` 기본)                                           | 묶음마다 카드 하나. 머리에 `+추가 ~수정 -삭제 영향` 개수와 그리지 않은 항목 수를 적고 줄마다 종류와 속성 변화를 두 줄까지 적는다. 영향 줄은 점선, 삭제 줄은 짧은 점선 테두리다. 최대 3열로 쌓고 캔버스 높이를 넘는 묶음은 그리지 않고 개수만 적는다                                                                                                                                                                                                                                                                                                                                                                                                  |
| `structure-graph`     | 내장(포함이 아닌 관계가 있을 때 기본)                         | 묶음을 경계 상자로 그리고 층마다 한 줄씩 위에서 아래로 쌓는다. 관계는 행 사이 통로를 타고 꺾이는 직각선으로 잇고 한 카드에서 나가는 선은 출발점 하나를 같이 쓰다가 통로의 가로선에서 갈라진다. 같은 묶음 쌍의 관계는 화살표 하나로 합치고 `×N`을 단다. 경계 안 관계는 상자 안에서 줄을 나눠 쌓는다. 종류로만 묶인 항목은 카드 하나씩 따로 둔다. 안 바뀐 묶음은 접힌 요약 카드로 그리고 그림이 캔버스를 넘으면 변경이 적은 묶음부터 접는다. 한 층이 1500px을 넘으면 다음 줄로 넘긴다. 관계가 없는 묶음은 아래에 따로 모은다                                                                                                                           |
| `structure-api`       | 내장(공개 API와 라우트 추출기, 시그니처가 바뀐 `--base` 기본) | 묶음(진입점, 도구, 라우트 범위)마다 절 하나를 두고 항목 하나를 두 칸 행으로 그린다. 왼쪽 칸에 이름과 종류, `+ 추가` 같은 상태 칩과 `위험 높음` 같은 등급 칩을 둔다. 오른쪽 칸에 시그니처 전후를 `- 전`, `+ 후` 알약으로 놓고 시그니처가 없는 항목은 바뀐 속성을 알약으로 적는다. 위험 이유는 그 아래 등급 색으로 적는다. 안 바뀐 행은 칩과 알약 없이 시그니처나 대표 속성을 흐리게 적는다. 위험이 걸린 묶음을 먼저 둔다                                                                                                                                                                                                                              |
| `structure-er`        | 내장(DB 스키마 추출기)                                        | 테이블 하나를 카드 하나로 그리고 줄마다 칸 이름과 타입을 적는다. 칸 앞에 `PK`, `FK`, `UK`를 단다. 외래키는 FK 칸 줄에서 대상 테이블의 PK 줄로 직각선을 긋고 칸 타입이 enum 이름이면 enum 카드까지 점선으로 잇는다. 참조 받는 테이블을 왼쪽 열에 두고 enum은 맨 오른쪽 열이다. 대상 PK 줄을 안 그렸으면 카드 머리로 잇는다. 리뷰 범위에서는 카드 바닥에 안 그린 칸 수를 적는다. 칸은 카드당 40줄까지(접힌 묶음은 6줄) 그리고 위험, 바뀐 칸, PK, FK 순으로 남기며 넘친 칸은 카드 바닥에 `외 N개`로 적는다. 열은 10개까지 세우고 외래키 사슬이 그보다 깊으면 남은 테이블을 마지막 테이블 열에 모은다. 지운 칸과 enum 값에는 취소선을 긋는다             |
| `structure-policy`    | 내장(`tetragon-policies`)                                     | 정책마다 절 하나를 두고 머리에 이름과 경로, 범위 속성, `적용 대상` 칩을 적는다. 그 아래 표의 행은 정책이 거는 훅 하나이고 칸은 규칙, 효과, 조건, 변경이다. 효과와 조건은 `actions`, `selectors`, `args` 값을 칩으로 늘어놓고 바뀐 값만 변경 색을 칠한다. 바뀐 행은 행 전체를 변경 색으로 칠하고 왼쪽에 `+ ~ -` 기호를 둔다. 정책에 안 걸린 항목(워크로드)은 맨 아래 절에 걸린 정책 칩과 함께 적는다                                                                                                                                                                                                                                                  |
| `structure-chips`     | 내장(`github-agentic-workflows`)                              | 워크플로 하나를 카드 하나로 그려 세 열 중 가장 낮은 열에 차례로 올린다. 카드 머리에 이름과 상태, 경로, 이 항목을 묶는 쪽을 적는다. 목록 속성(`triggers`, `tools`, `network`, `permissions` 같은 것)과 나가는 관계(`imports`)는 소제목 아래 칩으로, 한 값짜리 속성은 맨 아래 `설정` 칩으로 늘어놓는다. 바뀐 한 값 속성은 `engine copilot → claude`처럼 앞뒤를 한 칩에 적는다. 워크플로가 없으면 관계의 대상이 아닌 항목을 카드로 세운다                                                                                                                                                                                                               |
| `structure-bars`      | 내장(`code-statistics`)                                       | `code`, 없으면 `lines`, 그것도 없으면 처음 나온 숫자 속성을 기준으로 큰 값부터 가로 막대를 세운다. 바뀐 항목은 앞뒤가 겹치는 몫을 회색으로 깔고 늘어난 몫은 추가 색으로, 줄어든 몫은 점선 윤곽으로 그리고 `+4` 같은 차이를 적는다. 막대 아래에 파일, 주석, 빈 줄, 테스트 숫자를 적는다. 리뷰 범위에서는 머리에 합계 대신 바뀐 몫의 합을 적는다                                                                                                                                                                                                                                                                                                       |
| `structure-text-diff` | 내장(`command-output`)                                        | 항목마다 `$ 명령` 머리를 두고 `output` 같은 여러 줄 글자 속성을 앞뒤 줄 번호와 함께 줄 단위로 비교한다. 앞뒤 같은 줄을 떼어 낸 가운데를 최장 공통 부분열로 비교한다. 가운데가 한쪽이라도 400줄을 넘거나 두 줄 수의 곱이 4만을 넘으면 지운 줄 다음에 추가한 줄을 통째로 적는다. 항목 하나는 120줄까지 적고 넘친 줄은 `… 지운 줄 N개 더`, `… 추가한 줄 N개 더`로 센다. 리뷰 범위에서는 바뀐 줄 앞뒤 두 줄만 남기고 나머지는 `… 같은 줄 N개`로 접는다. 안 바뀐 출력은 40줄까지 적는다                                                                                                                                                                   |
| `structure-packing`   | 내장(`repository-map`)                                        | `item.parent`로 이은 계층을 원 안에 원으로 담는다. 잎 원의 넓이는 `lines`, 없으면 `size`에 비례한다. 형제 원은 큰 것부터 놓는다. 새 원은 바깥쪽에 이미 놓인 원 두 개에 함께 닿게 놓는다. 그런 자리가 여럿이면 가운데에 가장 가까운 곳을 고른다. 한 부모 아래 80개를 넘으면 남은 것을 `외 N개` 원 하나로 합친다. 원이 3,000개를 넘으면 가장 작은 잎부터 부모마다 `외 N개` 원 하나로 묶는다. 잎이 하나뿐인 부모는 묶지 않는다. 부모 사슬이 120단을 넘으면 그 아래를 `외 N개` 원 하나로 합친다. 화면에서 반지름이 2px보다 작은 원은 그 안을 그리지 않는다. 부모가 서로를 가리키는 항목은 맨 위에 둔다. 오른쪽에 바뀐 항목을 경로와 바뀐 속성으로 적는다 |
| `structure-columns`   | 내장(한 시점, `--all` 기본)                                   | 항목을 종류별 열로 세우고 관계를 곡선으로 잇는다. 바뀐 항목을 열 위쪽에 먼저 둔다. 한 열이 40행을 넘으면 옆 열로 넘기고 600개를 넘으면 남은 개수만 적는다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 사용자 렌더러         | `.gestalt-structure/renderers/<id>.js`                        | 레포가 정한다. 파일 이름이 ID다                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

#### 기본 렌더러

`--renderer`를 비우면 내장 추출기는 추출기와 묶음(family)에 정해 둔 그림을 먼저 고른다. Projections가 추출기마다 기본 렌더러를 정해 두는 것과 같다.

| 추출기                                                                                                              | 렌더러                |
| ------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 묶음이 `public-api`나 `routes`인 내장 추출기 (`ts-public-api`, `mcp-tools`, `rails-routes`, `openapi-spec` 같은 것) | `structure-api`       |
| 묶음이 `db-schema`인 내장 추출기 (`prisma-schema`, `rails-schema`, `django-schema` 같은 것)                         | `structure-er`        |
| `tetragon-policies`                                                                                                 | `structure-policy`    |
| `github-agentic-workflows`                                                                                          | `structure-chips`     |
| `code-statistics`                                                                                                   | `structure-bars`      |
| `command-output`                                                                                                    | `structure-text-diff` |
| `repository-map`                                                                                                    | `structure-packing`   |

정해 둔 그림이 없는 추출기와 사용자 추출기는 모델을 보고 위에서부터 맞는 줄을 고른다. 사용자 추출기는 묶음을 적어도 이 기준을 받는다.

| 모델                                                                                     | 렌더러              |
| ---------------------------------------------------------------------------------------- | ------------------- |
| `--all` 없이 `--base`로 비교했고 바뀐 항목 중 `attributes.signature` 전후가 실린 게 있다 | `structure-api`     |
| 그린 항목 사이에 포함(`contains`, `has-field` 같은 부모 자식)이 아닌 관계가 있다         | `structure-graph`   |
| 그런 관계가 없고 `--base`로 비교했다                                                     | `structure-groups`  |
| 그런 관계가 없고 한 시점이나 `--all`이다                                                 | `structure-columns` |

`structure-graph`의 배치는 [GitHub Next Projections](https://github.com/githubnext/projections)(MIT)의 graph 렌더러를 참고했다. 경계 안을 펼치고 바깥 묶음은 요약 카드로 접는 방식, 카드 쌍마다 화살표를 하나로 합치는 방식이 거기서 왔다. `structure-api`는 같은 레포의 API 렌더러와 라우트 그림에서 행을 두 칸으로 나누고 시그니처 전후를 알약으로 놓는 방식을 가져왔다. `structure-er`은 ER 렌더러에서 칸 줄끼리 외래키 선을 잇고 enum 참조를 점선으로 긋는 방식을 가져왔다. `structure-policy`는 정책 표에서 규칙마다 효과와 조건을 칩으로 늘어놓는 방식을, `structure-chips`는 워크플로 카드에서 소제목 아래 칩을 다는 방식을, `structure-bars`는 언어별 코드 줄을 보여주는 막대를, `structure-text-diff`는 명령 출력의 줄 diff를, `structure-packing`은 레포 지도의 원 채우기를 가져왔다. 코드는 어느 것도 가져오지 않고 샌드박스 계약에 맞춰 새로 썼다.

`structure-columns`를 뺀 내장 렌더러 아홉 개는 같은 틀을 쓴다. 이 틀도 Projections의 카드와 요약 띠를 참고했다.

- 바탕에 점 격자를 깔고 제목과 요약은 맨 아래 띠에 둔다. 띠 왼쪽에 위험 등급별 개수와 `+추가 ~수정 -삭제 영향` 개수를, 오른쪽 끝에 그림 제목을 적는다. `structure-graph`는 관계 종류별 개수도 띠에 붙인다
- `structure-groups`와 `structure-graph`의 카드는 위에 종류를 작게, 그 아래 이름을 고정폭 굵은 글자로 적고 아래 띠에 `+ 추가`, `~ 수정`, `- 삭제` 같은 상태와 `위험 높음` 같은 등급을 적는다. 삭제된 이름에는 취소선을 긋는다
- `structure-api`는 이름과 시그니처 알약을 고정폭으로 적고 삭제된 이름에는 취소선을 긋는다
- `structure-er`은 테이블과 칸 이름, 타입을 고정폭으로 적고 PK 칸 이름을 굵게 쓴다. 리뷰 범위에서는 외래키 관계 양 끝을 다 그린 경우만 FK 표시와 선이 나온다
- `structure-policy`, `structure-chips`는 칩을 고정폭으로 적는다. 새로 든 값은 `+ `를 붙여 추가 색으로, 빠진 값은 기호 없이 취소선만 긋는다. 기호까지 줄이 그어지면 읽기 어려워서다. `structure-chips`는 새로 든 카드면 카드 색이 추가를 말하니 칩마다 `+`를 다시 달지 않는다. `structure-policy`는 새로 든 훅 행에도 칩마다 `+`를 단다
- `structure-policy`는 정책과 훅, 적용 대상을 `hooks`와 `applies-to` 관계로 잇는다. 리뷰 범위에서는 안 바뀐 워크로드를 안 그리므로 `적용 대상` 칩이 빠질 수 있다

내장 렌더러는 위험 규칙에 걸린 항목에 등급과 이유를 등급 색으로 적는다. 그래프는 위험이 걸린 관계의 화살표를 굵게 긋고 등급 색으로 칠한다. 규칙은 [`structure-rules.md`](./structure-rules.md)에 있다.

사용자 렌더러 ID는 영소문자와 숫자로 시작하고 영소문자, 숫자, `.`, `_`, `-`로 64자까지다. 이 꼴에 안 맞는 파일은 목록에 안 나온다. 내장과 ID가 겹치면 오류다.

렌더러 코드는 전역 함수 `render(input)`을 정의하고 그림 객체를 돌려준다.

```js
function render(input) {
  var t = input.theme;
  return {
    width: 640,
    height: 40 + input.items.length * 30,
    background: t.background,
    shapes: input.items.map(function (item, i) {
      return { type: 'text', x: 16, y: 32 + i * 30, text: item.name, fill: t.text, item: item.id };
    }),
  };
}
```

- 도형은 `rect`, `line`, `path`, `circle`, `text` 다섯 가지다
- `text`는 `font: 'mono'`를 주면 고정폭 글꼴로, `strike: true`를 주면 취소선을 그어 그린다. 코드 이름과 시그니처는 고정폭으로, 삭제된 이름은 취소선으로 적는 데 쓴다. `font`는 `sans`(기본)나 `mono`만 받는다
- 도형에 `item`(구조 항목 ID)을 달면 Blick 화면에서 그 도형을 눌러 항목을 고를 수 있다. `item`이 없는 도형은 고를 수 없다
- 렌더러는 SVG 글자를 만들지 않는다. Gestalt가 도형마다 정해 둔 칸만 골라 이스케이프해서 SVG를 쓴다. 그래서 렌더러가 `<image href>`나 `<script>`, 바깥 `url()`을 넣을 수 없다
- 색은 `#`으로 시작하는 16진수(3~8자리)나 `none`, `transparent`만 받는다. 캔버스 한 변은 6000px, 도형은 2만 개까지다. 정해 둔 칸 밖의 값은 버리고 형식이 틀린 값은 렌더러 오류로 본다

### 샌드박스

렌더러는 QuickJS를 WebAssembly로 띄운 샌드박스(`quickjs-emscripten`)에서 돈다. Node와 힙을 나누지 않고 호스트 함수를 하나도 넘기지 않아서 렌더러 안에는 `require`, `process`, `fetch`, 타이머, 모듈 로더가 없다. 입력은 JSON 글자로 들어가고 출력도 JSON 글자로만 나온다. Node의 `vm`은 같은 프로세스 객체에 닿을 길이 있어 쓰지 않는다.

| 상한      | 값        |
| --------- | --------- |
| 실행 시간 | 5초       |
| 힙        | 64MiB     |
| 스택      | 1MiB      |
| 출력 JSON | 8MiB 글자 |

상한을 넘기거나 렌더러가 던지면 그 실행만 실패한다(`RENDER_FAILED`). 렌더러마다 런타임을 새로 만들어 앞 실행의 상태가 남지 않는다.

PNG는 `sharp`로 굽는다. 렌더러가 쓴 SVG가 아니라 Gestalt가 도형에서 만든 SVG만 굽는다. 렌더러 SVG를 그대로 구우면 librsvg가 `file://` 같은 바깥 자원을 읽을 수 있어서다.

### 렌더러 신뢰

샌드박스 안이라도 남의 브랜치가 넣은 코드를 말없이 돌리지 않는다. [추출기 신뢰](#신뢰-장치)와 같은 저장소를 쓰지만 판정이 조금 다르다.

| 렌더러                                | 판정                                                          |
| ------------------------------------- | ------------------------------------------------------------- |
| 내장                                  | 늘 돈다                                                       |
| 기본 브랜치의 같은 경로와 내용이 같다 | 리뷰를 거쳐 머지된 코드로 보고 돈다                           |
| 기억한 신뢰의 지문이 지금 코드와 맞다 | 돈다                                                          |
| 그 밖                                 | CLI는 아래 순서로 정하고 MCP는 실패한다(`RENDERER_UNTRUSTED`) |

CLI가 신뢰를 정하는 순서는 이렇다.

1. `--trust`를 줬으면 이번 실행에서 믿는다. 기억하지 않는다
2. 사람이 터미널 앞에 있고 `--json`이 아니면 한 번 묻는다. 승인하면 기억한다
3. 그 밖에는 실패하고 1로 끝난다

- 기본 브랜치는 `origin/HEAD`가 가리키는 브랜치를 먼저 보고 없으면 `origin/main`, `main`, `origin/master`, `master` 순으로 찾는다. 하나도 없으면 사용자 렌더러는 늘 신뢰가 있어야 돈다
- 지문은 렌더러 코드의 sha256 앞 16자다. 추출기 신뢰와 달리 명령줄이 아니라 코드 내용을 믿는 것이라 코드를 한 글자라도 고치면 다시 묻는다
- 기록은 `~/.gestalt/structure-trust.json`에 `renderer:<id>` 키로 남는다. 추출기 ID와 안 겹치게 앞에 붙인다. `trust list`에도 같은 ID로 나오고 `trust revoke renderer:<id>`로 지운다
- 추출기는 신뢰가 없으면 건너뛰고 0으로 끝나지만 렌더러는 실패한다. 렌더러 없이는 그릴 게 없어서다

### PNG 저장과 비교

PNG는 기본으로 `<레포>/.gestalt/structure/renders/<추출기>-<SVG sha256 앞 12자>.png`에 쓴다. 같은 그림은 같은 파일 이름이 된다. `.gestalt/`는 gitignore 대상이라 커밋되지 않는다. `--out`을 주면 그 경로에 쓴다.

같은 입력으로 두 번 그리면 같은 SVG가 나오고 같은 머신에서는 같은 픽셀이 된다. 두 PNG가 같은 그림인지는 `packages/code-graph/src/structure/render/png-compare.ts`의 `comparePng`가 픽셀로 본다. 파일 바이트를 비교하지 않는 건 인코더 설정이나 메타데이터만 달라도 바이트가 달라져서다. 크기가 다르면 넓은 쪽 픽셀 전부를 다른 픽셀로 센다. 이 비교를 부르는 CLI 명령은 아직 없다.

---

## sweep

커밋 범위에서 구조를 크게 바꾼 커밋을 찾는다. `base..head` 커밋을 하나씩 첫 부모와 비교해 바뀐 항목과 관계 수를 세고 많이 바꾼 커밋부터 세운다.

```bash
gestalt structure sweep v1.0.0          # v1.0.0..HEAD
gestalt structure sweep v1.0.0 v2.0.0 --limit 50
gestalt structure sweep origin/main --extractor mcp-tools ts-public-api
gestalt structure sweep v1.0.0 --bookmark-top 3   # 상위 3개 커밋을 북마크로 저장한다
```

| 옵션                       | 기본값  | 설명                                         |
| -------------------------- | ------- | -------------------------------------------- |
| `--limit <n>`              | 200     | 최근 커밋부터 이만큼만 본다                  |
| `--bookmark-top <n>`       | 꺼짐    | 상위 n개 커밋을 [북마크](#북마크)로 저장한다 |
| `--bookmark-prefix <name>` | `sweep` | 저장할 북마크 이름 앞부분                    |
| `--no-cache`               | 꺼짐    | 커밋 시점 캐시를 안 쓴다                     |

```text
$ gestalt structure sweep origin/main --limit 4
<base sha>..<head sha> 커밋 12개 중 4개를 봤어요.
오래된 커밋 8개는 --limit에 걸려 안 봤어요.
1. 1a2b3c4  변경 23  feat(cli): structure 명령 추가
   mcp-tools 23
2. 5d6e7f8  변경 21  feat(mcp): 새 도구 등록
   mcp-tools 21
```

- 순서는 변경 수가 많은 순이고 같으면 오래된 커밋이 먼저다. 변경이 0인 커밋은 사람이 읽는 출력에서 빠지고 `--json`에는 남는다
- 머지 커밋도 첫 부모와 비교한다. "이 구간에서 구조가 어디서 크게 바뀌었나"를 찾는 용도라서다
- 부모가 없는 루트 커밋은 비교하지 못하고 `rootCommits`에 따로 남는다
- 커밋마다 바뀐 파일이 sources에 걸린 추출기만 돌고 부모 쪽 결과는 캐시를 다시 쓴다. 커밋 수만큼 전체 추출을 하지는 않는다
- 비교 중에 오류가 난 추출기는 그 커밋의 `errors`에 남고 변경 수에서 빠진다. 오류가 하나라도 있으면 순위는 그대로 내고 1로 끝난다

`--json` 출력은 이렇다.

| 칸             | 내용                                                                                          |
| -------------- | --------------------------------------------------------------------------------------------- |
| `base`, `head` | 풀어낸 커밋 SHA                                                                               |
| `commits`      | `{ sha, parent, subject, changes, byExtractor, errors }[]`. `byExtractor`는 0인 추출기를 뺀다 |
| `total`        | 범위 안 커밋 수                                                                               |
| `omitted`      | `--limit`에 걸려 안 본 오래된 커밋 수                                                         |
| `rootCommits`  | 부모가 없어 비교하지 못한 커밋                                                                |
| `bookmarks`    | `--bookmark-top`을 줬을 때만. `saved`(저장한 북마크)와 `existing`(이름이 있어 건너뛴 것)      |

`--bookmark-top`은 변경이 큰 커밋부터 n개를 북마크로 바꾼다. 북마크는 추출기 하나를 그리므로 그 커밋에서 가장 많이 바뀐 추출기를 고르고 같으면 ID가 앞선 쪽을 고른다. 이름은 `<prefix>-<sha 7자>`, base는 첫 부모, head는 그 커밋, 메모는 커밋 제목이다. 같은 이름이 이미 있으면 덮지 않고 건너뛴다.

---

## 북마크

비교 지점(base, head, 추출기, 렌더러)을 이름으로 저장해 두고 나중에 같은 그림을 다시 연다. 세션을 다시 시작해도 남는다.

```bash
gestalt structure bookmark save api-v2 --base v1.0.0 --head v2.0.0 --extractor ts-public-api --note "v2 공개 API"
gestalt structure bookmark list
gestalt structure bookmark open api-v2      # 그림을 그려 Blick 화면에 연다
gestalt structure bookmark remove api-v2
```

| 명령            | 옵션                                                                             |
| --------------- | -------------------------------------------------------------------------------- |
| `save <name>`   | `--base`(필수), `--extractor`(필수), `--head`, `--renderer`, `--note`, `--force` |
| `list`          | 없음                                                                             |
| `remove <name>` | 없음                                                                             |
| `open <name>`   | `--renderer`(북마크의 렌더러 대신 쓴다), `--trust`                               |

네 명령 다 `--repo-root`와 `--json`을 받는다.

- `--head`를 비우면 열 때의 작업 트리를 그린다
- ref는 받은 그대로 저장한다. 브랜치 이름을 넣으면 다시 열 때 그 브랜치 끝을 그린다. 고정된 그림을 원하면 커밋 SHA나 태그를 넣는다
- 이름은 앞뒤 공백을 떼고 100자까지다. 제어 문자는 못 넣는다. 같은 이름이 있으면 `--force` 없이는 실패한다
- `open`은 `render --open`과 같이 그림을 그려 Blick에 열고 Ctrl+C까지 서버를 띄워 둔다. 에이전트는 `ges_blick`의 `open_projection`에 `bookmark`를 넘겨 같은 일을 한다

북마크 파일은 `<메인 체크아웃>/.gestalt/structure/bookmarks.json`이다. 워크트리 여럿이 같은 레포를 보므로 git common dir 옆에 두고 같이 쓴다. git 레포가 아니면 레포 루트 아래에 둔다.

```json
{
  "version": 1,
  "bookmarks": [
    {
      "name": "api-v2",
      "base": "v1.0.0",
      "head": "v2.0.0",
      "extractor": "ts-public-api",
      "note": "v2 공개 API",
      "createdAt": "2026-12-10T01:23:45.678Z"
    }
  ]
}
```

- 이름 순으로 정렬해 쓴다
- 파일이 JSON이 아니거나 `version`이 다르면 고쳐 쓰지 않고 실패한다. 깨진 파일을 덮어 북마크를 잃지 않으려는 것이다
- 칸이 빠진 기록은 읽을 때 건너뛴다

---

## 추출기 추가하기

레포 하나에서만 쓸 추출기라면 코드를 고치지 말고 [사용자 추출기](#등록-파일과-사용자-추출기)로 등록한다. 아래는 Gestalt에 내장 추출기를 더하는 순서다.

1. **계약을 구현한다.** `packages/code-graph/src/structure/extractors/<id>.ts`에 `Extractor`를 만든다(`extractor.ts`). 묶음 안에서 비슷한 추출기를 여럿 찍어 내는 경우는 `families/<묶음>.ts`에 `defineFamily`로 둔다.

   | 칸                           | 설명                                                                                                  |
   | ---------------------------- | ----------------------------------------------------------------------------------------------------- |
   | `id`                         | 소문자와 숫자, 하이픈. 스냅샷 파일 이름에 그대로 쓴다                                                 |
   | `family`                     | `dependency-manifest`, `public-api`, `db-schema`, `routes`, `di-graph`, `infra-ci`, `generic` 중 하나 |
   | `riskTier`                   | 파일만 읽으면 `read-only`, 외부 명령을 돌리면 `toolchain`                                             |
   | `toolchain`                  | `toolchain`일 때 필요한 명령 이름. 빠지면 등록할 때 오류다                                            |
   | `executesToolchain(options)` | 선택. 미리 뽑은 출력 옵션이 있으면 `false`를 돌려준다. 그때는 신뢰를 안 묻는다                        |
   | `isConfigured(options)`      | 선택. 옵션을 줘야 도는 추출기면 그 옵션이 있는지 돌려준다. `false`면 `notApplicable`이다              |
   | `description`                | 한 줄 설명                                                                                            |
   | `sources`                    | 읽는 파일 글롭. 비우면 등록할 때 오류다                                                               |
   | `exclude`                    | 뺄 글롭. 보통 `DEFAULT_EXCLUDE`를 펼쳐 쓴다                                                           |
   | `version`                    | 1 이상 정수. 출력 형식이나 규칙을 바꾸면 올린다. 캐시 키에 들어간다                                   |
   | `extract(ctx)`               | `{ items, relations }`를 돌려준다. 동기와 비동기 둘 다 된다                                           |

   `ctx`에는 읽는 시점(`source`), 이미 거른 파일 목록(`files`), 옵션(`options`)이 들어온다. 신뢰를 거친 `toolchain` 추출기에는 명령을 돌리는 `toolchain`도 들어온다. `ctx.toolchain.run(명령, 인자)`는 레포 루트나 커밋을 푼 임시 디렉토리에서 돈다. 파일은 `ctx.source.readFile(path)`로 읽는다. 작업 트리인지 커밋인지는 추출기가 몰라도 된다. ID는 `stableId()`와 `relationId()`로 만든다. 정렬은 실행기가 하므로 추출기는 순서를 신경 쓰지 않아도 된다. 다만 배열 속성의 순서와 Map 순회 순서는 실행마다 같아야 한다

2. **등록한다.** `extractors/index.ts`의 `builtinExtractors`에 넣는다. CLI와 MCP는 이 목록으로 만든 레지스트리(`createBuiltinRegistry()`)에 등록 파일의 사용자 추출기를 더해 쓴다. `extractors/catalog.ts`의 `EXTRACTOR_CATALOG`에도 ID와 묶음, riskTier, 툴체인 이름을 적는다. `catalog.test.ts`가 둘을 맞대어 보고 어긋나면 실패한다
3. **fixture를 만든다.** `packages/code-graph/tests/fixtures/structure/<묶음>/<id>/repo/`에 예제 레포를 둔다. 옵션을 줘야 도는 추출기는 같은 자리에 `options.json`을 둔다. 처음 들어온 다섯 종은 묶음 없이 `<id>/`에 있다. 테스트는 `tests/unit/structure/families/<묶음>.test.ts`나 `tests/unit/structure/extractors/<id>.test.ts`에서 `expectFixtureMatches(추출기)`를 부른다. 기대 JSON(`expected.json`)은 아래 명령으로 뽑는다. 뽑은 JSON을 눈으로 확인하고 커밋한다

   ```bash
   pnpm structure:fixtures:update
   ```

   `UPDATE_STRUCTURE_FIXTURES=1`로 vitest를 돌리는 스크립트다. 켜져 있으면 비교하지 않고 지금 출력으로 덮어쓴다

4. **determinism은 따로 안 써도 된다.** `builtin-determinism.test.ts`가 `builtinExtractors` 전부를 돌면서 fixture 레포와 `expected.json`이 있는지, fixture에서 추출기가 실제로 도는지, 두 번 돌린 출력이 바이트까지 같은지 본다. 새 추출기를 등록만 하면 여기 걸린다

---

## 한계

- **`ts-public-api`는 정적으로 찾을 수 있는 패키지만 본다.** 워크스페이스 패키지와 tsconfig `paths`, `project.json`으로 잡히지 않는 디렉토리는 안 나온다. 진입점을 못 찾은 패키지도 건너뛴다
- **`mcp-tools`는 정적으로 풀리는 이름만 읽는다.** 도구 이름이 문자열 리터럴이나 그걸 가리키는 const가 아니면 건너뛴다. zod가 아닌 스키마는 칸을 못 읽는다
- **TypeScript ORM 추출기는 정적으로 적은 모델만 읽는다.** 칸 정의를 함수로 만들어 펼치거나 다른 패키지에서 들여온 상수로 이름을 정하면 건너뛴다. Sequelize 연관은 같은 레포에서 정의를 찾은 모델끼리만 잇는다. 마이그레이션 파일은 안 읽어서 DB에 실제로 걸린 상태와 다를 수 있다
- **GraphQL 리졸버는 라우트로 안 잡힌다.** 라우트 묶음은 HTTP 라우트와 화면 라우트만 본다
- **Next.js 파일 기반 라우트를 안 읽는다.** `frontend-routes`는 코드에 적은 라우트만 본다. `app/`이나 `pages/` 아래 파일 위치로 정해지는 경로는 안 나온다
- **신뢰 지문은 명령줄에 적은 파일만 해시한다.** 스크립트가 불러오는 다른 모듈이나 `package.json` 스크립트 뒤에 숨은 파일을 고치면 다시 묻지 않는다. 그런 변경은 리뷰로 막는다
- **사용자 추출기 캐시 키는 명령줄에 적은 파일만 해시한다.** 스크립트가 불러오는 모듈이나 1MiB를 넘는 레포 밖 파일만 고쳤으면 `version`을 올려야 옛 결과가 안 나온다
- **`snapshot update --dir .gestalt-structure`는 등록 파일을 지운다.** `update`가 디렉토리의 JSON 중 추출기 ID가 아닌 파일을 지워서다. 기본 위치 `.gestalt-structure/snapshots`는 안전하다
- **스냅샷은 작업 트리에서만 쓴다.** 특정 커밋의 구조를 스냅샷과 비교하려면 그 커밋을 체크아웃한다
- **`diff`는 merge-base를 안 잡는다.** [예시](#예시)의 마지막 문단을 본다
- **같은 PNG는 같은 머신에서만 보장한다.** 글꼴과 librsvg 버전이 다르면 같은 SVG도 픽셀이 달라질 수 있다. 머신을 넘어 비교하려면 SVG나 구조 문서를 비교한다
- **`structure-columns`는 600개를 넘는 항목을 안 그린다.** 넘친 항목은 개수만 적고 Blick에서 고를 수도 없다. 항목이 많은 추출기는 비교 그림(`--base`)으로 바뀐 항목과 영향 받는 항목만 묶어 본다. `structure-groups`는 캔버스 높이를 넘는 묶음을 통째로 빼고 개수만 적는다
- **sweep은 머지 커밋을 첫 부모 기준으로만 본다.** 머지로 들어온 브랜치 안 커밋은 범위에 있으면 따로 세지만 머지 커밋 자체의 변경은 첫 부모 대비 전체다
