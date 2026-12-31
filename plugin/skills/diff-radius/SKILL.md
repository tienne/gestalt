---
name: diff-radius
version: '1.2.0'
description: '커밋 전 미저장 변경과 스테이징 변경의 영향범위를 분석한다. 작업 중인 코드가 어디까지 영향 주는지 바로 확인할 때 자동 발동한다. 이미 고친 변경이 대상이다. 아직 손대지 않은 코드의 영향범위를 미리 보려면 blast-radius를 쓴다.'
triggers:
  # 작업 중 변경 확인
  - '지금 바꾼 거 영향범위'
  - '작업 중인 거 영향범위'
  - '저장한 거 영향범위'
  - '수정 중인 거 영향범위'
  - '아직 커밋 안 한 거 영향범위'
  - '미커밋 영향범위'
  # 스테이징 확인
  - '스테이징된 거 영향범위'
  - 'staged 영향범위'
  - 'git add 한 거 영향범위'
  # 커밋 전 안전 확인
  - '커밋 전에 영향범위'
  - '올리기 전에 영향범위'
  - '푸시 전에 영향범위'
inputs:
  repoRoot:
    type: string
    required: false
    description: 'Repository root path (defaults to current working directory)'
  diffMode:
    type: string
    required: false
    description: 'staged: git diff --cached, unstaged: git diff, all: staged+unstaged (default)'
  maxDepth:
    type: number
    required: false
    description: 'BFS traversal depth (default: 2)'
  limit:
    type: number
    required: false
    description: 'Max co-change neighbors pulled from git history, 0-500 (default: 30)'
  minPairCount:
    type: number
    required: false
    description: 'Drop co-change pairs seen together fewer times than this (default: 3)'
  minConfidence:
    type: number
    required: false
    description: 'Drop co-change pairs below this confidence, 0-1 (default: 0.3)'
outputs:
  - changedFiles
  - renames
  - impactedFiles
  - rankedFiles
  - coChangeAvailable
  - coChangeReason
  - coChangeTruncated
  - coChangeMatchedCapped
  - coChangeTotalMatched
  - riskScore
  - summary
  - freshness
---

# Diff Radius Skill

> **호스트별 도구와 모델 호출** → [`../_shared/host-runtime.md`](../_shared/host-runtime.md). 실행 전에 읽고 현재 호스트에 맞게 적용한다.

커밋하지 않은 변경의 영향범위를 분석합니다. `/blast-radius`가 커밋 기준이라면, 이 스킬은 **지금 작업 중인 변경** 기준으로 동작합니다.

> **도구가 없을 때** → [`../_shared/tool-availability.md`](../_shared/tool-availability.md)
> `ges_*` 도구가 없거나 호출이 실패하면 직접 흉내내 진행하지 않고 무엇이 왜 안 되는지 말하고 멈춥니다.

## 전제 조건

코드 지식 그래프가 먼저 빌드되어 있어야 합니다:

```
/build-graph
```

한 번 빌드해두면 그 뒤는 손대지 않아도 됩니다. 질의하기 전에 그래프를 작업 트리에 맞추므로 커밋 안 한 변경까지 반영된 그래프로 답합니다. 그래프 DB가 아예 없으면 자동으로 만들지 않으니 그때만 `/build-graph`를 돌립니다.

## 실행 방법

### 기본 (staged + unstaged 전체)

```
ges_code_graph {
  action: "diff_radius",
  repoRoot: "<현재 디렉토리 절대 경로>"
}
```

### 스테이징된 변경만 (git add 한 것)

```
ges_code_graph {
  action: "diff_radius",
  repoRoot: "<경로>",
  diffMode: "staged"
}
```

### 아직 스테이징 안 된 변경만

```
ges_code_graph {
  action: "diff_radius",
  repoRoot: "<경로>",
  diffMode: "unstaged"
}
```

## blast-radius와 차이

|          | `/blast-radius`        | `/diff-radius`                        |
| -------- | ---------------------- | ------------------------------------- |
| 기준     | 마지막 커밋 (`HEAD~1`) | 현재 작업 중인 변경                   |
| git 명령 | `git diff HEAD~1`      | `git diff HEAD` / `git diff --cached` |
| 용도     | 배포된 변경 영향 확인  | 커밋 전 영향범위 사전 확인            |

## 결과 해석

| 필드                    | 설명                                                                                                                                                                                                                                          |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `changedFiles`          | 변경된 파일 목록. 이름이 바뀌거나 옮긴 파일은 새 경로 하나로만 들어간다                                                                                                                                                                       |
| `renames`               | git이 이름 바뀜으로 본 파일(`oldPath`, `newPath`, `similarity` 0~100). 옛 경로를 import하던 파일도 영향 범위에 들어간다. 스테이징한 이동(`git mv`나 `git add`)만 잡힌다. 스테이징 안 한 새 파일은 git이 옛 경로와 짝짓지 못해 삭제로만 보인다 |
| `impactedFiles`         | import 그래프로만 뽑은 영향 파일 (테스트 파일 우선 정렬)                                                                                                                                                                                      |
| `rankedFiles`           | import 신호와 git 이력 신호를 합쳐 출처를 붙인 목록                                                                                                                                                                                           |
| `coChangeAvailable`     | git 이력 신호가 실제로 실렸는지                                                                                                                                                                                                               |
| `coChangeReason`        | 이력 신호가 없거나 이웃이 0건일 때 그 사유                                                                                                                                                                                                    |
| `coChangeTruncated`     | 이력 이웃이 `limit`에 잘렸다. 켜지면 `rankedFiles`의 `history` 항목은 하한이다 — 다만 보인 것은 전체 순위의 상위 접두사다                                                                                                                     |
| `coChangeMatchedCapped` | 조회가 질의 단 천장(10,000행)에 걸렸다. `coChangeTruncated`와 사유가 다르다 — 이쪽이 켜지면 접두사도 아니고 `coChangeTotalMatched`도 하한이다. 푸는 손잡이는 `limit`이 아니라 `minPairCount`와 `minConfidence`다                              |
| `coChangeTotalMatched`  | 임계를 통과한 이력 이웃 수. `coChangeMatchedCapped`가 꺼져 있으면 하한이 아니라 정확한 수다                                                                                                                                                   |
| `riskScore`             | 위험도 점수 0~1                                                                                                                                                                                                                               |
| `summary`               | 한 줄 요약                                                                                                                                                                                                                                    |
| `freshness`             | 질의 전 최신화 결과. `status`가 `fresh`(바뀐 것 없음), `refreshed`(반영하고 답함), `stale`(이전 그래프로 답함), `skipped`(DB가 없거나 최신화를 끔) 중 하나                                                                                    |

`rankedFiles` 각 항목의 `origin`은 `both`(import와 이력 양쪽), `history`(이력 전용), `import`(import 전용) 셋이다. `history`는 매니페스트끼리의 약속이나 코드와 그 문서처럼 서로 import하지 않아 파싱으로는 영영 안 잡히는 관계다. 커밋 직전에 "이것도 같이 고쳐야 하지 않나"를 잡아주는 자리라 이 스킬에서 특히 쓸모가 있다.

읽는 규칙은 `/blast-radius`와 같다. 사용자에게 보여줄 목록은 `rankedFiles`다. 테스트 러너 인자처럼 실행 명령에 그대로 넣는 자리에는 `impactedFiles`를 쓴다. 자세한 설명은 [`../blast-radius/SKILL.md`](../blast-radius/SKILL.md)의 "rankedFiles의 출처 표시" 절에 있다.

**`coChangeAvailable: false`면 이력 신호 자체가 안 실린 것이다.** 함께 바뀐 파일이 없다는 뜻이 아니다.

## Skill Instructions

1. `repoRoot`가 주어지지 않으면 현재 작업 디렉토리를 절대 경로로 사용합니다.
2. 코드 그래프 DB가 없으면 먼저 `/build-graph`를 실행하도록 안내합니다:
   - `ges_code_graph { action: "db_exists", repoRoot: "<repoRoot>" }` 호출
   - `exists: false`이면 빌드 먼저 안내
3. `ges_code_graph { action: "diff_radius", repoRoot: "<repoRoot>", diffMode?: "staged"|"unstaged"|"all", maxDepth?: 2 }` 호출합니다.
4. 결과를 다음 형식으로 표시합니다. 안전 근거 줄은 6번에서 채우므로 6번까지 마친 뒤 한 번에 냅니다:

```
## 영향범위 분석 결과 (미커밋 변경)

**변경된 파일** (N개):
- src/auth.ts
- src/middleware.ts
- lib/session.ts (src/session.ts에서 이동)

**같이 봐야 할 파일** (M개):
- [둘 다]   src/auth.test.ts       import 1홉 + 함께 바뀜 12회
- [이력]    docs/auth-flow.md      함께 바뀜 7회 (import 관계 없음)
- [import]  src/api/routes.ts      1홉

**위험도**: 0.23 (낮음)
**요약**: {summary}

**안전 근거** (코드만 읽음, 3개 중 3개):
- src/auth.test.ts:57, src/api/routes.ts:42 `verifyToken(req)`: 새 인자에 기본값이 있어(src/auth.ts:18) 인자 하나로 부르는 두 호출이 그대로 맞는다
- 안전 근거 없음: docs/auth-flow.md. 확인할 것: 만료 시간을 30분으로 적은 문단을 새 기본값에 맞춰야 하는지
```

`renames`에 든 파일은 변경된 파일 목록에 새 경로로 적고 뒤에 옛 경로를 붙여 이동 하나로 보여줍니다. 삭제와 추가 두 줄로 나누지 않습니다. `rankedFiles`가 온 순서를 그대로 씁니다. `coChangeAvailable: false`면 목록 아래에 한 줄을 덧붙입니다.

```
ℹ️ git 이력 신호 없이 import 그래프만 본 결과입니다 ({coChangeReason}).
   레포 최상위에서 /build-graph를 다시 돌리면 함께 바뀐 파일까지 잡습니다.
```

`freshness.status`가 `stale`이면 결과 표시 위에 안내를 붙입니다. 결과는 나오지만 최근에 고친 파일이 빠져 있을 수 있습니다.

```
⚠️ 이전 그래프 기준으로 본 결과입니다 ({freshness.message}).
   최근에 고친 파일은 빠져 있을 수 있습니다. 잠시 뒤 다시 부르면 그때 다시 맞춥니다.
```

`depthExhausted: true`면 위 표시 바로 아래에 한 줄을 덧붙입니다. 빠뜨리지 않습니다.

```
⚠️ 깊이 {maxDepthUsed}에서 탐색이 멈췄고 {unexploredNodes}개 노드가 남았습니다.
   위 목록과 위험도는 하한이며 전부가 아닙니다. 전체를 보려면 maxDepth를 올려 다시 부르세요.
```

5. `rankedFiles` 목록을 컨텍스트로 활용합니다. 20개를 넘으면 읽는 순서를 서브에이전트에 맡깁니다 — 방식은 [`../blast-radius/SKILL.md`](../blast-radius/SKILL.md) 5번과 같습니다. 우선순위를 정하겠다고 세션이 20개 파일을 다 열면 이 스킬을 쓰는 이유가 없어집니다. 서브에이전트가 돌려준 순서는 사용자에게 보여줄 때 씁니다. 안전 근거를 찾으려고 읽을 파일은 6번에서 여는 `safety-evidence.md`의 순서로 고릅니다.
6. 영향받는 파일의 코드를 읽고 이 변경이 왜 안전한지 `파일:줄`로 가리킵니다. 읽을 diff와 파일 수, 적는 법은 [`../_shared/safety-evidence.md`](../_shared/safety-evidence.md)를 읽고 따릅니다.
   - 안전 근거를 적으려고 테스트를 돌리지 않습니다. 코드를 읽는 데까지만 합니다.
   - 근거를 못 찾으면 "안전 근거 없음"이라고 적고 무엇을 확인하면 되는지도 같이 적습니다.
   - 아직 안 고친 코드에 쓰면 안전 근거 줄을 뺍니다. 미커밋 변경이 있어도 앞으로 고칠 일을 물었으면 뺍니다.
   - 최대 10개까지 읽습니다. 다 못 읽었으면 몇 개를 안 읽었는지 결과에 적습니다.
7. 변경된 파일이 없으면 "현재 미커밋 변경이 없습니다." 안내합니다.
