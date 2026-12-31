---
name: dispatch
version: "1.0.0"
description: "실행 세션의 착수 가능 태스크를 외부 에이전트 런타임(Orca)의 터미널로 뿌려 병렬 실행한다. 워커별로 다른 에이전트 CLI를 쓰거나, 진행을 터미널로 들여다봐야 하거나, 오래 걸리는 실행을 추적해야 할 때 쓴다. opt-in 대안 백엔드다 — 외부 런타임이 없으면 execute 스킬의 기본 병렬 경로(호스트 Agent 도구)가 그대로 낫고, 이 스킬은 그 사실을 밝히고 물러난다. 계획 수립이나 평가는 execute 스킬이 담당한다."
triggers:
  - "orca로 실행"
  - "orca로 병렬"
  - "워커로 뿌려"
  - "터미널로 뿌려"
  - "병렬 디스패치"
  - "다른 에이전트로 실행"
  - "codex로 실행"
  - "워커 띄워서 실행"
inputs:
  sessionId:
    type: string
    required: false
    description: "실행 세션 ID. active 또는 latest도 가능. 비우면 active로 본다"
  agent:
    type: string
    required: false
    description: "워커에 띄울 에이전트 CLI(claude, codex, gemini 등). 비우면 확인 후 결정"
  maxConcurrent:
    type: number
    required: false
    description: "동시에 띄울 워커 수 상한. 비우면 ready 집합 크기와 4 중 작은 값"
outputs:
  - dispatched_tasks
  - worker_results
routing:
  note: "런타임 감지 → 같은 워크트리에 터미널 → worker_done 대기 → ready 재계산. 런타임 없으면 execute의 기본 병렬 경로"
---

# Dispatch Skill

> **호스트별 도구와 모델 호출** → [`../_shared/host-runtime.md`](../_shared/host-runtime.md). 실행 전에 읽고 현재 호스트에 맞게 적용한다.

실행 세션에서 지금 착수 가능한 태스크를 외부 에이전트 런타임의 터미널로 뿌려 병렬 실행한다. 게슈탈트가 무엇을 언제 할 수 있는지 계산하고 외부 런타임이 워커를 띄우고 생애주기를 추적한다.

> **도구가 없을 때** → [`../_shared/tool-availability.md`](../_shared/tool-availability.md)
> 이 스킬은 외부 CLI에 의존한다. 없으면 흉내내지 않고 어느 경로로 갈지 밝히고 기본 경로로 넘긴다.

## 이 스킬을 쓸 이유가 없는 경우가 많다

`execute` 스킬은 이미 `parallelGroups`를 읽어 호스트의 Agent 도구로 병렬 실행한다. 외부 런타임 없이 동작하고 더 가볍다. **기본값은 그쪽이다.**

이 스킬로 얻는 것은 병렬 자체가 아니라 세 가지다.

| 얻는 것 | 기본 경로로는 |
|---------|---------------|
| 워커별로 다른 에이전트 CLI (codex, gemini 등 혼용) | 불가 — 호스트 모델 하나 |
| 사람이 워커 진행을 터미널로 들여다보기 | 불가 — Agent 도구 내부는 안 보임 |
| `worker_done` 생애주기, 사람 판단 요청 | 없음 |

같은 태스크의 연속 실패는 서버가 막으므로 어느 경로든 같다([execute 스킬의 막힌 태스크](../execute/SKILL.md#막힌-태스크)).

셋 다 필요하지 않으면 이 스킬을 쓰지 않는다. 사용자가 "orca로", "codex로", "워커 띄워서"처럼 **명시적으로 외부 런타임이나 다른 CLI를 지목했을 때만** 발동한다. 단지 병렬로 빠르게 돌리고 싶다는 요청은 execute 스킬로 보낸다.

## 0단계: 런타임 감지 — 없으면 여기서 끝낸다

**존재 여부만으로 판단하지 않는다.** 리눅스에서 `orca`는 GNOME 스크린리더 이름이다. `which orca`로 찾으면 엉뚱한 프로그램에 명령을 보내게 된다.

실행 파일 결정 순서:

1. 리눅스이고 Orca 관리 터미널 밖이면 `orca-ide`
2. 그 외에는 `orca`

결정한 실행 파일로 런타임이 실제로 응답하는지 확인한다.

```bash
<실행파일> status --json
```

이 응답이 정상 JSON이고 런타임이 도달 가능할 때만 진행한다. 이후 모든 명령에 같은 실행 파일을 쓴다.

**감지에 실패하면 아래를 사용자에게 말하고 멈춘다.**

```
Orca 런타임이 붙지 않아 워커 디스패치는 못 합니다.
대신 execute 스킬의 기본 병렬 경로(호스트 Agent 도구)로 진행할 수 있어요 — 이건 외부 도구 없이 동작합니다.
그쪽으로 갈까요?
```

**감지 실패를 성공으로 보고하지 않는다.** Agent 도구로 돌렸으면 "Orca로 디스패치했다"고 말하지 않는다. 어느 경로로 돌았는지 완료 보고에 명시한다.

## 1단계: 착수 가능한 태스크 읽기

```json
{ "action": "status", "sessionId": "active" }
```

응답의 `nextTaskIds`가 지금 동시에 착수 가능한 태스크 집합이다. `sessionId`에는 `active`나 `latest`를 그대로 넣을 수 있다.

- `nextTaskIds`가 비어 있으면 진행할 게 없다. 모든 태스크가 끝났으면 evaluate로 넘긴다. 계획이 PR 여러 개로 나뉘었으면 넘기지 않고 2단계 아래 소절대로 PR이 다 머지될 때까지 미룬다. 남은 태스크가 있는데 비었으면 왜 비었는지(의존성 미충족, 막힌 태스크) 확인해 보고한다. 응답에 `blockedTasks`가 있고 돌릴 태스크가 더 없으면 evaluate로 넘긴다. 이때도 계획이 PR 여러 개로 나뉘었으면 낸 PR이 다 머지될 때까지 미룬다.
- `nextTaskIds`가 1개면 디스패치 이득이 없다. 그 사실을 말하고 기본 경로를 권한다. 다만 계획이 PR 여러 개로 나뉘었으면 개수로 거르지 않고 2단계로 간다. ready가 PR 하나 쪽뿐이어도 그 PR은 새 워커 세션과 자기 브랜치에서 시작해야 해서다.
- 그 밖에는 2개 이상일 때만 아래로 간다.

## 2단계: 워커를 어디에 띄울지 — 기본은 같은 워크트리

**병렬 실행은 워크트리를 나눌 이유가 아니다.** 같은 워크트리에 에이전트 터미널을 여럿 띄우는 것이 기본이다. 이유가 둘이다.

1. Orca 자체 가이드가 그렇게 말한다 — 독립 태스크, 병렬 실행, 편의, 체크아웃 분리 선호는 모두 격리 요건이 아니다. 같은 브랜치 안의 병렬 쪼개기에서는 파일 충돌로 공유가 불가능할 때만 워크트리를 만든다. 티켓, 브랜치, PR 단위로 끝나는 일은 워크트리 위임이 맞으니 [`handoff`](../handoff/SKILL.md)로 보낸다.
2. 같은 워크트리면 `.gestalt/`를 공유한다. 코드 그래프와 memory가 그대로 살아 있다. 워크트리를 나누면 워커마다 그래프가 비어 blast-radius를 못 쓰고 memory도 빈 상태로 시작한다.

```bash
<실행파일> terminal create --worktree active --title <task-id> --command "<agent>" --json
<실행파일> terminal wait --terminal <handle> --for tui-idle --timeout-ms 60000 --json
```

`tui-idle`을 기다리는 건 프롬프트가 씹히는 것을 막기 위한 것이다. 항상 `--timeout-ms`를 넘긴다.

워크트리를 새로 만드는 것은 **ready 집합의 태스크들이 같은 파일을 건드릴 때만**이다. 그 경우 먼저 사용자에게 충돌을 짚고 워크트리 분리가 필요하다고 말한 뒤 진행한다. 워크트리를 나눴다면 그 워커는 코드 그래프와 memory가 비어 있다는 사실도 함께 알린다. 그 워커의 브리핑에는 고치기 전에 자기 워크트리를 `cwd`로 넣어 `execute_start`를 한 번 부르고 `execute_task`에도 같은 `cwd`를 넣으라고 적는다.

### PR 여러 개로 나뉜 계획은 PR마다 handoff로 보낸다

스펙이 일을 PR 여러 개로 나눴으면 그 계획의 태스크는 이 스킬의 터미널에 넣지 않는다. 스펙 constraints에 PR 목록과 머지 순서, PR 의존이 있으면 그런 계획이다([`_shared/multi-pr.md`](../_shared/multi-pr.md) 1절). 같은 워크트리 워커는 모두 지금 브랜치에 커밋해서 PR마다 브랜치를 따로 딸 수 없다. 위의 워크트리 분리 조건으로도 못 가른다. 의존이 없는 PR끼리는 같은 파일을 안 고치기 때문이다. 태스크가 PR보다 작게 나뉘어도 같다. PR 1의 첫 태스크와 PR 3의 첫 태스크가 함께 ready라고 같은 워크트리에 뿌리면 의존 없는 두 PR의 커밋이 한 브랜치에 섞인다.

그래서 PR 하나에 드는 태스크를 한데 모아 넘긴다. 아래에서는 이 모음을 PR 묶음이라 부른다.

1. 스펙의 PR 목록과 태스크 제목, 설명을 보고 태스크마다 어느 PR에 드는지 정한다. 어느 PR에도 못 넣는 태스크가 있으면 띄우기 전에 사용자에게 묻는다.
2. PR 묶음 밖 태스크에 걸린 의존이 다 끝난 PR 묶음을 [`handoff`](../handoff/SKILL.md)의 PR 여러 개 경로로 넘긴다. PR 묶음 하나가 워커 하나의 일이다. handoff가 PR마다 하위 워크트리와 브랜치를 따로 만들고 base는 공용 문서 2절 표대로 고른다. 의존 없는 PR 묶음끼리는 동시에 넘기고 그 수는 3단계의 `maxConcurrent` 상한을 따른다.
3. 워커는 PR 묶음의 태스크를 다 하고 PR을 올린 뒤 인계 문서를 쓰고 `worker_done`으로 멈춘다. 같은 머신의 워커는 태스크 결과도 직접 낸다. 코드를 고치기 전에 자기 워크트리를 `cwd`로 넣어 `execute_start`를 한 번 부르고 태스크를 마칠 때마다 같은 `cwd`로 `execute_task`를 낸다. 서버가 그 워크트리의 변경과 대조하니 바꾼 파일을 `artifacts`에 적는다. Evolve로 다시 보낸 PR 묶음은 다르다. 워커가 결과를 내지 않고 코디네이터가 `evolve_re_execute`로 대신 낸다.
4. `worker_done`을 받으면 ready 집합을 다시 읽어 PR 묶음의 태스크가 다 기록됐는지 본다. 원격 머신 워커는 이벤트 DB가 달라 결과를 이 세션에 못 낸다. 그 태스크와 워커가 못 낸 태스크는 코디네이터가 이 머신에서 서로 의존하는 순서대로 `execute_task`로 대신 제출한다. 이때 `cwd`는 넣지 않는다. 바뀐 파일은 PR 브랜치에만 있고 이 워크트리에는 없어서 `artifacts`에 적으면 대조에서 거절된다. 그래서 `artifacts`는 비우고 `noCodeChange: true`를 내고 `output`에 PR URL과 브랜치, 인계 문서 경로를 적는다. 기본 브랜치는 PR 묶음의 결과를 다 낸 뒤에 받는다. 먼저 받으면 들어온 파일마다 이유를 요구받는다. Evolve로 다시 보낸 PR 묶음은 `execute_task` 대신 `evolve_re_execute`로 내고 나머지는 같다.

넘긴 PR 묶음의 태스크는 제출하기 전까지 ready 집합에 남아 있다. 워커가 끝나기 전에 다시 넘기지 않는다. 그 워커의 `worker_done`은 handoff가 띄운 Run의 메일함으로 온다. 4단계 대기에 안 잡히면 `check --run <id> --wait`로 그 Run을 따로 기다린다. 두 메일함을 대기 하나로 같이 보는지는 돌려보지 않았다.

PR 묶음의 결과가 다 들어와도 이 워크트리에서 evaluate로 넘기지 않는다. 바뀐 코드가 PR 브랜치에만 있어서 여기서 평가하면 변경이 하나도 없는 트리를 검사한다. 그러면 그대로 통과로 나오거나 AC 미충족으로 나와 Evolve 단계에서 이 워크트리에 태스크를 다시 돌리게 된다. PR이 다 머지되면 이 워크트리에 기본 브랜치를 받아 온 뒤 execute 스킬의 evaluate를 돌린다. 머지 확인부터 Evolve까지의 절차는 [execute 스킬의 미룬 evaluate 이어 받기](../execute/SKILL.md#미룬-evaluate-이어-받기)에 있다. 그 전에는 실행 세션 UUID와 PR 목록을 지시서 폴더의 `evaluate-deferred.md`에 남긴다(공용 문서 5절). 그 세션이 끝나도 다른 세션이 이 기록으로 이어 받는다. 완료 보고에는 evaluate를 미뤘다는 사실과 기록 경로, PR마다 워커가 돌린 검증 결과를 적고 멈춘다.

PR 하나로 끝나는 계획은 지금처럼 이 스킬대로 같은 워크트리에 뿌린다.

### 원격 Orca 서버로는 뿌리지 않는다

페어링된 원격 서버(`orca host list`에서 `--environment <이름>`으로 나오는 대상)는 이 스킬의 워커 자리가 아니다. 이 스킬이 기대는 전제가 원격에서는 깨진다.

- 같은 워크트리를 못 쓴다. 원격 서버는 디스크가 따로라 `--worktree active`나 `current`가 저쪽 워크트리를 가리키지 못하고 오르카도 원격의 `current`와 `new-child`를 거절한다. 원격 워커는 늘 저쪽의 독립 워크트리에서 돈다. 그러면 `.gestalt/`를 공유한다는 이유가 사라진다.
- 결과를 같은 실행 세션에 못 낸다. 게슈탈트 이벤트 DB가 홈 디렉토리 아래라서 원격 워커의 MCP 서버는 저쪽 DB를 연다. 워커가 `ges_execute action=execute_task`로 낸 결과가 이 머신의 세션에 안 들어간다. 이건 구조를 보고 판단한 것이고 원격에서 돌려보지는 않았다.
- 3단계 명령이 그대로 안 통한다. `terminal create --environment <이름>`이 낸 핸들은 원격 서버 것이라 이 머신의 `orchestration dispatch --to <핸들>`로 넣을 수 없다. `dispatch`에도 `--environment`를 붙이면 태스크가 원격 서버의 Run에 생겨 코디네이터의 Run과 갈라진다. 오르카 가이드는 원격 워커를 `worker-start --on` 하나로만 띄우고 Run과 Task는 지금 서버에 둔다(`orca skills get orchestration --reference placement-and-remote`).

그래서 태스크를 원격 머신에 맡겨야 하면 [`handoff`](../handoff/SKILL.md)의 원격 경로로 보낸다. 그 태스크는 브랜치 단위의 독립 작업으로 넘기고 워커의 `worker_done` 보고를 받아 코디네이터가 이 머신에서 `execute_task`로 대신 제출한다. 바뀐 파일이 이 워크트리에 없으니 PR 묶음을 대신 제출할 때처럼 `artifacts`는 비우고 `noCodeChange: true`로 낸다. ready 집합의 나머지 태스크는 이 스킬대로 같은 워크트리에 뿌린다.

원격 위임은 메인 세션이 맡는다. 디스패치된 워커가 `worker-start`를 부르면 기본 설정에서 `nested_worker_depth_exceeded`로 거절된다. handoff 쪽 시험에서 확인했다. 이 스킬의 `terminal create`와 `dispatch --inject` 경로도 같은 제한에 걸리는지는 확인하지 않았다.

## 3단계: 태스크를 디스패치한다

태스크마다 Orca 오케스트레이션 태스크를 만들고 워커에 넣는다. `--inject`가 워커에게 생애주기 프리앰블을 붙여 `worker_done`을 보내게 한다.

```bash
<실행파일> orchestration task-create --spec "<태스크 브리핑>" --json
<실행파일> orchestration dispatch --task <task_id> --to <handle> --inject --json
```

**태스크 브리핑에 반드시 담을 것:**

- 게슈탈트 실행 세션 ID(UUID 원문 — 워커는 다른 프로세스라 `active`가 다르게 해석될 수 있다)
- 이 워커가 맡은 게슈탈트 taskId
- `taskContext.taskPrompt` 내용
- 완료 후 `ges_execute action=execute_task`로 결과를 제출하라는 지시. 바꾼 파일은 전부 `artifacts`에 적고 파일을 안 바꾸는 태스크면 `noCodeChange: true`를 같이 낸다. `verification_failed`가 오면 고쳐서 다시 제출하고 끝내지 못했으면 `status: "failed"`로 낸다. `reasonRequired`가 있으면 그 `path`를 `artifacts`에 넣고 `fileReasons`에 이유를 적어 다시 낸다. 내가 바꾸지 않은 파일이면 되돌리지 말고 이유에 그렇게 적는다. `serverError: true`가 함께 오면 고치지 말고 잠시 뒤 같은 결과를 다시 내고 계속 실패하면 `status: "failed"`로 내지 말고 그 오류를 사람에게 알린다. 태스크가 막혔다는 응답(`taskAttempts.blocked: true`나 `is blocked after` 오류)을 받으면 다시 제출하지 않고 보고한다
- 커밋에 붙일 스펙 줄. 그 실행 계획의 태스크를 넘길 때만 적는다. 실행 응답(`execute_start`, `resume`, 평가 완료 응답)이나 지시서로 받은 `commitTrailer` 줄을 지시서에 그대로 옮겨 적고 그 실행의 작업을 담은 커밋과 그 작업을 리뷰받아 고친 커밋의 커밋 메시지 끝에 붙이게 한다. 자리도 같이 적는다. 마지막 문단이 이미 트레일러면 빈 줄 없이 그 문단에 잇고 아니면 빈 줄을 두고 붙인다고 적는다. 다른 작업의 커밋에는 쓰지 말라는 범위도 적는다. 응답을 잃었으면 활성 규칙(`.claude/rules/gestalt-active.md`, `.grok/rules/gestalt-active.md`, `AGENTS.md`의 gestalt 구간)의 `## Commits` 절에 있는 줄을 옮기되 그 규칙의 Goal이 넘기는 일과 다르면 쓰지 않는다. 커밋 제목은 레포 형식을 그대로 따르게 한다. 워커는 코디네이터가 받은 응답을 못 본다. 넘기는 일이 그 실행의 작업이 아니거나 응답에도 활성 규칙에도 줄이 없으면 이 항목을 빼고 스펙 번호를 지어내지 않는다
- **다른 태스크는 건드리지 말라는 경계** — 워커가 ready 집합을 보고 남의 태스크까지 하려 들면 충돌한다

PR 여러 개로 나뉜 계획의 태스크는 이 브리핑으로 넣지 않는다. handoff 지시서가 그 자리를 맡는다. 맡은 PR 묶음의 태스크를 지시서에 다 적는다. 마지막으로 받은 `taskContext`가 그 태스크 것이면 `taskContext.taskPrompt`를 적고 아니면 실행 계획에 있는 제목과 설명, `sourceACIds`의 id로 현재 스펙에서 찾은 완료 조건을 적는다. 스펙에서 지워진 id는 적지 않는다. `sourceACIds`가 없는 옛 계획만 `sourceAC` 순번으로 찾는다. Evolve로 다시 보내는 PR 묶음이면 그 AC의 `gaps`와 실패한 명령, 종료 코드, 출력도 미룬 기록(`evaluate-deferred.md`)의 "직전 평가" 칸에서 비밀 값을 가린 채로 옮겨 적는다. 엔진은 아직 안 끝난 첫 태스크의 `taskContext` 하나만 주고 지시서를 쓸 때는 PR 묶음의 앞 태스크도 안 끝나서 뒤에 오는 태스크의 `taskPrompt`는 받을 길이 없다. 이 PR이 인계 문서를 쓸 경로와 앞 PR이 남긴 인계 문서의 경로도 거기 적는다. 결과를 누가 내는지도 적는다. 같은 머신이면 실행 세션 UUID를 적는다. 자기 워크트리에서 `execute_start`를 먼저 부르고 같은 `cwd`로 `execute_task`를 내라는 말과 위 목록의 제출 지시도 적는다. 응답의 `taskContext`나 `nextAction`이 무엇을 가리켜도 맡은 PR 묶음 밖의 태스크는 하지 말고 evaluate도 부르지 말라고 적는다. 원격 머신이거나 Evolve로 다시 보내는 PR 묶음이면 `execute_start`와 `execute_task`를 부르지 말라고 적고 코디네이터가 대신 낸다고 알린다(2단계 아래 "PR 여러 개로 나뉜 계획은 PR마다 handoff로 보낸다" 소절).

동시 워커 수는 `maxConcurrent`로 제한한다. 지정이 없으면 ready 집합 크기와 4 중 작은 값을 쓴다. 워커마다 에이전트 프로세스와 게슈탈트 MCP 서버가 하나씩 뜨므로 무제한으로 띄우지 않는다.

## 4단계: 기다린다 — 폴링하지 않는다

```bash
<실행파일> orchestration check --wait --types worker_done,escalation,decision_gate --timeout-ms 900000 --json
```

- **타임아웃은 실패가 아니라 체크포인트다.** 코딩 태스크는 15~60분이 흔하다. `worker_done`이나 `escalation`을 받거나, 터미널이 사라지거나, 사용자가 멈추라고 하기 전까지 대기를 계속 건다.
- 하트비트와 터미널 활동은 살아 있다는 뜻이지 끝났다는 뜻이 아니다. 완료 메시지가 없다는 이유로 워커를 죽이거나 재시작하지 않는다.
- `check --wait`는 한 번에 하나를 돌려준다. 워커 N개가 동시에 끝날 수 있으면 N번 돌린다.
- `decision_gate`가 오면 사용자에게 판단을 받아 `orchestration reply`로 답하고 계속 기다린다.

## 5단계: `worker_done`마다 ready 집합을 다시 읽는다

**캐시된 세션 상태를 믿지 않는다.** 워커마다 게슈탈트 MCP 서버 프로세스가 따로 뜨고 각 프로세스가 인메모리 세션을 따로 들고 있다. 이벤트는 append-only라 replay하면 수렴하지만 다른 프로세스가 방금 넣은 결과는 이쪽 파생 상태(`nextTaskIds`)에 아직 반영되지 않는다.

그래서 `worker_done`을 받을 때마다 다시 읽는다.

```json
{ "action": "status", "sessionId": "<UUID>" }
```

새로 ready가 된 태스크가 있으면 2~3단계로 디스패치한다. **ready 집합을 앞으로 굴리는 것은 이 코디네이터 한 명만 한다.** 워커에게 다음 태스크를 알아서 집으라고 시키면 둘이 같은 태스크를 잡는다.

### PR 여러 개로 나뉜 계획은 PR마다 새 세션

PR 묶음을 맡은 워커가 `worker_done`을 보내면 코디네이터가 ready 집합을 다시 읽고 안 들어온 결과가 있으면 2단계 아래 소절대로 대신 제출한다. 그 결과로 PR 묶음 밖 의존이 다 끝난 PR 묶음이 생기면 다시 handoff로 보내 새 워커 세션으로 시작한다. PR 묶음의 결과가 다 들어왔으면 evaluate로 넘기지 않고 2단계 아래 소절대로 미룬 기록을 남기고 PR이 다 머지될 때까지 미룬다. 끝난 워커 세션에 다음 PR 묶음을 넣지 않는다. 끝난 워커는 인계 문서를 남긴 뒤 멈추고 다음 지시서에는 그 경로만 적는다. 한 세션이 PR을 여럿 이어 받으면 앞 PR의 diff와 리뷰 왕복이 컨텍스트에 쌓여 압축이 되풀이되고 뒤 PR일수록 품질이 흔들린다. 인계 문서 자리와 적을 것은 handoff와 같고 [`_shared/multi-pr.md`](../_shared/multi-pr.md)에 있다.

## 6단계: 막힌 것은 사람에게 올린다

lateral persona를 다 써서 게슈탈트 세션이 `awaiting_human`으로 멈췄으면 그 사실을 `orchestration gate-create`로 올려 사람 눈에 보이게 한다. evolve 응답의 `status: 'awaiting_human'`으로 알 수 있다. `status` 조회에 `openGate`가 실려 있어도 같은 뜻이다. 질문에는 `gate.question`과 `gate.options`의 `id`, `label`을 그대로 옮긴다.

```bash
<실행파일> orchestration gate-create --task <task_id> --question "<막힌 지점과 필요한 판단>" --json
<실행파일> worktree set --worktree active --comment "blocked: 사람 판단 필요" --json
```

카드 코멘트를 남기면 터미널을 열지 않고도 `worktree ps`나 모바일에서 상태가 보인다. 의미 있는 체크포인트마다 코멘트를 갱신한다.

Orca 쪽에서 사람이 답해 해소되면(`gate-resolve`) 그 답을 게슈탈트에 넘겨야 세션이 움직인다. Orca 쪽 해소만으로는 게슈탈트 세션이 `awaiting_human`에 그대로 남는다. 그동안 `ges_execute`는 `status`, `resume`, `gate_resolve`, `evolution_viz` 말고는 다 거절한다.

```json
{
  "action": "gate_resolve",
  "sessionId": "<UUID>",
  "gateResolution": { "gateId": "<gate.gateId>", "optionId": "<사람이 고른 id>", "decision": "<사람의 결정>", "rationale": "<그 이유>" }
}
```

`decision`과 `rationale`은 사람이 적은 말을 쓴다. 비어 있으면 서버가 거절한다. 코디네이터가 지어 채우면 지어낸 판단이 Memory에 남는다. 응답의 `nextAction`이 `evolve_patch`나 `evaluate`면 execute 스킬로 돌려보낸다. `terminated`가 오면(`restart`, `abort`) 세션이 종료된 것이니 디스패치를 멈춘다.

## Do-NOT

- **execute 스킬을 대체하지 않는다.** 계획 수립(Planning), 평가(Evaluate), 개선(Evolve)은 execute가 한다. 이 스킬은 Phase 2 실행을 다른 백엔드로 돌리는 것뿐이다.
- **런타임이 없을 때 흉내내지 않는다.** 0단계에서 멈추고 기본 경로를 권한다.
- **병렬 실행을 이유로 워크트리를 만들지 않는다.** 파일 충돌만이 사유다.
- **워커에게 ready 집합을 굴리게 하지 않는다.** 코디네이터만 한다.
- **PR 여러 개로 나뉜 계획의 태스크를 같은 워크트리 터미널에 뿌리지 않는다.** PR 묶음으로 handoff에 넘겨 PR마다 브랜치와 새 워커 세션을 따로 띄운다. 끝난 워커 터미널에 이어 넣지 않는다.
- **`worker_done` 없이 완료로 보고하지 않는다.** 터미널이 조용한 것은 완료가 아니다.
- **원격 Orca 서버에 터미널을 만들어 태스크를 뿌리지 않는다.** 결과가 이 머신의 실행 세션에 안 들어간다.
- **워커를 무제한으로 띄우지 않는다.** 워커마다 에이전트와 MCP 서버 프로세스가 하나씩 붙는다.

## 에러 처리

| 상황 | 대응 |
|------|------|
| CLI 없음 또는 `status --json` 실패 | 0단계에서 멈추고 기본 경로 제안 |
| `ready` 집합이 0개 | 이유(전체 완료/의존성 미충족/막힌 태스크)를 확인해 보고 |
| `ready` 집합이 1개 | 디스패치 이득 없음을 말하고 기본 경로 권유. PR 여러 개로 나뉜 계획이면 2단계로 간다 |
| 터미널 핸들이 `terminal_handle_stale` | `terminal list`로 다시 조회해 교체 핸들만 쓴다. 낡은 핸들과 새 핸들에 이중 전송하지 않는다 |
| 응답에 `blockedTasks`가 있다 (같은 태스크가 연속 실패) | 그 태스크와 `waitingOnBlockedTaskIds`는 뿌리지 않는다. 코디네이터가 `decisions`를 [결정 처리](../_shared/pending-decisions.md)대로 사람에게 묻고 나머지 태스크는 계속 뿌린다 |
| `check --wait` 타임아웃 | 실패가 아니다. `task-list`나 `terminal read`로 생존을 확인하고 대기를 다시 건다 |
| 실행 계획이 PR 여러 개로 나뉘었다 | 이 스킬로 뿌리지 않는다. 태스크를 PR 묶음으로 나눠 handoff의 PR 여러 개 경로로 보낸다. 같은 머신의 워커는 자기 워크트리에서 `execute_start`를 부른 뒤 결과를 직접 내고 원격 워커의 결과는 코디네이터가 `execute_task`로 제출한다. Evolve로 다시 보낸 PR 묶음은 머신과 상관없이 코디네이터가 `evolve_re_execute`로 낸다. evaluate는 PR이 다 머지된 뒤에 돌린다([execute 스킬의 미룬 evaluate 이어 받기](../execute/SKILL.md#미룬-evaluate-이어-받기)) |
| 태스크를 원격 머신에 맡겨 달라는 요청 | 이 스킬로 뿌리지 않는다. 그 태스크만 handoff의 원격 경로로 보내고 결과는 코디네이터가 `execute_task`로 제출한다 |
| DB 잠금 오류(`SQLITE_BUSY`) | 워커 수를 줄이고 재시도. 게슈탈트 이벤트 DB는 홈 글로벌이라 프로세스가 겹친다 |

## 완료 보고

- 어느 경로로 실행했는지 (외부 런타임 워커 / 호스트 Agent 도구)
- 디스패치한 태스크와 각 결과
- 워커별로 어떤 에이전트를 썼는지
- 실패한 태스크와 다음 행동. 막힌 태스크는 결정 id와 마지막 실패까지
- 워크트리를 나눴다면 그 워커의 코드 그래프와 memory가 비어 있었다는 사실
- PR 여러 개로 나뉜 계획을 handoff로 보냈다면 PR마다 URL과 브랜치, 인계 문서 경로와 그 PR 묶음에 넣은 태스크
- PR 여러 개로 나뉜 계획이면 evaluate를 미뤘다는 사실과 미룬 기록 경로, 실행 세션 UUID, PR마다 워커가 돌린 검증 결과
