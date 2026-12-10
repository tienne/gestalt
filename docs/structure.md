# 구조 추출

레포에서 구조를 뽑아 공통 형식 하나로 담고 두 시점을 비교한다. 구조란 패키지 사이 의존, TypeScript 공개 API, GitHub Actions 잡, MCP 도구 입력, 플러그인 자산처럼 이름으로 가리킬 수 있고 바뀌면 리뷰어가 알아야 하는 것들이다.

코드 그래프 패키지(`packages/code-graph/src/structure/`)에 있고 그래프 DB는 안 쓴다. 레포 파일을 바로 읽는다. 커밋 시점은 체크아웃 없이 git 객체에서 읽어서 작업 트리를 건드리지 않는다.

"구조 추출, 공통 형식, 비교"로 이어지는 흐름은 [githubnext/projections](https://github.com/githubnext/projections)의 아이디어를 가져와 직접 구현했다. 그 CLI를 부르지는 않는다.

**이럴 때 쓴다.**

- PR이 공개 API 시그니처나 MCP 도구 입력 칸, CI 잡 순서를 바꿨는지 diff 대신 구조 단위로 보고 싶을 때
- 구조 스냅샷을 커밋해 두고 의도하지 않은 구조 변경을 검사로 잡고 싶을 때
- 에이전트가 낯선 레포의 패키지 구성과 도구 목록을 JSON 한 벌로 받아야 할 때

---

## 명령

`gestalt structure` 아래에 하위 명령이 있다. 명령 이름은 임시다. 구조 추출 기반이 자리 잡으면 다시 정한다(`src/cli/index.ts`의 주석).

| 명령                 | 하는 일                                                                            |
| -------------------- | ---------------------------------------------------------------------------------- |
| `list`               | 내장 추출기 목록                                                                   |
| `extract`            | 한 시점의 구조를 뽑고 추출기별 시간을 낸다                                         |
| `diff <base> [head]` | 두 시점의 구조를 비교한다. `head`를 비우면 작업 트리와 비교한다                    |
| `determinism`        | 같은 시점에서 추출기를 두 번 돌려 출력이 바이트까지 같은지 본다                    |
| `snapshot adopt`     | 지금 구조를 스냅샷 파일로 쓴다                                                     |
| `snapshot check`     | 스냅샷과 지금 구조를 비교한다                                                      |
| `snapshot update`    | adopt한 스냅샷 중 바뀐 것만 다시 쓰고 레지스트리에서 빠진 추출기의 스냅샷을 지운다 |

### 공통 옵션

모든 하위 명령이 받는다.

| 옵션                   | 기본값        | 설명                                           |
| ---------------------- | ------------- | ---------------------------------------------- |
| `--repo-root <path>`   | 현재 디렉토리 | 레포 루트                                      |
| `--extractor <ids...>` | 전부          | 돌릴 추출기 ID. 여러 개를 공백으로 띄워 적는다 |
| `--json`               | 꺼짐          | 사람이 읽는 출력 대신 에이전트가 파싱할 JSON   |

`list`에 `--extractor`를 주면 그 추출기만 보여준다.

### 명령별 옵션

| 옵션           | 받는 명령                | 설명                                                                |
| -------------- | ------------------------ | ------------------------------------------------------------------- |
| `--ref <ref>`  | `extract`, `determinism` | 읽을 커밋이나 브랜치. 비우면 작업 트리                              |
| `--no-cache`   | `extract`, `diff`        | 커밋 시점 캐시를 안 쓴다                                            |
| `--dir <path>` | `snapshot *`             | 레포 루트 기준 스냅샷 디렉토리. 기본 `.gestalt-structure/snapshots` |

스냅샷 명령은 늘 작업 트리를 읽는다. 캐시는 커밋 시점에만 쓰므로 스냅샷 명령에는 `--no-cache`가 없다.

### 종료 코드

| 명령                                | 1로 끝나는 경우                                                                 |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `list`                              | 없음                                                                            |
| `extract`                           | 추출기 하나라도 오류를 냈을 때                                                  |
| `diff`                              | base나 head 어느 쪽에서든 추출기가 오류를 냈을 때. 구조가 바뀐 것만으로는 0이다 |
| `determinism`                       | 두 실행의 출력이 한 추출기라도 다르거나 오류가 났을 때                          |
| `snapshot check`                    | 스냅샷과 다른 추출기(`changed`)나 오류(`error`)가 있을 때                       |
| `snapshot adopt`, `snapshot update` | 오류가 있을 때                                                                  |

모르는 추출기 ID나 풀리지 않는 ref처럼 명령 자체가 실패하면 `structure: <메시지>`를 stderr에 찍고 1로 끝난다.

```text
$ gestalt structure extract --extractor nope
structure: 모르는 추출기: nope (등록된 것: github-actions, mcp-tools, plugin-assets, ts-public-api, workspace-deps)
```

### 예시

아래 출력은 전부 gestalt 레포에서 돌린 결과다. 시간은 실행마다 다르다.

```bash
pnpm tsx bin/gestalt.ts structure extract
```

```text
시점 worktree  전체 1724ms
  github-actions  항목 10  관계 14  24ms
  mcp-tools  항목 300  관계 282  853ms
  plugin-assets  항목 121  관계 129  212ms
  ts-public-api  항목 285  관계 284  140ms
  workspace-deps  항목 9  관계 23  59ms
```

커밋 시점을 두 번 뽑으면 두 번째는 캐시에서 꺼낸다.

```bash
pnpm tsx bin/gestalt.ts structure extract --ref HEAD
```

```text
시점 d1202bff18a847670824de1100743781a8a06554  전체 85ms
  github-actions  항목 10  관계 14  1ms (캐시)
  mcp-tools  항목 300  관계 282  6ms (캐시)
  plugin-assets  항목 121  관계 129  2ms (캐시)
  ts-public-api  항목 285  관계 284  3ms (캐시)
  workspace-deps  항목 9  관계 23  1ms (캐시)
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
시점 796576fa544b2f1072ebe6ec238c1a3e3ad4670f  전체 1008ms
  plugin-assets  항목 120  관계 129  795ms
  바뀐 파일과 무관: github-actions, mcp-tools, ts-public-api, workspace-deps
[head]
시점 aaaf27a3105a7d883ac2d67d695319895b1d0a67  전체 569ms
  plugin-assets  항목 121  관계 129  352ms
  바뀐 파일과 무관: github-actions, mcp-tools, ts-public-api, workspace-deps
```

줄 앞의 `+`는 추가, `-`는 삭제, `~`는 수정이다. 수정 줄은 괄호 안에 바뀐 칸을 적는다(`~ mcp-tool:ges_code_graph (attributes.description, attributes.fields)`).

`diff`는 두 시점을 그대로 맞댄다. merge-base를 따로 잡지 않으므로 `diff main`은 main 끝과 작업 트리를 비교한다. main이 그 사이 앞서 나갔으면 main 쪽 변경이 거꾸로 섞여 나온다. 브랜치에서 바꾼 것만 보려면 `git merge-base main HEAD`로 구한 커밋을 base로 준다.

```bash
pnpm tsx bin/gestalt.ts structure determinism
```

```text
determinism 통과 (worktree)
  github-actions  같음  9638바이트
  mcp-tools  같음  145547바이트
  plugin-assets  같음  111301바이트
  ts-public-api  같음  185228바이트
  workspace-deps  같음  14807바이트
시점 worktree  전체 1487ms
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

| 칸                | 내용                                                              |
| ----------------- | ----------------------------------------------------------------- |
| `point`           | `worktree` 또는 커밋 sha                                          |
| `ran`             | 돈 추출기. `durationMs`, `cacheHit`, `itemCount`, `relationCount` |
| `notApplicable`   | 레포에 sources 파일이 없어 안 돈 추출기                           |
| `notAffected`     | 두 시점 비교에서 바뀐 파일이 sources에 안 걸려 안 돈 추출기       |
| `skipped`         | 건너뛴 추출기와 까닭(`untrusted`, `toolchain-missing`)            |
| `warnings`        | 툴체인 경고. 지금은 채우는 곳이 없다                              |
| `errors`          | 추출하다 던진 추출기와 메시지                                     |
| `totalDurationMs` | 전체 시간                                                         |

시간은 기록만 한다. 느리다고 실패로 치지 않는다.

---

## MCP 액션

`ges_code_graph` 도구 안에 `structure_` 접두로 여섯 개가 있다. `structure_`로 시작하는 액션은 그래프 DB 없이 바로 레포를 읽는다.

| Action                       | CLI 대응          | 하는 일                                             |
| ---------------------------- | ----------------- | --------------------------------------------------- |
| `structure_extract`          | `extract`         | 한 시점의 구조와 추출기별 시간                      |
| `structure_diff`             | `diff`            | 두 시점 비교                                        |
| `structure_determinism`      | `determinism`     | 두 번 돌려 바이트 비교                              |
| `structure_snapshot_adopt`   | `snapshot adopt`  | 지금 구조를 스냅샷으로 쓴다                         |
| `structure_snapshot_check`   | `snapshot check`  | 스냅샷과 비교                                       |
| `structure_update_snapshots` | `snapshot update` | 바뀐 스냅샷만 다시 쓰고 빠진 추출기 스냅샷을 지운다 |

갱신 액션만 이름 꼴이 다르다. `structure_snapshot_update`가 아니라 `structure_update_snapshots`다.

### Parameters

| Parameter     | Type       |        Required        | 쓰는 액션                                    | Description                                                         |
| ------------- | ---------- | :--------------------: | -------------------------------------------- | ------------------------------------------------------------------- |
| `repoRoot`    | `string`   |           Y            | 전부                                         | 레포 절대 경로                                                      |
| `ref`         | `string`   |           N            | `structure_extract`, `structure_determinism` | 읽을 커밋이나 브랜치. 비우면 작업 트리                              |
| `base`        | `string`   | `structure_diff`에서 Y | `structure_diff`                             | 비교 기준 ref. 없으면 `{ "error": "structure_diff needs base" }`    |
| `head`        | `string`   |           N            | `structure_diff`                             | 비교 대상 ref. 비우면 작업 트리                                     |
| `extractors`  | `string[]` |           N            | 전부                                         | 돌릴 추출기 ID. 비우면 내장 전부                                    |
| `snapshotDir` | `string`   |           N            | 스냅샷 액션 셋                               | 레포 루트 기준 스냅샷 디렉토리. 기본 `.gestalt-structure/snapshots` |

MCP에는 캐시를 끄는 칸이 없다. 커밋 시점을 읽으면 늘 캐시를 쓴다.

### 응답

| Action                  | 응답                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| `structure_extract`     | `report`, `summary`(추출기별 항목 수와 관계 수). `extractors`를 줬을 때만 `documents`도 싣는다 |
| `structure_diff`        | `changedFiles`, `diffs`(바뀐 게 있는 추출기만), `base`, `head`                                 |
| `structure_determinism` | CLI `--json`과 같다                                                                            |
| 스냅샷 액션 셋          | CLI `--json`과 같다                                                                            |

`structure_extract`가 문서 전체를 추출기를 골랐을 때만 싣는 건 크기 때문이다. gestalt 레포에서 직렬화한 문서는 `ts-public-api` 하나만 185KB쯤 된다. 전체 구조가 필요하면 추출기를 하나씩 골라 부른다.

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

레포에 `.gestalt-structure/rules.yaml`이 있으면 리뷰와 로컬 PR의 구조 변경 요약은 ID가 달라도 이름만 바뀐 항목을 짝짓고 위험 등급과 의존 금지 규칙을 건다. `diff` 명령은 규칙 없이 ID로만 비교한다. 규칙 파일 형식은 [구조 규칙](./structure-rules.md)에 있다.

---

## 내장 추출기

다섯 종이 있다. 전부 `read-only`라 파일만 읽는다.

| ID               | family                | 읽는 파일(sources)                                                                                                                                                                  | 항목                                                             | 관계                      |
| ---------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------- |
| `workspace-deps` | `dependency-manifest` | `package.json`, `**/package.json`, `pnpm-workspace.yaml`                                                                                                                            | `workspace-package`                                              | `depends-on`              |
| `ts-public-api`  | `public-api`          | `package.json`, `**/package.json`, `**/*.{ts,tsx,mts,cts}`                                                                                                                          | `ts-entry`, `ts-export`                                          | `exports`                 |
| `github-actions` | `infra-ci`            | `.github/workflows/*.yml`, `.github/workflows/*.yaml`                                                                                                                               | `gha-workflow`, `gha-job`                                        | `contains`, `needs`       |
| `mcp-tools`      | `public-api`          | `**/*.{ts,mts,js,mjs}`                                                                                                                                                              | `mcp-tool`, `mcp-input-field`, `mcp-action`                      | `has-field`, `has-action` |
| `plugin-assets`  | `generic`             | `**/SKILL.md`, `**/AGENT.md`, `**/agents/*.md`, `**/hooks/hooks.json`, `**/.claude-plugin/*.json`, `**/.codex-plugin/*.json`, `**/.grok-plugin/*.json`, `**/.agents/plugins/*.json` | `plugin-skill`, `plugin-agent`, `plugin-hook`, `plugin-manifest` | `references`              |

`github-actions`를 뺀 넷은 기본 제외 목록(`DEFAULT_EXCLUDE`)을 건다. 테스트 fixture나 빌드 산출물을 레포 구조로 읽으면 예제 레포의 패키지나 도구가 진짜 구조에 섞이기 때문이다.

```text
**/node_modules/**  **/dist/**  **/build/**  **/coverage/**
**/tests/**  **/test/**  **/__tests__/**  **/fixtures/**
**/*.test.*  **/*.spec.*
```

`mcp-tools`는 여기에 `**/*.d.ts`를, `plugin-assets`는 `**/_shared/**`와 `**/README.md`를 더 뺀다.

글롭은 `**`(디렉토리 0개 이상), `*`(슬래시 빼고 아무거나), `?`, `{a,b}`만 안다.

### workspace-deps

`pnpm-workspace.yaml`의 `packages`를 읽는다. 없으면 루트 `package.json`의 `workspaces`를 본다. 거기 맞는 디렉토리의 `package.json`이 패키지다. 루트 `package.json`은 늘 패키지 하나로 넣고 `workspaceRoot: true`를 붙인다. 워크스페이스 설정이 없으면 루트 하나만 나온다.

- 항목 ID는 패키지 이름이다. `name`이 없으면 디렉토리 경로를 쓴다. 이름이 겹치면 오류다
- `attributes`에는 `private`와 `dependencies`가 있다. `dependencies`는 `dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies` 칸별로 이름과 범위를 담는다. 의존 범위를 올리면 수정으로 나온다. 패키지 자신의 `version`은 릴리스마다 바뀌어서 담지 않는다
- 워크스페이스 패키지끼리만 `depends-on`으로 잇는다. 의존 칸에 이름이 있거나 `package.json` `imports`의 대상이 그 패키지를 가리키면 걸린다. 두 패키지 사이는 관계 하나로 모으고 어느 칸에서 걸렸는지를 `via`에 담는다

### ts-public-api

워크스페이스 패키지(위 `workspace-deps`와 같은 방법으로 찾는다)마다 진입점을 찾고 거기서 밖으로 내보내는 심볼을 모은다.

- 진입점은 `exports`를 먼저 본다. 와일드카드 subpath는 목록을 정할 수 없어 뺀다. `exports`가 없으면 `types`, `typings`, `module`, `main` 순으로 하나를 쓰고 그것도 없으면 `src/index.ts`, `src/index.tsx`, `index.ts`, `index.tsx` 중 있는 걸 쓴다
- `dist/index.js` 같은 빌드 산출물 경로는 소스 파일로 옮겨 읽는다
- `ts-entry` 항목 ID는 패키지 이름이고 subpath가 있으면 `패키지/subpath`다. `attributes`는 `target`과 소스 파일로 풀렸는지(`resolved`)다
- `ts-export` 항목 ID는 `진입점#심볼`이다. `attributes`는 `kind`(`function`, `class`, `interface`, `type`, `enum`, `namespace`, `const`, `re-export` 등)와 `signature`다. 타입 표기 없는 `const`는 `const 이름`까지만 담아서 값이 바뀌어도 수정으로 안 나온다
- 시그니처는 함수 본문과 초깃값, 주석, 클래스의 private 멤버를 빼고 공백을 하나로 접는다. 구현만 바뀌면 수정으로 안 나온다
- re-export와 `export *`를 따라간다. 레포 밖 모듈은 따라가지 않고 `* from '지정자'` 같은 문자열로 남긴다
- 타입 검사기는 안 쓴다. 파일마다 구문 트리만 만든다. 커밋 시점에서도 같은 방식으로 돌아야 해서다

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

옵션을 넣는 방법은 [한계](#한계)를 본다.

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

---

## 실행 규칙

추출기마다 이 순서로 돌지 말지를 정한다.

1. sources에 맞고 exclude에 안 맞는 파일이 하나도 없으면 그 레포에 안 맞는 추출기로 보고 건너뛴다. 리포트의 `notApplicable`에 남는다
2. 두 시점 비교(`diff`)에서는 바뀐 파일이 그 추출기의 sources에 하나도 안 걸리면 건너뛴다. `notAffected`에 남는다. 바뀐 게 없는 구조를 다시 뽑지 않으려는 것이다
3. `riskTier`가 `toolchain`인 추출기는 외부 명령을 돌린다. 신뢰 장치가 들어오기 전까지는 돌리지 않고 `skipped`에 `untrusted`로 남긴다. 내장 다섯 종은 전부 `read-only`라 지금 여기 걸리는 추출기는 없다
4. 추출기 하나가 던져도 나머지는 계속 돈다. 던진 추출기는 `errors`에 남는다

`diff`에서 바뀐 파일은 `git diff --name-only --no-renames <base> [head]`로 구한다. `head`를 비우면 작업 트리의 스테이징 안 한 변경과 gitignore에 안 걸린 새 파일도 넣는다. 이름을 바꾼 파일은 옛 경로와 새 경로가 둘 다 들어간다.

작업 트리를 읽을 때 git 레포 최상위면 추적 중인 파일과 gitignore에 안 걸린 새 파일을 읽는다. 하위 디렉토리를 `--repo-root`로 주면 디렉토리를 직접 걷고 `.git`과 `node_modules`, `.gestalt`는 들어가지 않는다.

### 캐시

커밋 시점에서 뽑은 문서만 `.gestalt/structure/cache/`에 캐시한다. 작업 트리는 내용이 계속 바뀌어서 캐시하지 않는다.

- 키는 `<추출기 ID>/<커밋 sha>-v<추출기 version>-<설정 해시>`다. 설정 해시는 sources와 exclude, 옵션으로 만든다. 커밋이나 추출기 버전, 설정 중 하나라도 다르면 새로 뽑는다
- 깨졌거나 형식 버전이 다른 캐시 파일은 없는 것으로 보고 다시 뽑는다
- `diff`에서 base는 늘 커밋이라 두 번째부터 캐시를 다시 쓴다
- 추출기 코드를 고치고도 `version`을 안 올렸으면 옛 결과가 캐시에서 나온다. 그럴 때 `--no-cache`로 끄고 확인한다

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
| `skipped`   | 건너뜀      | 신뢰가 없어 안 돈 toolchain 추출기                                   |

```text
$ gestalt structure snapshot check
snapshot check 통과
  github-actions  스냅샷 없음  .gestalt-structure/snapshots/github-actions.json
  mcp-tools  스냅샷 없음  .gestalt-structure/snapshots/mcp-tools.json
  ...
```

`check`가 실패했는데 의도한 변경이면 `gestalt structure snapshot update`로 갱신하고 바뀐 스냅샷을 같이 커밋한다.

`update`는 스냅샷 디렉토리의 `.json` 파일 중 내장 레지스트리에 없는 ID를 전부 지운다. `--extractor`로 일부만 골라도 마찬가지다. 고르지 않은 추출기의 스냅샷은 그대로 두지만 레지스트리에 아예 없는 이름은 지운다. 스냅샷 디렉토리에 다른 JSON 파일을 두지 않는다.

---

## 추출기 추가하기

1. **계약을 구현한다.** `packages/code-graph/src/structure/extractors/<id>.ts`에 `Extractor`를 만든다(`extractor.ts`).

   | 칸             | 설명                                                                                                  |
   | -------------- | ----------------------------------------------------------------------------------------------------- |
   | `id`           | 소문자와 숫자, 하이픈. 스냅샷 파일 이름에 그대로 쓴다                                                 |
   | `family`       | `dependency-manifest`, `public-api`, `db-schema`, `routes`, `di-graph`, `infra-ci`, `generic` 중 하나 |
   | `riskTier`     | 파일만 읽으면 `read-only`, 외부 명령을 돌리면 `toolchain`                                             |
   | `toolchain`    | `toolchain`일 때 필요한 명령 이름. 빠지면 등록할 때 오류다                                            |
   | `description`  | 한 줄 설명                                                                                            |
   | `sources`      | 읽는 파일 글롭. 비우면 등록할 때 오류다                                                               |
   | `exclude`      | 뺄 글롭. 보통 `DEFAULT_EXCLUDE`를 펼쳐 쓴다                                                           |
   | `version`      | 1 이상 정수. 출력 형식이나 규칙을 바꾸면 올린다. 캐시 키에 들어간다                                   |
   | `extract(ctx)` | `{ items, relations }`를 돌려준다. 동기와 비동기 둘 다 된다                                           |

   `ctx`에는 읽는 시점(`source`), 이미 거른 파일 목록(`files`), 옵션(`options`)이 들어온다. 파일은 `ctx.source.readFile(path)`로 읽는다. 작업 트리인지 커밋인지는 추출기가 몰라도 된다. ID는 `stableId()`와 `relationId()`로 만든다. 정렬은 실행기가 하므로 추출기는 순서를 신경 쓰지 않아도 된다. 다만 배열 속성의 순서와 Map 순회 순서는 실행마다 같아야 한다

2. **등록한다.** `extractors/index.ts`의 `builtinExtractors`에 넣는다. CLI와 MCP는 이 목록으로 만든 레지스트리(`createBuiltinRegistry()`)만 쓴다
3. **fixture를 만든다.** `packages/code-graph/tests/fixtures/structure/<id>/repo/`에 예제 레포를 두고 `packages/code-graph/tests/unit/structure/extractors/<id>.test.ts`에서 `expectFixtureMatches(추출기)`를 부른다. 기대 JSON(`expected.json`)은 아래 명령으로 뽑는다. 뽑은 JSON을 눈으로 확인하고 커밋한다

   ```bash
   pnpm structure:fixtures:update
   ```

   `UPDATE_STRUCTURE_FIXTURES=1`로 vitest를 돌리는 스크립트다. 켜져 있으면 비교하지 않고 지금 출력으로 덮어쓴다

4. **determinism은 따로 안 써도 된다.** `builtin-determinism.test.ts`가 `builtinExtractors` 전부를 돌면서 fixture 레포와 `expected.json`이 있는지, fixture에서 추출기가 실제로 도는지, 두 번 돌린 출력이 바이트까지 같은지 본다. 새 추출기를 등록만 하면 여기 걸린다

---

## 한계

- **설정 파일이 없다.** 추출기별 sources와 exclude 덮어쓰기(`overrides`), `mcp-tools`의 `registrars`와 `actionField` 같은 옵션은 `extractAt`, `compareAt`, `runExtractors`를 직접 부를 때 함수 인자로만 넣는다. CLI와 MCP에서는 못 바꾼다. `gestalt.json` 스키마가 최상위에 `additionalProperties: false`를 걸어 둬서 `structure` 칸을 그냥 넣으면 스키마 검사에 걸린다. 설정 칸은 스키마와 함께 따로 넣어야 한다
- **`ts-public-api`는 `package.json`이 있는 워크스페이스 패키지만 본다.** `pnpm-workspace.yaml`이나 `workspaces`에 안 잡힌 디렉토리, tsconfig `paths`로만 묶인 라이브러리는 안 나온다. 진입점을 못 찾은 패키지도 건너뛴다
- **`mcp-tools`는 정적으로 풀리는 이름만 읽는다.** 도구 이름이 문자열 리터럴이나 그걸 가리키는 const가 아니면 건너뛴다. zod가 아닌 스키마는 칸을 못 읽는다
- **toolchain 추출기는 아직 돌릴 수 없다.** 신뢰 장치가 없어서 늘 `untrusted`로 건너뛴다. 리포트의 `warnings`와 `toolchain-missing`도 그 장치가 채울 자리다
- **스냅샷은 작업 트리에서만 쓴다.** 특정 커밋의 구조를 스냅샷과 비교하려면 그 커밋을 체크아웃한다
- **`diff`는 merge-base를 안 잡는다.** [예시](#예시)의 마지막 문단을 본다
