# 실행 기록 (`.gestalt/outcomes.json`)

`ges_execute`로 실행할 때마다 목표, 해상도 점수, evolve 횟수, 첫 점수와 최종 점수를 레포마다 파일 하나에 남긴다. 워크트리 여럿이 이 파일을 같이 쓰므로 워크트리를 지워도 거기서 돌린 기록은 남는다. 배경은 [설계 제안서](./proposals/outcome-feedback.md)에 있고 이 문서는 지금 들어간 것만 적는다.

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
  }
}
```

- `goal`은 한 줄로 접어 200자까지만 남긴다.
- `resolutionScore`는 스펙의 해상도 점수다. 점수 없이 만든 텍스트 스펙이면 `null`이다.
- `firstScore`는 처음 받은 점수이고 `finalScore`는 마지막으로 받은 점수다. 한 번만 평가했으면 둘이 같고 평가를 안 받았으면 둘 다 `null`이다. 구조 검사에서 막혀 세션에 0점이 남은 것은 평가로 치지 않는다.
- `branch`는 detached HEAD면 `null`이다. `baselineHead`는 실행을 시작할 때의 커밋이다.
- `files`는 태스크가 바꿨다고 보고한 파일이다. 레포 상대 경로로 200개까지 남긴다. `fileCount`는 자르기 전 개수라 `files`보다 크면 뒤가 잘린 것이다.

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

| 자리                                                     | 내용                                                                                                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 활성 규칙 파일(`.claude/rules/gestalt-active.md` 등)     | 모든 커밋 메시지 끝에 이 줄을 붙이라는 지시. `execute_start`에 `cwd`를 줬을 때 생기고 `cwd`를 준 평가가 끝나면 지워진다. 응답을 잃었을 때 여기서 다시 찾을 수 있다 |
| `execute_start` 응답(`executing`, `all_tasks_completed`) | `commitTrailer` 필드에 줄이 통째로 온다                                                                                                                            |
| 평가 완료 응답(`completed`, `awaiting_human_check`)      | 같은 필드가 온다. 구조 검사에서 멈춘 `completed`에도 온다. 규칙 파일이 지워진 뒤에 커밋해도 붙일 수 있다                                                           |
| `resume` 응답(`resume_context`, `awaiting_human`)        | 같은 필드가 온다                                                                                                                                                   |
| 게이트 해소 응답(`gate_resolve`의 `gate_resolved`)       | 같은 필드가 온다                                                                                                                                                   |
| 종료 응답(`terminated`)                                  | 같은 필드가 온다. `evolve`, `evolve_lateral`, `gate_resolve`에서 온다                                                                                              |
| 다른 워커에게 넘기는 지시서                              | 워커는 맡긴 쪽 세션의 응답을 못 보므로 맡긴 쪽이 줄을 옮겨 적는다                                                                                                  |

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

지금 이 줄은 로컬 PR을 만들 때만 읽는다([스펙 번호](./local-pr.md#스펙-번호)). `outcomes.json`에는 커밋을 적지 않는다.

## 테스트가 실제 기록에 못 쓰게 막기

테스트 설정(`tests/env-setup.ts`와 패키지마다 있는 `packages/*/tests/env-setup.ts`)이 `GESTALT_TEST_WRITE_GUARD=1`을 켠다. 켜져 있으면 `outcomes.json`과 `memory.json`을 쓰는 함수가 경로를 먼저 보고 OS 임시 폴더나 `.gestalt-test` 아래가 아니면 예외를 던진다. 심링크는 풀어서 본다. 환경 변수라 테스트가 띄운 하위 프로세스에도 그대로 걸린다.

예외로 여는 스위치는 없다. 새 테스트가 막히면 이렇게 고친다.

- 세션을 돌리는 테스트는 `cwd`나 `assignedWorktree`로 임시 폴더를 넘긴다. `process.cwd()`만 바꾸면 세션을 시작한 레포를 따라가 실제 경로에 쓰려 할 수 있다.
- `ProjectMemoryStore`를 직접 만드는 테스트는 임시 폴더를 인자로 준다.
- 하위 프로세스에 `env`를 새로 만들어 넘기면 `GESTALT_TEST_WRITE_GUARD`와 `TMPDIR`도 같이 넘긴다. `TMPDIR`이 빠지면 하위 프로세스가 임시 폴더를 다른 곳으로 알아 멀쩡한 쓰기까지 막힌다.
- 패키지를 새로 만들면 그 패키지의 `env-setup.ts`에서도 켠다. 빠뜨리면 `tests/unit/outcome/test-isolation.contract.test.ts`가 실패한다.

MCP 도구는 기록 실패를 로그로만 남기므로 가드에 막혀도 테스트가 바로 실패하지는 않는다. 파일을 읽어 확인하는 테스트에서만 드러난다.
