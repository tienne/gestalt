---
name: handoff
version: "1.0.0"
description: "일을 받으면 어디에 맡길지(메인 직접, 서브에이전트, 같은 워크트리 터미널 워커, 하위 워크트리, 독립 워크트리, 원격 머신)를 기준으로 고르고 고른 경로로 model과 effort를 쌍으로 실어 실제로 넘긴다. 오르카가 있으면 워크트리 위임은 오르카를 먼저 쓴다. 같은 브랜치 안의 병렬 쪼개기는 dispatch, 티켓과 브랜치와 PR 단위로 끝나는 위임은 handoff가 맡는다. 여러 주문을 동시에 굴리며 지켜보는 일은 conductor가 맡는다."
triggers:
  - "handoff"
  - "핸드오프"
  - "핸드오버"
  - "어디에 맡길지"
  - "서브에이전트로 맡겨"
  - "워크트리로 넘겨"
  - "하위 워크트리로"
  - "독립 워크트리로"
  - "원격 머신으로"
  - "원격 서버로 넘겨"
inputs:
  task:
    type: string
    required: true
    description: "맡길 일. 목표와 끝나는 모양(브랜치, PR, 결과 텍스트)이 드러나야 한다"
  target:
    type: string
    required: false
    description: "맡길 곳을 사용자가 지정한 경우. subagent, child-worktree, independent-worktree, remote 중 하나. 비우면 이 스킬의 기준으로 고른다"
  mode:
    type: string
    required: false
    description: "supervised(기본, 결과를 이어받아 검증) 또는 full(소유권을 넘기고 원래 에이전트는 멈춤). 사용자가 넘기고 끝이라고 할 때만 full"
outputs:
  - route
  - model
  - effort
  - briefPath
  - launchReceipt
routing:
  note: "맡길 곳 고르기(메인, 서브에이전트, 하위 워크트리, 독립 워크트리, 원격 Orca 서버) → model과 effort 쌍 → 지시서 → 오르카 또는 Agent 도구로 위임. 같은 브랜치 병렬 쪼개기는 `dispatch`"
---

# Handoff Skill

> **호스트별 도구와 모델 호출** → [`../_shared/host-runtime.md`](../_shared/host-runtime.md). 실행 전에 읽고 현재 호스트에 맞게 적용한다.

일을 어디에 맡길지 고르고 고른 경로로 실제로 넘기는 앞단의 판단 스킬이다. 명령 문법은 여기에 복사하지 않는다. 오르카 명령의 기준은 `orca skills get orca-cli`와 `orca skills get orchestration`이고 버전이 오르면 복사본은 낡는다. 이 스킬에는 gestalt만의 것을 담는다. 맡길 곳 고르는 표, model과 effort 쌍 고르기, 지시서 쓰기, 충돌과 정리 규칙, 보고다.

> **도구가 없을 때** → [`../_shared/tool-availability.md`](../_shared/tool-availability.md)
> **model과 effort 고르기** → [`../_shared/agent-model.md`](../_shared/agent-model.md)
> **서브에이전트 위임 절차** → [`../_shared/agent-delegation.md`](../_shared/agent-delegation.md)

## 언제 이 스킬인가

한 줄로 줄이면 이렇다. **결과를 읽고 내가 이어서 쓸 거면 서브에이전트, 일이 하나의 브랜치나 PR로 끝나면 워크트리.**

- 같은 브랜치 안에서 실행 세션의 태스크를 터미널로 쪼개 뿌리는 일은 [`dispatch`](../dispatch/SKILL.md)가 맡는다.
- 사용자와 주고받아야 하는 일(승인 단계, 인터뷰)은 넘기지 않고 메인에서 직접 한다.

## 1단계: 맡길 곳 고르기

| 맡길 곳 | 이럴 때 |
|---|---|
| 메인에서 직접 | 사용자와 주고받아야 하는 일. 승인 단계, 인터뷰 |
| 서브에이전트 | 읽기 전용(리뷰, 조사, 분류, 윤문 초안)이고 15분 안쪽에 끝나며 메인은 결과 텍스트만 필요할 때. 같은 모양의 일을 여럿 병렬로 뿌리는 리뷰어 fan-out도 여기다 |
| 같은 워크트리 터미널 워커 | 같은 브랜치 안에서 쪼갠 병렬이고 파일군이 안 겹칠 때. `dispatch`로 보낸다 |
| 하위 워크트리 | 파일을 쓰고 끝이 브랜치나 PR로 남는 일(티켓 단위 구현). 15분을 넘기거나 사람이 중간에 들여다보고 끼어들어야 하는 일. `ship`이나 `review-loop` 같은 스킬 체인을 처음부터 끝까지 돌리는 일. 다른 레포 작업. 메인과 파일이 안 겹치는 독립 작업 |
| 독립 워크트리 | 현재 브랜치와 무관한 독립 작업. 현재 브랜치 맥락은 프롬프트에 적는다 |
| 원격 머신(페어링된 Orca 서버) | 오래 걸리거나 이 머신의 CPU와 메모리를 많이 쓰는 일. 저쪽 머신에만 있는 레포나 환경이 필요한 일. 끝이 브랜치나 PR로 남는 일이어야 한다. 메인 세션만 띄울 수 있다 |

하위 워크트리는 오르카의 `new-child`(`worktree create`로는 `--parent-worktree`), 독립 워크트리는 `new-top-level`(`worktree create`로는 `--no-parent`)에 해당한다. 원격 머신에서는 하위 워크트리를 못 만든다. 워크트리 부모와 자식은 같은 머신에 있어야 하고 오르카가 원격의 `new-child`와 `current`를 거절한다. 원격으로 보내는 일은 늘 저쪽의 독립 워크트리(`new-top-level`)가 된다. 절차는 4단계의 원격 소절에 있다.

충돌과 파일 규칙은 어느 경로에서나 같다.

- 같은 파일군을 건드리는 병렬은 어디서든 띄우지 않고 직렬로 돌린다. 병렬로 낸 작업이 같은 파일을 고치면 나중에 합칠 때 충돌한다.
- 서브에이전트에 파일 수정을 맡기는 건 메인이 그 파일을 안 만지는 동안만이다.

이 기준이 필요한 이유는 아래와 같다.

- 15분 넘게 도는 일은 서브에이전트에 맞지 않는다. 메인이 그동안 묶이고 중간 상태도 보기 어렵다.
- 워크트리는 만들기는 쉽고 정리는 잊기 쉽다. 끝난 워크트리는 확인한 뒤 `worktree rm`으로 지운다.
- 지시문을 길게 말로 넘기면 흔들린다. 길면 파일로 쓰고 경로만 넘긴다.

### PR 여러 개로 나뉘는 일

PR마다 하위 워크트리 워커를 하나씩 띄운다. 기준은 [`_shared/multi-pr.md`](../_shared/multi-pr.md)에 있고 여기에는 맡길 때 지킬 것만 적는다.

- **브랜치는 PR끼리의 실제 의존을 따라서만 쌓는다.** 스펙의 머지 순서는 쌓는 순서가 아니다. 의존이 없는 PR은 기본 브랜치를 base로 각자 워커를 띄워 동시에 돌린다. 여러 PR이 같은 PR에 의존하면 그 PR의 브랜치를 base로 띄운다. 의존하는 PR은 앞 PR 워커의 `worker_done`을 받은 뒤 띄운다. 의존한 PR이 이미 머지됐으면 기본 브랜치를 base로 바로 띄운다. PR 둘 이상에 의존하면 띄우기 전에 사용자에게 묻는다(공용 문서 2절 표).
- 스펙에 머지 순서만 있고 PR끼리의 의존이 없으면 순서대로 일렬로 띄우지 않는다. PR마다 앞 PR의 무엇을 쓰는지 먼저 확인하고 판단이 안 서면 사용자에게 묻는다.
- **워커 하나는 PR 하나로 끝난다.** PR을 올리고 인계 문서를 남긴 뒤 `worker_done`으로 멈춘다. 다음 PR은 새 워커 세션으로 띄우고 지시서와 앞 PR이 남긴 인계 문서의 경로만 넘긴다. 같은 세션이 다음 PR로 이어가면 앞 PR의 diff와 리뷰 왕복이 컨텍스트에 쌓인다. 그러면 압축이 되풀이되고 뒤 PR일수록 품질이 흔들린다.
- 인계 문서는 지시서와 같은 폴더(`~/.gestalt/handoffs/<묶음 이름>/`)에 `<PR 이름>-handoff.md`로 둔다. 적을 것과 이 자리로 정한 이유는 공용 문서의 4절에 있다.
- dispatch가 실행 세션의 PR 묶음을 넘겼으면 워커는 evaluate를 부르지 않는다. evaluate는 PR이 다 머지된 뒤에 코디네이터가 돌린다. 미룬 기록(`evaluate-deferred.md`)은 공용 문서 5절에 있고 이어 받는 절차는 [execute 스킬의 미룬 evaluate 이어 받기](../execute/SKILL.md#미룬-evaluate-이어-받기)에 있다.

## 2단계: model과 effort는 쌍으로 정한다

서브에이전트든 워크트리든 둘을 함께 정해서 넘긴다. 한쪽만 정하면 상속값이나 기본값이 조용히 들어간다.

**서브에이전트.** [`agent-model.md`](../_shared/agent-model.md#작업별-model과-effort-세트)의 "작업별 model과 effort 세트" 표에서 일의 성격에 맞는 쌍을 고른다. Agent 호출에는 `model`을 반드시 넣는다. 한 줄 꼴 예는 이렇다.

```
Agent { subagent_type: "Explore", model: "<표에서 고른 tier의 모델>", effort: "medium", prompt: "<지시서 경로를 읽고 시작>" }
```

`model` 값은 `ges_agent list`나 `ges_status`의 `tierModels`에서 읽고 스킬 본문에 별칭을 박지 않는다. 위임 절차는 [`agent-delegation.md`](../_shared/agent-delegation.md)를 따른다.

**워크트리(오르카).** `worker-start`의 `--model`과 `--effort`로 싣는다. 직접 돌려서 확인한 것은 아래와 같다.

- `--model`은 별칭(`sonnet`, `opus`)과 전체 ID(`claude-sonnet-5-5`)를 둘 다 받는다.
- effort는 `low`, `medium`, `high`, `xhigh`가 통했다. opus와 xhigh, sonnet과 low, sonnet과 medium을 돌려봤다.
- `--effort`는 `--model`과 같이 줘야 하고 `--terminal`과는 섞지 못한다.
- 지원하지 않는 조합(예: sonnet과 effort ultra)은 `invalid_argument`로 거절되고 워크트리도 만들어지지 않는다. 에러 문구가 같은 명령을 그대로 다시 하지 말라고 알려준다. 쌍을 고쳐서 다시 한다.

haiku에는 effort를 줄 수 없다. `Agent claude model haiku does not support effort low`라는 `invalid_argument`로 거절되고 워크트리도 만들어지지 않는다. haiku는 `--model haiku`만 주고 `--effort`는 뺀다.

## 3단계: 지시서(brief)를 쓴다

긴 지시는 파일로 쓰고 프롬프트에는 경로만 넘긴다. 파일명은 `<티켓>-brief.md` 꼴이 좋다. 일 여러 개를 한 번에 맡기면 지시서를 `~/.gestalt/handoffs/<묶음 이름>/`에 모은다. 지시서에는 아래를 적는다.

1. 목표
2. 완료 조건
3. 건드릴 파일과 건드리면 안 되는 범위
4. 검증 명령
5. 보고 형식. 끝이 PR이면 리뷰를 실제로 돌렸는지와 그 근거를 `worker_done` 본문과 인계 문서에 적게 한다. ship이면 근거는 로컬 PR id, 라운드 수, 마지막 판정이고 다른 경로면 아래에서 정한 것이다. 라운드 수는 로컬 리뷰를 돌린 횟수이고 `gestalt pr --json show <로컬 PR id>`의 `reviews` 개수로 센다. 못 돌렸으면 못 돌렸다는 사실과 이유를 적게 한다
6. 끝나는 자리. 끝이 PR이면 리뷰 경로를 함께 적는다. 어떤 리뷰를 거쳐 어디서 끝나는지가 드러나야 한다. "`ship`으로 로컬 리뷰를 수렴시킨 뒤 GitHub PR 하나를 draft로 올리고 인계 문서를 쓴 뒤 `worker_done`으로 멈춘다. 다음 PR로 이어가지 않는다" 같은 꼴이고 인계 문서 경로도 준다. 앞 PR에 의존하는 PR이면 앞 PR이 남긴 인계 문서의 경로를 적고 먼저 읽게 한다
7. 커밋에 붙일 스펙 줄. 실행 응답(`execute_start`, `resume`, 평가 완료 응답)이나 지시서로 받은 `commitTrailer` 줄을 지시서에 그대로 옮겨 적고 그 실행의 작업을 담은 커밋과 그 작업을 리뷰받아 고친 커밋의 커밋 메시지 끝에 붙이게 한다. 자리도 같이 적는다. 마지막 문단이 이미 트레일러면 빈 줄 없이 그 문단에 잇고 아니면 빈 줄을 두고 붙인다고 적는다. 다른 작업의 커밋에는 쓰지 말라는 범위도 적는다. 응답을 잃었으면 활성 규칙(`.claude/rules/gestalt-active.md`, `.grok/rules/gestalt-active.md`, `AGENTS.md`의 gestalt 구간)의 `## Commits` 절에 있는 줄을 옮기되 그 규칙의 Goal이 넘기는 일과 다르면 쓰지 않는다. 커밋 제목은 레포 형식을 그대로 따르게 한다. 워커는 맡긴 쪽 세션의 응답을 못 보기 때문에 맡긴 쪽이 적는다. 넘기는 일이 그 실행의 작업이 아니거나 응답에도 활성 규칙에도 줄이 없으면 이 항목을 빼고 스펙 번호를 지어내지 않는다

리뷰 경로는 사용자가 따로 말하지 않으면 [`ship`](../ship/SKILL.md)으로 적는다. 사용자가 다른 경로를 말했으면 그 경로를 적는다. "PR을 올린다"고만 적으면 워커가 리뷰 없이 PR만 올리고 끝낼 수 있다.

- **ship으로 보내면 ready로 바꿀지를 미리 적는다.** ship은 draft를 ready로 바꾸기 전에 꼭 묻는데 워커에게는 답할 사람이 없다. 사용자가 정한 게 없으면 "draft로 둔다"로 적는다. ready로 바꾸면 리뷰어에게 알림이 가니 사용자가 정한다. 사용자가 Copilot 리뷰를 빼라고 직접 말했으면 지시서에 적고 시작 프롬프트에도 "사용자가 Copilot 리뷰를 빼라고 했다" 한 줄을 지시서 경로 옆에 붙인다. ship은 Copilot 리뷰를 뺄 근거를 지시서 파일이 아니라 부를 때의 메시지에서 찾기 때문이다. 프롬프트에 경로만 넘기는 규칙의 예외는 이 한 줄뿐이다. 사용자가 말하지 않았으면 적지 않는다.
- **ship이 아닌 경로면 근거를 그 경로에 맞게 정한다.** 로컬 PR이 안 생기는 경로라면 리뷰가 달린 GitHub PR URL처럼 맡긴 쪽이 열어 볼 수 있는 것을 5번에 적는다. 사용자가 리뷰를 빼라고 했으면 "리뷰 없음(사용자 지정)"이라고 적는다.
- PR로 끝나지 않는 위임(조사, 커밋까지만 하는 일)에는 리뷰 경로와 리뷰 근거를 적지 않는다.

끝이 PR이고 화면을 바꿀 수 있는 일이면([`_shared/screen-change.md`](../_shared/screen-change.md)의 후보 기준) 3번 범위 아래에 한 줄을 더 적는다. "코드를 고치기 전에 `_shared/before-screenshot.md`대로 수정 전 화면을 찍는다." 워커가 `execute`를 안 거치고 바로 고치면 이 단계가 빠지기 때문이다. 찍을 주소를 알면 함께 적는다. 스크롤 동작이나 트랜지션, 제스처처럼 움직임이 바뀌는 일이면 "움직임 후보는 같은 문서대로 수정 전 영상도 녹화하고 못 찍으면 묻지 말고 `fallback`에 이유를 남긴다"도 함께 적는다.

워크트리에서 도는 워커는 `bypass permissions on`으로 뜬다. 권한 확인 없이 돈다는 뜻이다. 그래서 3번의 범위를 반드시 적는다. 읽기 전용으로 끝나는 일은 서브에이전트로 먼저 보내는 쪽이 안전하다.

## 4단계: 오르카가 있을 때

감지는 [dispatch의 0단계](../dispatch/SKILL.md)를 따른다. 리눅스에서는 `orca`가 GNOME 스크린리더 이름과 겹쳐서 존재 여부만으로 판단하면 안 된다. 절차를 여기에 복사하지 않는다.

기본은 **감독형**이다. 결과를 이어받아 검증하는 경로이고 `orchestration`의 `worker-start`를 쓴다. 사용자가 넘기고 끝이라고 할 때만 full handoff로 간다.

### 감독형

1. 묶인 Run이 있는지 `orca orchestration run-current`로 먼저 본다. 있으면 재사용하고 없을 때만 `orca orchestration run-create --objective <text>`로 만든다.
2. `worker-start`로 워커를 띄운다. 하위 워크트리는 `--worktree new-child`, 독립 워크트리는 `--worktree new-top-level`을 쓴다. `new-top-level`은 부모 없는 독립 워크트리를 만든다. 직접 돌려 확인했다. 지시는 `--spec`에 지시서 경로를 읽고 시작하라는 문장을 넣는다. 사용자가 Copilot 리뷰를 빼라고 직접 말했으면 "사용자가 Copilot 리뷰를 빼라고 했다" 한 줄도 여기 붙인다. 형태는 아래와 같고 나머지 플래그는 `orca skills get orchestration`을 본다.

```bash
orca orchestration worker-start --spec "<지시서 경로를 읽고 시작>" --worktree new-child --agent claude --model <별칭|전체ID> --effort <low|medium|high|xhigh> --json
```

   PR 여러 개를 맡길 때는 `--base-branch`로 워크트리를 딸 브랜치를 고른다. 의존이 없는 PR은 기본 브랜치를 준다. 의존한 PR이 이미 머지됐을 때도 기본 브랜치를 준다. 아직 머지되지 않은 PR 하나에 의존하면 그 PR의 브랜치를 준다. 둘 이상에 의존하면 사용자가 정한 브랜치를 준다. 이 플래그는 `worker-start --help`에서 확인했고 base를 바꿔 띄워보지는 않았다. 띄운 뒤 `orca worktree show --worktree <선택자> --json`의 `result.worktree.baseRef`가 준 브랜치를 가리키는지 본다. 다르면 사용자에게 알린다.

3. 접수증의 `result.launch.requested`와 `result.launch.effective`를 비교한다. 같으면 model과 effort가 먹힌 것이다. 다르면 완료 보고에 그대로 적는다.
4. 워커가 끝나면 `worker_done` 메시지가 Run 메일함에 온다. `orca orchestration check --run <id>`로 읽는다.
5. 끝이 PR인 일이면 사용자에게 끝났다고 알리기 전에 리뷰 근거를 확인한다. ship으로 보냈으면 같은 레포에서 `gestalt pr --json show <로컬 PR id>`를 돌려 그 출력을 워커의 보고와 맞춰 본다. 근거가 없거나 기록에 판정이 없으면 리뷰가 빠졌다고 사용자에게 알린다.
   - 그 워커의 로컬 PR인지는 커밋으로 본다. `headSha`가 워커 브랜치 이력에 있고(`git merge-base --is-ancestor <headSha> <워커 브랜치>`가 0) 워커가 올린 PR의 base 브랜치 이력에는 없어야 한다. 쌓은 PR이면 앞 PR의 로컬 PR도 워커 브랜치 이력에 들어 있으니 base까지 본다. `headRef`는 ship이 head를 옮기면 sha로 바뀌니 이름으로 맞추지 않는다. 워커 브랜치 이력에 없으면 리베이스나 amend로 떨어졌을 수 있으니 확인하지 못했다고 알린다.
   - `reviews` 개수와 마지막 항목의 `verdict`가 보고한 라운드 수, 마지막 판정과 같은지 본다. 다르면 다른 점을 그대로 알린다. `rounds`의 번호는 `request_changes`일 때만 올라가니 쓰지 않는다. ship이 닫은 로컬 PR도 기록은 남아 있다.
   - id만으로는 근거가 안 된다. 리뷰를 안 돌려도 로컬 PR은 만들 수 있다. `reviews`가 비어 있으면 리뷰가 빠진 것이다.
   - 마지막 판정이 `approve`가 아니면 리뷰가 수렴하지 않은 채 끝난 것이다. `comments`에서 `resolved`가 false인 의견도 함께 알린다.
   - 원격 머신에서 돈 워커의 로컬 PR은 이 머신에서 안 보인다. 워커가 보고한 값을 전하고 직접 확인하지 못했다고 알린다.
   - ship이 아닌 경로면 지시서에 정한 근거(예: GitHub PR에 달린 리뷰)를 열어 본다. 지시서에 "리뷰 없음(사용자 지정)"이라고 적었으면 확인을 건너뛰고 그 사실만 적는다.
   - 리뷰를 다시 돌릴지는 사용자가 정한다.

dispatch는 `worker-start` 대신 `terminal create`와 `orchestration task-create`와 `dispatch --inject`를 쓴다. 두 스킬의 명령이 다른 이유는 용도가 달라서다. dispatch는 `ges_execute` 세션의 태스크를 터미널로 뿌리고 handoff는 하나의 일을 워크트리 워커에 통째로 맡긴다.

### full handoff

소유권을 넘기고 원래 에이전트는 멈춘다. 새 워크트리 id와 에이전트 핸들을 보고하고 전송 영수증이 `accepted: true`면 끝이다. 받는 쪽이 끝나기를 기다리지 않는다. 끝이 PR인 일이면 결과를 기다리지 않아 리뷰를 확인하지 못했다고 알린다. 지시서에 적은 리뷰 경로도 함께 알린다.

`worktree create --agent`는 오르카가 설정한 런처를 쓰고 model과 effort 플래그가 없다. 쌍을 실으려면 우회한다.

1. `worktree create --name <이름> --parent-worktree active --json`으로 워크트리를 만든다. 독립 작업이면 `--no-parent`를 쓰고 `--base-branch`는 생략한다.
2. `terminal create --worktree id:<repoId>::<경로> --command 'claude --model <별칭> --effort <low|medium|high|xhigh>' --json`으로 터미널을 띄운다.
3. `terminal wait --terminal <핸들> --for tui-idle --timeout-ms 60000`으로 TUI가 뜨기를 기다린다. 결과의 `wait.satisfied`가 `true`일 때만 다음으로 간다.
4. `terminal send --terminal <핸들> --text "<지시서 경로를 읽고 시작>" --enter --wait-submit 10`으로 지시를 보낸다.

이 4단계는 sonnet과 low로 끝까지 돌려 확인했다. 2단계 직후 터미널 머리글에 `Sonnet 5.5 with low effort`가 떴고 4단계 접수증에는 `turn_started`까지 찍혔다. 값이 먹혔는지는 모델의 답이 아니라 이 머리글로 본다. 모델은 자기 effort를 모른다고 답한다. 이 경로의 워커는 `worker-start`와 달리 `auto mode on`으로 뜬다. 오르카 문서가 경고하는 빈 셸 탭은 이번에는 생기지 않았다.

### 원격 머신(페어링된 Orca 서버)

`orca host list`가 맡길 수 있는 머신을 한 번에 보여 준다. 이 머신은 `--host local`, SSH 대상은 `--host ssh:<id>`, 페어링된 Orca 서버는 `--environment <이름>`이다. SSH 대상과 페어링된 서버를 서로 바꿔 넣는 게 가장 흔한 실수다. SSH 대상 중 `github.com`처럼 git 리모트용으로 등록된 이름은 위임 대상이 아니다. 이 소절은 페어링된 Orca 서버만 다룬다.

원격 위임은 메인 세션이 직접 띄운다. 디스패치된 워커가 `worker-start`를 부르면 기본 설정에서 `nested_worker_depth_exceeded`(depth 2, max 1)로 거절된다. 직접 돌려 확인했다. 워커가 원격에 맡겨야 한다고 판단하면 코디네이터에게 `ask`로 올린다. 코디네이터는 자기가 묶인 Run에만 워커를 띄울 수 있고 다른 Run id를 주면 `consumer_fenced`로 거절된다. 이것도 확인했다.

감독형 순서는 이렇다.

1. 대상을 확인한다. `orca status --environment <이름> --json`에서 `runtime.reachable`이 `true`이고 `connectionState`가 `connected`인지 본다. 원격과 이 머신의 오르카는 따로 업데이트된다. model과 effort는 원격이 그 기능을 알릴 때만 전달되고 원격 기능이나 권한이 확인 안 되면 로컬 실행으로 내려가지 않는다(`orca skills get orchestration --reference placement-and-remote`). 시험한 서버는 이 머신보다 버전이 낮았고(1.4.237 대 1.4.240) capabilities에 `orchestration.worker-launch-preferences.v1`이 있었다.
2. 원격 레포 선택자를 읽는다. `orca repo list --environment <이름> --json`에서 레포 id를 찾아 `--repo id:<원격 레포 id>`로 넘긴다. 저쪽의 id와 경로는 이 머신과 다르다. 이 머신의 레포 id를 넣지 않는다.
3. 원격 클론이 필요한 커밋을 갖고 있는지 먼저 본다. 저쪽 클론은 이 머신과 따로라서 push하지 않은 커밋은 안 보인다. 시험에서는 저쪽을 pull하지 않았는데도 새 워크트리가 origin main의 최신 커밋에서 만들어졌다. 한 번만 본 거라 늘 그런지는 모른다. 그래서 지시서 첫 단계에 `git log --oneline -1`을 보고하게 하고 기대한 커밋과 맞춰 본다.
4. `worker-start --on`으로 띄운다. Run과 Task는 이 머신에 남고 `--on`은 워커가 도는 서버만 고른다. 시험에 쓴 꼴은 아래와 같다.

```bash
orca orchestration worker-start --run <내 Run id> --on "<서버 이름>" --worktree new-top-level --repo id:<원격 레포 id> --name <이름> --agent claude --model <별칭|전체ID> --spec "<지시서 경로를 읽고 시작>" --json
```

5. 접수증의 `launch.requested`와 `effective`를 비교한다. haiku로 돌렸을 때 둘이 같았고(`claude`, `haiku`, effort `null`) 원격에서도 model이 먹혔다. effort는 원격에서 돌려보지 않았다. 원격 워커는 `structured`를 골라도 `remote_execution_host` 사유로 터미널 에이전트 워커로 뜬다. 원격 워크트리 경로는 접수증 `effects`의 `created_top_level` 항목에 있으니 정리할 때 쓰도록 적어 둔다.
6. 띄운 뒤에는 Dispatch ID로만 따라간다. `worker-show --dispatch <id>`로 상태를, `worker-read --dispatch <id>`로 원격 트랜스크립트를 읽었다. `worker-list --run <id> --include-remote`에서는 원격 워커가 `host.kind: remote`, liveness `live`(source `execution_host`)로 보였다. `--include-remote`를 빼면 원격 워커가 전부 `unverifiable`로 읽힌다. `--on`을 다시 붙이거나 원격 터미널 핸들로 바꿔 부르지 않는다. 워커의 `worker_done`은 이 머신의 Run 메일함으로 온다.
7. 끝나면 정리한다. `worker-release --dispatch <id>`가 원격 터미널을 닫는다. 기록은 남아서 릴리스 뒤에도 `worker-read`가 된다. 워크트리는 `worker-release`가 안 지우니 `orca worktree rm --environment "<서버 이름>" --worktree id:<원격 레포 id>::<원격 경로> --force`로 지우고 `orca worktree list --environment "<서버 이름>"`에서 사라졌는지 본다. 저쪽 클론에 워크트리 브랜치가 남는지는 확인하지 않았다.

full handoff로 원격에 넘길 때는 위 우회 경로(`worktree create` → `terminal create` → `terminal wait` → `terminal send`)의 모든 명령에 같은 `--environment <서버 이름>`을 붙인다. 터미널 핸들은 그 핸들을 낸 서버 것이라 뒤따르는 `terminal wait`와 `terminal send`에도 빠지면 안 된다. `--parent-worktree active`나 `--worktree active` 대신 `--no-parent --repo id:<원격 레포 id>`와 그 서버가 돌려준 정확한 워크트리 선택자를 쓴다. 이 경로는 원격에서 돌려보지 않았고 오르카 가이드(`orca skills get orca-cli`)를 따른 것이다.

### 재전송하지 않는다

`terminal send`의 `accepted: true`는 입력이 받아졌다는 뜻이지 시작했다는 증명이 아니다. 조용하다고 다시 보내면 지시가 중복된다. `--wait-submit`으로 확인하고 다시 보내지 않는다.

## 5단계: 오르카가 없을 때

오르카가 붙지 않으면 Agent 도구의 `isolation: "worktree"`로 내려간다. 이때도 model과 effort는 쌍으로 넣는다. 한 줄 꼴 예는 이렇다.

```
Agent { subagent_type: "general-purpose", model: "<표에서 고른 tier의 모델>", effort: "high", isolation: "worktree", prompt: "<지시서 경로를 읽고 시작>" }
```

끝이 PR인 일이면 서브에이전트가 돌려준 결과의 리뷰 근거를 감독형 5번과 같은 방법으로 확인한다. `worker_done`과 메일함이 없으니 지시서에는 리뷰 근거를 마지막 메시지에 적으라고 쓴다.

**오르카로 넘기지 못했으면 오르카로 넘겼다고 보고하지 않는다.** 감지에 실패했다는 사실과 어느 경로로 돌았는지를 완료 보고에 적는다.

## 6단계: 도는 동안과 끝난 뒤

- 워크트리 상태판은 `worktree set --worktree <선택자> --comment "<짧은 현황>"`으로 갱신한다. 짧고 최신으로 유지한다.
- 끝난 child는 결과를 확인한 뒤 `worktree rm --worktree id:<id> --force`로 정리한다. 안 지우면 쌓인다.
- 감독형을 돌렸다면 임시 Run이 오르카에 남는다. 지우지 않고 id를 보고에 적어 사용자가 판단하게 한다.
- 원격 워크트리는 `worker-release`로 안 지워진다. `--environment`를 붙인 `worktree rm`으로 따로 지운다.

## 완료 보고

- 어느 경로로 돌았는지: 메인, 서브에이전트, 하위 워크트리, 독립 워크트리, 원격 머신, 오르카 여부
- 쓴 model과 effort
- 오르카를 썼다면 접수증의 `launch.requested`와 `effective` 비교 결과
- 지시서 경로
- 끝이 PR인 일이면 지시서에 적은 리뷰 경로와 리뷰 확인 결과: 3단계 5번에서 정한 근거 값과 그 값을 확인한 결과를 함께 적는다. 리뷰가 빠졌거나 확인하지 못했으면 이유와 함께 맨 앞에 적는다
- 정리한 워크트리와 남은 Run
- 값이 먹혔다는 근거: 감독형은 접수증, full handoff 우회는 터미널 머리글
- 원격으로 보냈다면 서버 이름, 원격 레포 선택자, 원격 워크트리 경로와 정리 여부, 워커가 보고한 기준 커밋
- PR 여러 개를 맡겼다면 PR마다 base 브랜치와 근거가 된 의존, 인계 문서 경로. 의존이 없었거나 이미 머지됐거나 사용자가 정했다면 그것도 그대로 적는다
- 실행 세션의 PR 묶음을 맡겼다면 미룬 evaluate 기록 경로(`evaluate-deferred.md`)

## Do-NOT

- 오르카 플래그 전체 목록을 이 스킬이나 지시서에 베끼지 않는다. `orca skills get`을 가리킨다.
- 같은 파일군을 건드리는 일을 병렬로 띄우지 않는다.
- `terminal send`를 조용하다는 이유로 다시 보내지 않는다.
- 오르카로 안 넘겼는데 넘겼다고 보고하지 않는다.
- Agent 호출에서 `model`을 빼지 않는다.
- 범위를 안 적은 지시서로 워크트리 워커를 띄우지 않는다.
- 끝이 PR인 지시서에서 리뷰 경로를 빼지 않는다.
- 리뷰 근거를 확인하지 않고 리뷰까지 끝났다고 보고하지 않는다.
- 사용자와 주고받아야 하는 일을 넘기지 않는다.
- 머지 순서대로 브랜치를 쌓지 않는다. 쌓는 근거는 PR끼리의 실제 의존뿐이다.
- 워커 세션 하나에 PR 여러 개를 이어 맡기지 않는다.
- 원격에 맡긴 워커를 `--on`이나 원격 터미널 핸들로 다시 부르지 않는다. Dispatch ID로만 부른다.

## 에러 처리

| 상황 | 처리 |
|---|---|
| `invalid_argument`로 거절 | 워크트리는 안 만들어졌다. model과 effort 쌍을 고쳐서 다시 한다. 같은 명령을 그대로 반복하지 않는다 |
| `launch.requested`와 `effective`가 다름 | 값이 안 먹힌 것이다. 완료 보고에 적고 사용자에게 알린다 |
| `terminal wait`의 `wait.satisfied`가 `false` | 더 큰 `--timeout-ms`로 한 번 다시 기다린다. 그래도 아니면 시작 안 한 것으로 보고하고 보내지 않는다 |
| 리뷰를 거치기로 한 PR인데 리뷰 근거가 없거나 로컬 PR에 판정이 없음 | 리뷰가 빠졌다고 사용자에게 알리고 다시 돌릴지 묻는다. 끝난 일로 보고하지 않는다 |
| 오르카 감지 실패 | 사용자에게 알리고 Agent 도구의 `isolation: "worktree"`로 내려간다 |
| 빈 셸 탭이 먼저 생김 | 지시를 보내기 전에 올바른 터미널 핸들인지 확인한다 |
| `nested_worker_depth_exceeded` | 디스패치된 워커가 하위 워커를 띄우려 한 것이다. 아무것도 안 만들어졌다. 메인 세션이 띄우거나 코디네이터에게 `ask`로 올린다 |
| `consumer_fenced` | 자기가 묶인 Run이 아닌 Run id를 넣었다. 에러 문구에 나온 자기 Run id로 바꿔 다시 한다 |
| 원격 서버가 `reachable: false`거나 연결이 끊김 | 원격으로 못 보냈다고 보고한다. 같은 일을 이 머신에서 대신 돌리지 않는다. 사용자가 고르게 한다 |
| 원격 워커가 `unverifiable` | `worker-list`에 `--include-remote`를 줬는지 먼저 본다. 줬는데도 그렇다면 연결이 끊긴 것이지 끝난 게 아니다. 끝났다고 보고하지 않고 `worker_done`을 기다린다 |
| 원격 워크트리가 기대한 커밋보다 오래됨 | 필요한 커밋을 push했는지 확인한다. 저쪽 클론에서 pull이나 브랜치 변경을 하기 전에 사용자에게 묻는다 |
