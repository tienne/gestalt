# 실행 기록 (`.gestalt/outcomes.json`)

`ges_execute`로 실행할 때마다 목표, 해상도 점수, evolve 횟수, 첫 점수와 최종 점수를 레포마다 파일 하나에 남긴다. 그 스펙이 머지된 뒤의 리뷰 수치와 되돌림, 재작업 후보도 같은 파일에 [모은다](#머지-뒤-결과). 워크트리 여럿이 이 파일을 같이 쓰므로 워크트리를 지워도 거기서 돌린 기록은 남는다. 배경은 [설계 제안서](./proposals/outcome-feedback.md)에 있고 이 문서는 지금 들어간 것만 적는다.

## 어디에 남나

| 부른 폴더                     | 기록 파일                                                                     |
| ----------------------------- | ----------------------------------------------------------------------------- |
| 일반 레포, 그 레포의 워크트리 | 본체 작업 폴더의 `.gestalt/outcomes.json`                                     |
| bare 레포, 그 레포의 워크트리 | git 공용 디렉토리(`git rev-parse --git-common-dir`)의 `gestalt/outcomes.json` |
| 서브모듈                      | 그 서브모듈 git 디렉토리의 `gestalt/outcomes.json`                            |
| git 디렉토리를 따로 둔 레포   | git 공용 디렉토리의 `gestalt/outcomes.json`                                   |
| git 레포가 아닌 폴더          | 남기지 않는다                                                                 |

git 디렉토리를 따로 둔 레포에는 두 경우가 들어간다. `git init --separate-git-dir`로 만든 레포와 `.bare` 폴더에 git 디렉토리를 두고 워크트리만 펼쳐 쓰는 레포다. 본체 작업 폴더를 확실히 알 수 없어서 bare 레포와 같은 자리에 둔다.

어느 레포의 실행인지는 세션에 배정한 워크트리(`assignedWorktree`), 호출할 때 준 `cwd`, `execute_start`가 실행을 시작한 레포(`workingTreeBaseline.repoRoot`), 세션을 만든 워크트리(`origin.worktreePath`) 순으로 보고 처음으로 실제 있는 폴더를 쓴다. 넷 다 없으면 기록을 건너뛴다. `start`에 git 레포가 아닌 폴더를 줘서 세션이 레포를 모르면 실행을 시작한 레포에 이 세션의 기록이 이미 있을 때만 그 기록에 적힌 워크트리를 본다. 기록이 없으면 실행을 시작한 레포가 서버를 띄운 폴더에서 나온 값일 수 있어서 쓰지 않는다. 적힌 워크트리가 지워졌으면 실행을 시작한 레포를 쓴다. 이런 세션도 `execute_start`에 `cwd`를 줬으면 `evaluate`를 `cwd` 없이 불러도 같은 레포에 기록한다. `assignedWorktree`가 없고 `start` 뒤의 어느 호출에도 `cwd`를 안 줬으면 기록하지 않는다.

MCP 서버를 띄운 폴더는 다른 레포일 수 있어서 대신 쓰지 않는다. `execute_start`를 `cwd` 없이 불러도 `start`에 준 `codeGraphRepoRoot`나 `cwd`의 레포에서 시작한 것으로 본다. 다만 `start`에서도 `codeGraphRepoRoot`와 `cwd`를 둘 다 안 줬다면 서버를 띄운 폴더가 세션을 만든 폴더로 남아서 그 레포에 기록한다.

기록에 실패해도 도구 응답은 달라지지 않는다. 서버 로그(stderr)에 `[outcome]`이 든 줄만 남는다.

본체 레포에 기록할 때마다 git이 이 파일을 무시하는지 보고 무시하지 않으면 `.git/info/exclude`에 `.gestalt/outcomes.json*` 한 줄을 적는다. 내 머신의 절대 경로가 든 파일이 커밋에 섞이지 않게 하려는 것이고 레포의 `.gitignore`는 고치지 않는다.

## 언제 쓰나

| 시점                                                                     | 기록의 `status` |
| ------------------------------------------------------------------------ | --------------- |
| `execute_start`가 성공했을 때                                            | `running`       |
| `evaluate`로 점수를 냈을 때, 사람 확인(`humanVerdicts`)만 따로 받았을 때 | `evaluated`     |
| `evolve`나 `evolve_lateral`이 실행을 끝냈을 때                           | `terminated`    |
| `gate_resolve`에서 사람이 그만두기를 골랐을 때                           | `terminated`    |
| 막힌 태스크의 답이 실행 종료일 때                                        | `terminated`    |

점수가 통과 기준을 넘어도 `evolve`가 실행을 끝내기 전까지는 `evaluated`다. 시작할 때 먼저 적으므로 평가를 안 받은 실행도 `running`으로 남는다. 구조 검사(lint, build, test)에서 막혀 점수를 못 낸 `evaluate`는 기록을 고치지 않는다.

같은 세션을 다시 적으면 그 세션의 기록을 새 스냅샷으로 바꾼다. 아래 칸은 앞서 적은 값을 지킨다.

- `startedAt`과 `baselineHead`, `firstScore`는 처음 적은 값을 유지한다.
- 막힌 태스크에 답하거나 `evolve_fix`로 고치면 세션의 평가가 지워진다. 그 상태로 다시 적어도 `finalScore`와 `goalAlignment`는 마지막으로 받은 값을 유지한다.
- 워크트리를 지워 브랜치를 못 읽으면 앞서 적은 `branch`를 유지한다.
- 실행 기준점이 없는 세션은 앞서 적은 `branch`와 `worktreePath`를 유지하고 `files`도 그 워크트리 기준으로 적는다. `execute_start`에서 기준점을 못 잡았거나 시작할 때 커밋 안 된 파일이 2000개를 넘은 세션을 다른 서버 프로세스가 불러온 경우다. 레포를 모르는 세션은 기준점이 잡힌 워크트리가 앞서 적은 `worktreePath`와 다를 때도 같다.

파일에 있는 것보다 `snapshotAt`이 이른 스냅샷은 버린다.

## 무엇이 들어가나

```json
{
  "schemaVersion": 1,
  "executions": {
    "<executeSessionId>": {
      "executeSessionId": "…",
      "specId": "…",
      "goal": "로그인 화면에 비밀번호 재설정 추가",
      "resolutionScore": 0.86,
      "startedAt": "2026-12-25T01:00:00.000Z",
      "status": "evaluated",
      "evolveGenerations": 1,
      "firstScore": 0.6,
      "finalScore": 0.92,
      "goalAlignment": 0.9,
      "terminationReason": null,
      "completedTaskCount": 4,
      "failedTaskCount": 0,
      "worktreePath": "/path/to/worktree",
      "branch": "feature/reset-password",
      "baselineHead": "…",
      "files": ["src/login.ts"],
      "fileCount": 1,
      "snapshotAt": "2026-12-25T02:00:00.000Z"
    }
  },
  "outcomes": {
    "<specId>": {
      "specId": "…",
      "status": "observing",
      "executeSessionIds": ["…"],
      "link": {
        "method": "trailer",
        "confidence": "exact",
        "commits": [{ "sha": "…", "mergeSha": "…", "mergedAt": "2026-12-26T03:00:00.000Z" }]
      },
      "firstMergedAt": "2026-12-26T03:00:00.000Z",
      "lastMergedAt": "2026-12-26T03:00:00.000Z",
      "observeUntil": "2027-01-09T03:00:00.000Z",
      "windowDays": 14,
      "review": {
        "prCount": 1,
        "rounds": 2,
        "threads": 5,
        "changeRequests": 1,
        "unresolvedAtMerge": 0
      },
      "rework": { "reverts": 0, "fixCandidates": 1 },
      "countedAt": "2026-12-30T01:00:00.000Z",
      "collectedAt": "2026-12-30T01:00:00.000Z"
    }
  },
  "scannedRef": "refs/remotes/origin/main",
  "scannedTip": "…",
  "lastCollectAt": "2026-12-30T01:00:00.000Z"
}
```

`executions`는 실행 세션마다 한 건이다.

- `goal`은 한 줄로 접어 200자까지만 남긴다.
- `resolutionScore`는 스펙의 해상도 점수다. 점수 없이 만든 텍스트 스펙이면 `null`이다.
- `firstScore`는 처음 받은 점수이고 `finalScore`는 마지막으로 받은 점수다. 한 번만 평가했으면 둘이 같고 평가를 안 받았으면 둘 다 `null`이다. 구조 검사에서 막혀 세션에 0점이 남은 것은 평가로 치지 않는다.
- `branch`는 detached HEAD면 `null`이다. `baselineHead`는 실행을 시작할 때의 커밋이다.
- `files`는 태스크가 바꿨다고 보고한 파일이다. 레포 상대 경로로 200개까지 남긴다. `fileCount`는 자르기 전 개수라 `files`보다 크면 뒤가 잘린 것이다.

`outcomes`는 스펙마다 한 건이고 처음 수집할 때 생긴다. 상태와 수치의 뜻은 [머지 뒤 결과](#머지-뒤-결과)에 있다.

- `link`는 이은 커밋이 없으면 `null`이다. `mergeSha`는 그 커밋을 기본 브랜치에 들여온 커밋이고 스쿼시 머지면 `sha`와 같다.
- `review`와 `rework`는 아직 안 셌으면 `null`이다. 이은 커밋이 없는 스펙의 `rework`도 `null`이다. `countedAt`은 둘을 센 시각이고 `collectedAt`은 연결과 상태를 마지막으로 갱신한 시각이다.
- `scannedRef`와 `scannedTip`은 마지막으로 훑은 기본 브랜치와 그 끝 커밋이다. 다음 수집은 대개 그 뒤에 들어온 커밋만 읽는다.
- `lastCollectAt`은 스펙 전체를 마지막으로 수집한 시각이고 실패했으면 이유 한 줄이 `lastCollectError`에 남는다. 이유에 든 토큰과 주소의 계정 정보는 가린다.

여러 프로세스가 동시에 써도 잠금 파일로 차례를 지켜 기록이 빠지지 않는다. 파일이 깨져 있으면 옆으로 옮겨 두고 새로 쓴다. 이 버전이 모르는 칸은 고쳐 쓸 때 그대로 둔다.

`.gestalt/memory.json`의 `executionHistory`는 그대로 따로 쌓인다. 이 파일은 팀에 공유하는 메모리가 아니라 내 머신의 기록이다([메모리 팀 공유 가이드](./memory-team-sharing.md#outcomesjson은-공유하지-않습니다)).

## 커밋에 붙이는 스펙 줄

커밋이 어느 스펙에서 나왔는지 찾을 수 있게 커밋 메시지 끝에 스펙 번호를 한 줄 붙인다. 마지막 문단이 이미 트레일러면 빈 줄 없이 그 문단에 잇고 아니면 빈 줄을 두고 붙인다.

```
feat(auth): 비밀번호 재설정 화면 추가

Gestalt-Spec: 3f2b8c1e-5d47-4a90-9c36-7e1f0a2b4d58
```

줄에는 스펙 번호만 싣고 세션 번호와 목표, 경로는 넣지 않는다.

git 훅으로 넣지 않고 커밋하는 에이전트에게 안내한다. 에이전트가 줄을 받는 자리는 아래와 같다.

| 자리                                                     | 내용                                                                                                                                                                             |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 활성 규칙 파일(`.claude/rules/gestalt-active.md` 등)     | 모든 커밋 메시지 끝에 이 줄을 붙이라는 지시. `execute_start`에 `cwd`를 줬을 때 생기고 점수를 받거나 실행이 끝나면 지워진다(아래 참고). 응답을 잃었을 때 여기서 다시 찾을 수 있다 |
| `execute_start` 응답(`executing`, `all_tasks_completed`) | `commitTrailer` 필드에 줄이 통째로 온다                                                                                                                                          |
| 평가 완료 응답(`completed`, `awaiting_human_check`)      | 같은 필드가 온다. 점수를 받아 규칙 파일이 지워진 뒤에 커밋해도 붙일 수 있다. 구조 검사에서 멈춘 `completed`에도 온다                                                             |
| `resume` 응답(`resume_context`, `awaiting_human`)        | 같은 필드가 온다                                                                                                                                                                 |
| 게이트 해소 응답(`gate_resolve`의 `gate_resolved`)       | 같은 필드가 온다                                                                                                                                                                 |
| 종료 응답(`terminated`)                                  | 같은 필드가 온다. `evolve`, `evolve_lateral`, `gate_resolve`에서 온다                                                                                                            |
| 다른 워커에게 넘기는 지시서                              | 워커는 맡긴 쪽 세션의 응답을 못 보므로 맡긴 쪽이 줄을 옮겨 적는다                                                                                                                |

규칙 파일은 아래처럼 지우거나 남긴다.

- `cwd`를 준 `evaluate`가 점수를 내면 지운다. 구조 검사에서 멈춘 평가는 지우지 않는다.
- `cwd`를 준 `evolve`, `evolve_lateral`, `gate_resolve`가 실행을 끝내면 지운다. 막힌 태스크의 답으로 실행이 끝날 때는 `cwd`를 안 줘도 지운다.
- 활성 세션 기록(`.gestalt/active-session.json`)이 다른 세션을 가리키면 그 세션이 쓰는 파일이라 남긴다.

아래 경우에는 줄이 안 붙는다.

- 스펙 번호가 없거나 UUID 꼴이 아닌 세션. 응답에 `commitTrailer`가 없고 규칙 파일에도 지시가 없다.
- 실행 세션 없이 한 커밋.
- 그 실행의 작업이 아닌 커밋.
- 에이전트가 안내를 따르지 않은 커밋. 검사해서 막는 자리는 없다.

줄을 읽는 함수는 `packages/core/src/memory/outcome/spec-trailer.ts`의 `parseSpecTrailers`다.

- 마지막 문단만 보지 않고 메시지 전체를 줄 단위로 훑는다. 스쿼시 머지는 커밋마다 붙은 줄을 본문 중간에 남기기 때문이다.
- 키와 번호의 대소문자를 가리지 않고 앞뒤 공백을 허용한다. 문장 중간에 낀 것은 읽지 않는다.
- 번호가 UUID 꼴이 아니면 버린다.
- 스펙이 여럿이면 겹치지 않게 모두 소문자로 돌려준다.

이 줄은 로컬 PR을 만들 때([스펙 번호](./local-pr.md#스펙-번호))와 머지 뒤 결과를 모을 때([커밋을 스펙에 잇는 근거](#커밋을-스펙에-잇는-근거)) 읽는다. 이은 커밋의 sha는 `outcomes.json`에 남고 커밋 메시지는 안 남는다.

## 머지 뒤 결과

실행한 스펙이 기본 브랜치에 들어간 뒤 어떻게 됐는지를 스펙마다 한 건씩 `outcomes`에 모은다. 같은 스펙을 여러 번 실행했어도 한 건이다. `execute_start`가 앞선 스펙들의 결과를 [자동으로 모으고](#자동-수집) [`gestalt outcome collect`](#명령)로 직접 모을 수도 있다.

### 기본 브랜치를 고르는 순서

1. `origin/HEAD`가 가리키는 브랜치
2. 로컬 `main`
3. 로컬 `master`

셋 다 없으면 수집이 실패한다. fetch는 하지 않으므로 원격에서 머지된 커밋은 `git fetch`로 받아 온 뒤에야 보인다. 관찰 기간이 끝난 뒤에 받아 오면 [다시 세야 할 수 있다](#상태).

### 커밋을 스펙에 잇는 근거

위에서부터 보고 커밋을 찾으면 아래 근거는 안 본다.

| `method`         | 잇는 커밋                                                                                                                                         | `confidence` |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `trailer`        | 메시지에 이 스펙의 [스펙 줄](#커밋에-붙이는-스펙-줄)이 있는 커밋                                                                                  | `exact`      |
| `local_pr`       | [스펙 번호](./local-pr.md#스펙-번호)가 같은 로컬 PR의 커밋 가운데 기본 브랜치에 그대로 들어온 것. 스쿼시나 리베이스로 sha가 바뀐 커밋은 못 잇는다 | `exact`      |
| `time_and_files` | 작성 시각이 실행 시작부터 마지막 스냅샷 48시간 뒤 사이인 커밋. 그중 바꾼 파일의 절반 이상이 실행 기록의 `files`에 있어야 한다                     | `inferred`   |

`inferred`는 짐작이라 틀릴 수 있다. 같은 때 같은 파일을 고친 다른 작업을 이 스펙의 커밋으로 볼 수 있고 이 스펙의 커밋을 놓칠 수도 있다. `files`는 200개까지만 남아서 파일을 그보다 많이 고친 실행은 추정에서 빠지기 쉽다. 잘못 이을 만한 아래 커밋은 추정에서 뺀다.

- 머지 커밋, 스펙 줄이 있는 커밋, 실행을 시작할 때(`baselineHead`) 이미 들어 있던 커밋. `baselineHead`를 모르는 실행은 추정하지 않는다.
- 스펙 둘 이상이 추정으로 같이 잡은 커밋. 어느 쪽에도 안 잇는다.
- 다른 스펙이 스펙 줄이나 로컬 PR로 이은 커밋. 그 스펙에만 잇는다.

추정으로 이은 스펙도 나중에 더 앞선 근거의 커밋이 들어오면 추정한 커밋을 버리고 그것만 남긴다.

### 상태

| `status`    | 뜻                                                                   |
| ----------- | -------------------------------------------------------------------- |
| `unmerged`  | 기본 브랜치에서 이을 커밋을 못 찾았다                                |
| `observing` | 머지됐고 관찰 기간이 안 끝났다. 기간은 끝났는데 아직 안 센 것도 있다 |
| `final`     | 관찰 기간이 끝난 뒤 수치를 세서 확정했다                             |
| `expired`   | 이은 커밋이 없는 채 마지막 스냅샷에서 90일이 지났다                  |

관찰 기간은 마지막 머지부터 `outcome.reworkWindowDays`일(기본 14)이다. PR 여럿으로 나눠 머지해서 새 커밋이 이어지면 `observeUntil`도 그만큼 밀린다.

- `unmerged`와 `expired`는 이을 커밋이 들어오면 `observing`이 된다.
- `final`은 앞선 연결보다 약하지 않은 근거로 새 커밋이 이어질 때만 `observing`으로 돌아간다. 이때 확정했던 수치는 비우고 다시 센다. `--refresh`를 줘도 처음부터 다시 잇고 센다.
- `observing`이던 스펙도 연결이 풀리면 `unmerged`나 `expired`로 돌아간다. 추정으로 이은 커밋을 다른 스펙도 잡았거나 더 확실한 근거로 가져간 경우, 기본 브랜치의 이력이 다시 쓰여 커밋이 사라진 경우다.
- 관찰 중에 이은 커밋이 바뀌면 그때까지 센 수치를 비운다. 다음에 셀 때 새 커밋으로 다시 센다.

`final`은 셀 때까지 받아 둔 커밋으로 확정한 값이다. 관찰 기간 안에 원격에서 되돌렸는데 그 커밋을 나중에 받아 왔으면 자동으로 다시 세지 않는다. `git fetch`를 한 뒤 `gestalt outcome collect --spec <specId> --refresh`로 다시 센다.

### 되돌림과 재작업 후보

이은 커밋보다 나중에 기본 브랜치에 들어온 커밋을 관찰 기간이 끝나는 시각까지 센다. 머지 커밋과 이 스펙에 이은 커밋은 빼고 한 커밋은 한쪽에만 센다.

| `rework`의 칸   | 세는 커밋                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `reverts`       | 메시지의 `This reverts commit <sha>`가 다음 중 하나를 가리키는 것: 이은 커밋, 그 커밋을 담은 머지 커밋, 이 스펙의 로컬 PR을 머지한 커밋                      |
| `fixCandidates` | 되돌림이 아니면서 제목이 `fix:`, `hotfix:`, `revert:`(scope가 붙은 것도)나 `Revert`로 시작하고 이은 커밋이 바꾼 파일을 하나라도 고친 것. 잠금 파일은 안 본다 |

`fixCandidates`는 이름대로 후보다. 같은 파일을 고친 fix라는 것만 보므로 이 스펙과 상관없는 버그를 고친 커밋도 들어간다.

### 로컬 PR 리뷰 합계

`review`는 스펙 번호가 같은 로컬 PR을 머지 안 된 것까지 모두 더한 값이다. 로컬 PR이 없으면 전부 0이다.

| 칸                  | 값                                                    |
| ------------------- | ----------------------------------------------------- |
| `prCount`           | 로컬 PR 수                                            |
| `rounds`            | 리뷰 라운드 수                                        |
| `threads`           | 코멘트 스레드 수                                      |
| `changeRequests`    | 변경 요청(`request_changes`) 판정 수                  |
| `unresolvedAtMerge` | 머지할 때 미해결이던 스레드 수. 머지 안 된 PR은 0이다 |

숫자만 남긴다. 리뷰어 이름과 코멘트 내용은 `outcomes.json`에 적지 않는다. GitHub PR의 리뷰는 세지 않는다.

### 자동 수집

`execute_start`가 성공해 실행 기록을 남기면 이어서 이 레포의 앞선 스펙들을 모은다. 실행 기록을 못 남겼으면 수집도 건너뛴다.

- 실행 기록이 있는 스펙이 모두 대상이다. 방금 시작한 세션의 기록밖에 없는 스펙만 뺀다.
- 커밋을 잇고 상태를 바꾸는 일은 대상 전부에 하고 `review`와 `rework`는 관찰 기간이 끝난 스펙만 센다. 관찰 중인 수치를 보려면 `gestalt outcome collect`를 부른다.
- 2.5초가 지나면 멈춘다. 실패를 적는 시간까지 합쳐 응답이 늦어지는 시간을 3초 안으로 맞추려고 잡은 값이다. 기록 파일의 잠금을 기다리는 시간과 수집 전에 실행 기록을 저장하는 시간은 여기에 안 들어간다. 로컬 PR은 하나 읽을 때마다 시간을 확인한다.
- 커밋을 잇다가 멈추면 이은 결과를 저장하지 않아서 다음 수집이 같은 커밋부터 다시 본다. 수치를 세다가 멈추면 센 스펙은 저장하고 못 센 스펙만 다음 수집이 센다. 매번 멈추면 시간 상한이 없는 `gestalt outcome collect`로 이어서 모은다.
- 실패하거나 멈춰도 `execute_start`의 응답은 달라지지 않는다. 이유는 서버 로그(stderr)의 `[outcome]`이 든 줄과 `outcomes.json`의 `lastCollectError`에 남고 `gestalt outcome show`에서도 보인다. 다음에 스펙 전체를 모으는 데 성공하면 `lastCollectError`를 지운다.

끄려면 MCP 서버를 띄운 폴더의 `gestalt.json`에서 [`outcome.autoCollect`](./configuration.md#머지-뒤-결과-수집-outcome)를 `false`로 둔다. 꺼도 실행 기록은 그대로 남고 직접 모을 수 있다.

### 명령

레포 안에서 부른다. 어느 워크트리에서 불러도 같은 기록 파일을 쓴다.

```bash
gestalt outcome collect                    # 실행 기록이 있는 스펙을 모두 모은다
gestalt outcome collect --spec <specId>    # 스펙 하나만 모은다
gestalt outcome show                       # 모아 둔 결과를 본다
gestalt outcome show <specId>              # 이은 커밋과 실행별 점수까지 본다
```

`collect`는 자동 수집과 달리 관찰 기간이 안 끝난 스펙도 지금까지의 수치를 센다.

| `collect` 옵션    | 동작                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--spec <id>`     | 이 스펙만 모은다. 다른 스펙은 겹치는 커밋을 가릴 때만 보고 둘이 같이 잡은 추정 커밋은 다른 스펙의 연결에서도 뺀다. `scannedTip`과 `lastCollectAt`은 안 바꾼다. 실행 기록이 없는 스펙이면 종료 코드 1로 끝난다 |
| `--window <days>` | 관찰 기간을 1에서 90 사이 정수로 준다. 이번에만 쓰는 값이라 안 끝난 스펙은 다음 수집 때 설정값으로 돌아간다                                                                                                   |
| `--refresh`       | `final`과 `expired`인 결과까지 처음부터 다시 잇고 센다. 기간을 바꿔 다시 셀 때도 쓴다. 이 옵션이 없으면 `expired`는 한 번만 센다                                                                              |
| `--dry-run`       | 어느 커밋을 어떤 근거로 이었는지만 보여 주고 기록 파일은 안 바꾼다                                                                                                                                            |
| `--json`          | JSON으로 낸다                                                                                                                                                                                                 |

`show`는 기록 파일에 있는 것만 보여 주고 새로 모으지 않는다. 옵션은 `--json` 하나다. 마지막으로 훑은 기본 브랜치 커밋과 수집 시각, 마지막 수집 오류, 아직 안 모은 스펙 번호도 같이 나온다.

## 테스트가 실제 기록에 못 쓰게 막기

테스트 설정(`tests/env-setup.ts`와 패키지마다 있는 `packages/*/tests/env-setup.ts`)이 `GESTALT_TEST_WRITE_GUARD=1`을 켠다. 켜져 있으면 `outcomes.json`과 `memory.json`을 쓰는 함수가 경로를 먼저 보고 OS 임시 폴더나 `.gestalt-test` 아래가 아니면 예외를 던진다. 심링크는 풀어서 본다. 환경 변수라 테스트가 띄운 하위 프로세스에도 그대로 걸린다.

예외로 여는 스위치는 없다. 새 테스트가 막히면 이렇게 고친다.

- 세션을 돌리는 테스트는 `cwd`나 `assignedWorktree`로 임시 폴더를 넘긴다. `process.cwd()`만 바꾸면 세션을 시작한 레포를 따라가 실제 경로에 쓰려 할 수 있다.
- `ProjectMemoryStore`를 직접 만드는 테스트는 임시 폴더를 인자로 준다.
- 하위 프로세스에 `env`를 새로 만들어 넘기면 `GESTALT_TEST_WRITE_GUARD`와 `TMPDIR`도 같이 넘긴다. `TMPDIR`이 빠지면 하위 프로세스가 임시 폴더를 다른 곳으로 알아 멀쩡한 쓰기까지 막힌다.
- 패키지를 새로 만들면 그 패키지의 `env-setup.ts`에서도 켠다. 빠뜨리면 `tests/unit/outcome/test-isolation.contract.test.ts`가 실패한다.

MCP 도구는 기록 실패를 로그로만 남기므로 가드에 막혀도 테스트가 바로 실패하지는 않는다. 파일을 읽어 확인하는 테스트에서만 드러난다.
