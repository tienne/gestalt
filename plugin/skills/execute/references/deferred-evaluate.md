# 미룬 evaluate 이어 받기

PR 여러 개로 나눈 계획은 워커가 자기 워크트리에서 결과를 내거나 코디네이터가 PR 주소만 남겨 대신 내고 evaluate는 PR이 다 머지될 때까지 미룬다([`dispatch`](../../dispatch/SKILL.md) 2단계). 그 세션을 나중에 이어 받아 평가하는 절차다. 미룬 세션이 직접 하든 새로 뜬 세션이 하든 같다.

**1. 세션 확인**

- 세션 id는 미룬 기록([`_shared/multi-pr.md`](../../_shared/multi-pr.md) 5절)에 적힌 UUID를 쓴다. `active`나 `latest`로 부르지 않는다. `active`는 워크트리마다 따로 기록되고 `latest`는 그 사이 다른 실행이 시작됐으면 그 세션을 고른다.
- `{ "action": "status", "sessionId": "<UUID>" }`로 상태를 본다. `awaiting_human`이면 [본문](../SKILL.md)의 Flow D부터 한다. `executing`이면 아래 표로 어디서 이어 받을지 고른다. 처음 미룬 evaluate만이 아니라 이 절의 5단계에서 새 PR을 기다리는 세션도 여기로 온다.

| `hasEvaluation` | `evolveStage` | 뜻 | 할 일 |
|---|---|---|---|
| `false` | `null` | 처음 미룬 evaluate | `resumeContext.nextTaskIds`가 비었으면 이어 받는다. 남았으면 제출 안 한 PR 묶음이 있는 것이라 dispatch로 돌아간다. 비었는데 `completedTaskIds`가 `totalTasks`보다 적으면 `blockedTasks`를 사람에게 알린다. `completedTaskIds`에 없는 나머지 태스크(건너뛰었거나 막힌 태스크를 기다린다)도 함께 알린 뒤 이 절의 2단계로 간다 |
| `true` | `fix` | Flow A가 고칠 PR을 기다린다 | 미룬 기록에 덧붙인 고칠 PR을 이 절의 2단계로 확인하고 이 절의 3단계대로 기본 브랜치를 받는다. `evolve_fix`로 `fixTasks`를 낸 뒤 이 절의 4단계로 간다. `fixDescription`에 PR URL을 적고 `artifacts`는 `gh pr diff --name-only` 결과로 채운다 |
| `false` | `fix` | Flow A가 `fixTasks`를 냈고 다시 평가하기 전이다 | 고칠 PR은 `fixTasks`를 내기 전에 머지를 확인했다. 이 절의 3단계대로 평가할 자리가 그 PR까지 받은 상태인지 보고 이 절의 4단계로 간다 |
| `true` | `re_executing` | Flow B, C가 새 PR 묶음을 기다린다 | status의 `taskBreakerThreshold`부터 본다. `0`이 아니면 `resumeContext.nextTaskIds`로 판단한다. 목록에 태스크가 남았으면 아직 안 끝난 태스크가 있으니 이 절의 5단계 Flow B, C 행으로 돌아간다. 비었으면 `blockedTasks`를 사람에게 알린 뒤 이 절의 2단계로 간다. `0`이면 `nextTaskIds`를 보지 않고 status의 `taskResults` 개수를 `resumeContext.totalTasks`와 비교한다. 모자라면 5단계 Flow B, C 행으로 돌아가고 같으면 2단계로 간다. 돌아갈 때 패치는 이미 냈으니 다시 내지 않고 지시서에 적을 평가 결과는 미룬 기록의 "직전 평가" 칸에서 가져온다 |
| 그 밖의 조합 | | 이 절의 PR 흐름 밖이다. Lateral 중이면 `true`와 `lateral`, 사람 게이트를 푼 직후면 `true`와 `null`이다 | 이 절로 이어 받지 않는다. status 응답의 `hasEvaluation`, `evolveStage`, `evaluateStage` 값과 미룬 기록의 PR 목록을 사람에게 보고하고 멈춘다 |

- 세션 기록은 계획을 세운 머신의 이벤트 저장소(`~/.gestalt/events.db`, `GESTALT_HOME`을 줬으면 그 아래)에 기한 없이 남는다. 다른 머신에서는 같은 UUID로 못 찾으니 그 머신에서 이어 받는다.

**2. PR이 다 머지됐는지 확인**

엔진은 PR을 모른다. 일부만 머지된 채 evaluate를 부르면 받아 온 변경만 보고 평가하니 부르기 전에 미룬 기록의 PR마다 확인한다.

```bash
gh repo view --json defaultBranchRef -q .defaultBranchRef.name
gh pr view <PR URL> --json state,mergedAt,baseRefName
```

| 결과 | 할 일 |
|---|---|
| 모두 `MERGED`이고 `baseRefName`이 기본 브랜치 | 이 절의 3단계로 간다 |
| `MERGED`인데 `baseRefName`이 다른 PR의 브랜치 | 쌓은 PR이 아래 PR 브랜치로 머지된 경우다. 아래 PR이 그 뒤에 기본 브랜치로 머지됐으면(아래 PR의 `mergedAt`이 더 늦으면) 머지된 것으로 본다. 아니면 그 변경이 기본 브랜치에 없으니 사람에게 묻는다 |
| 하나라도 `OPEN` | evaluate를 부르지 않는다. 안 머지된 PR 목록을 보고하고 멈춘다 |
| `CLOSED` | 머지 없이 닫힌 PR이다. 그 PR의 태스크는 결과가 없는 셈이니 다시 올릴지 스펙에서 뺄지 사람에게 묻는다. 정하기 전에는 evaluate를 부르지 않는다 |

**3. 평가할 자리에 기본 브랜치 받기**

- 계획을 세운 코디네이터 워크트리가 남아 있으면 거기서 한다. 엔진이 구조 검사 명령을 그 자리의 package.json으로 만든다.
- 지워졌으면 같은 레포의 다른 체크아웃에서 하고 evaluate마다 `cwd`를 싣는다. 먼저 `git remote get-url origin`이 미룬 기록의 PR이 있는 레포와 같은지 본다. 엔진도 계획 때 체크아웃 경로(`codeGraphRepoRoot`)와 GitHub origin을 기록한 세션이면 origin을 맞춰 보고 다르면 거절한다. 다만 둘 중 하나라도 기록이 없는 세션은 엔진이 확인하지 않으니 이 확인을 건너뛰지 않는다. 엔진이 거절하거나 `cwd`를 실어 다시 부르라는 에러를 내면 응답의 `nextStep`대로 다시 부른다.
- 레포 루트에서 작업 트리가 깨끗한지 본다. 커밋 안 한 변경이 있으면 받지 말고 사람에게 묻는다. 엔진이 `execute_start` 때 `cwd`에 써 두고 Call 3까지 남기는 활성 기록은 변경으로 치지 않는다. `cwd`가 레포 하위 디렉토리였어도 걸리도록 glob으로 뺀다.

  ```bash
  git status --porcelain -- . \
    ':(exclude,glob)**/.gestalt/active-session.json' \
    ':(exclude,glob)**/.claude/rules/gestalt-active.md' \
    ':(exclude,glob)**/.grok/rules/gestalt-active.md'
  ```

  Codex 호스트는 별도 파일 대신 `AGENTS.md` 안의 `<!-- gestalt-active-start -->`와 `<!-- gestalt-active-end -->` 사이를 고친다. `AGENTS.md`가 없으면 그 구간만 담은 파일을 새로 만든다. 그래서 위 출력에 `AGENTS.md`만 남았으면 `git diff -- AGENTS.md`(새 파일이면 파일 내용)를 열어 바뀐 줄이 전부 그 구간 안에 있는지 본다. 구간 안뿐이면 변경으로 치지 않는다.
- `git fetch origin` 뒤 `git merge --ff-only origin/<기본 브랜치>`로 받는다. 빨리 감기가 안 되면 멈추고 사람에게 묻는다. 구조 검사가 머지된 코드를 보려면 이렇게 받아야 한다. 테스트를 좁히는 건 계획을 세운 체크아웃(`codeGraphRepoRoot`)이 남아 있고 그 자리에 코드 그래프가 있을 때뿐이다. 그때는 실행을 시작한 커밋 이후 머지된 PR이 전부 테스트 선택에 들어간다. 다른 체크아웃에서 평가하거나 코드 그래프가 없으면 test 명령을 좁히지 않고 그대로 돈다.

**4. evaluate 부르기**

[본문](../SKILL.md#phase-3--evaluate) Phase 3의 Call 1~3대로 하되 `sessionId`는 UUID로 싣고 `cwd`는 이 절의 3단계에서 고른 자리로 싣는다.

```json
{ "action": "evaluate", "sessionId": "<UUID>", "cwd": "<평가할 체크아웃>" }
```

사람이 결과를 보고 답할 수 있으면 Phase 3 Call 1처럼 `"humanPresent": true`도 싣는다.

채점 절차는 [채점 맡기고 제출하기](../SKILL.md#채점-맡기고-제출하기)와 같다. 구현하지 않은 세션이 이어 받았어도 서브에이전트에 맡긴다.

패킷의 `changedFiles`와 `diffCommands`는 실행을 시작한 커밋을 기준으로 잡아서 머지된 PR의 변경이 들어 있고 그 사이 머지된 다른 PR의 변경도 섞인다. 맡기기 전에 미룬 기록의 PR마다 `gh pr diff <PR URL> --name-only`의 파일이 `changedFiles`에 있는지 본다. 빠졌으면 그 PR까지 받았는지 이 절의 3단계대로 다시 확인하고 받았으면 그대로 맡긴다. `omittedCount`나 `changedFilesError`가 있으면 목록이 다 실리지 않은 것이라 이 비교는 건너뛴다.

Call 3이 끝나면 그 자리의 활성 세션 기록은 이 세션을 가리킬 때만 지워진다. 그 사이 같은 자리에서 다른 실행을 시작했으면 그 기록은 남는다.

**5. Evolve로 가면**

고칠 코드도 PR로 들어가야 한다. 평가한 자리에서 바로 고쳐 커밋하지 않는다.

| 흐름 | 할 일 |
|---|---|
| Flow A | `plan_amend`로 이름만 더하면 되고 고칠 코드가 없으면 PR을 띄우지 않는다. [Flow A](../SKILL.md#flow-a--structural-fix)의 첫 문단대로 `evolve_fix`를 `fixTasks: []`로 부른 뒤 이 절의 4단계로 간다. 고칠 코드가 있으면 다음과 같이 한다. `evolve_fix`로 `fixContext`를 받고 실패한 명령과 출력을 지시서에 담아 고칠 PR 하나를 [`handoff`](../../handoff/SKILL.md)로 띄운다. 고칠 PR의 URL과 브랜치를 미룬 기록에 덧붙인다. PR이 머지되면 이 절의 3단계대로 기본 브랜치를 받고 `fixTasks`를 낸 뒤 이 절의 4단계로 간다. `fixDescription`에 PR URL을 적고 `artifacts`는 `gh pr diff --name-only` 결과로 채운다. 그 사이 세션이 끝났으면 이 절의 1단계 표에서 `evolveStage`가 `fix`인 두 행 가운데 `hasEvaluation`이 맞는 쪽으로 이어 받는다 |
| Flow B, C | 패치(`evolve_patch`나 `evolve_lateral_result`)를 내기 전에 직전 평가의 AC별 `gaps`와 실패한 명령, 종료 코드, 출력을 비밀 값을 가려 미룬 기록의 "직전 평가" 칸에 적는다. 앞 평가 내용이 있으면 덮어쓴다. 스펙은 맞고 코드만 덜 됐으면 `specPatch`를 `{}`로 낸다. 받은 `impactedTaskIds`를 새 PR 묶음으로 나눠 dispatch 2단계 소절대로 handoff의 PR 여러 개 경로로 보낸다. 지시서마다 그 태스크가 맡은 AC의 `gaps`와 실패한 명령, 종료 코드, 출력을 미룬 기록의 "직전 평가" 칸에서 옮겨 적는다. 비밀 값은 가린 채로 둔다. `worker_done`마다 그 PR 묶음의 태스크를 `evolve_re_execute`로 대신 낸다. PR이 머지되기 전이라 이 워크트리에는 바뀐 파일이 없으니 `artifacts`는 비우고 `noCodeChange: true`로 낸다. `output`에는 PR URL과 브랜치, 바꾼 파일 목록(`gh pr diff <PR URL> --name-only`)을 적는다. 기본 브랜치는 PR 묶음의 결과를 다 낸 뒤에 받는다. 먼저 받으면 들어온 파일마다 이유를 요구받는다. 새 PR을 미룬 기록에 덧붙이고 PR이 다 머지되면 이 절의 1단계부터 다시 한다. `unclaimedAcIds`가 오면 그 AC를 구현할 PR 묶음을 지시서에 적는다. `impactedTaskIds`가 비었는데 `unclaimedAcIds`가 있으면 그 AC를 구현할 PR 하나를 handoff로 띄우고 URL과 브랜치를 미룬 기록에 덧붙인다. 지시서에는 AC 문장을 적고 `gaps`와 실패한 명령 결과를 같은 칸에서 비밀 값을 가린 채로 옮겨 적는다. PR이 머지되면 이 절의 1단계부터 다시 한다. `impactedTaskIds`와 `unclaimedAcIds`가 둘 다 비었으면 PR을 띄우지 않는다. `nextAction`이 없으면 다시 평가할 수 없는 세션이라 사람에게 보고하고 멈춘다. `waitingAcIds`가 있으면 Flow B의 `waitingAcIds` 안내대로 처리하고 이 절의 4단계로 간다. `nextAction`이 있고 `waitingAcIds`가 없으면 고칠 코드가 남았는지 본다. 남았으면 그 내용을 AC에 적어 다시 패치한다. 남지 않았으면 이 절의 4단계로 간다 |
