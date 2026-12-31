### 세션 인계

컨덕터 세션은 컴팩트를 한 번까지만 허용한다. 두 번째 컴팩트가 오기 전에 새 세션을 띄워 대화에만 있던 맥락을 넘기고 기존 세션은 감시(wait나 반복)를 멈춘다. 진행 상태는 이미 저장소에 들어 있으니 다시 쓰지 않는다.

1. **세션 등록.** Claude Code에서 `gestalt conductor tick`을 부르면 Bash 환경의 `CLAUDE_CODE_SESSION_ID`로 이 세션을 상태 저장소의 `sessions/<세션 id>/`에 등록한다. 이 디렉토리가 있는 세션만 컨덕터 세션으로 본다.
2. **컴팩트 세기.** 플러그인 훅 `scripts/conductor-compact-hook.sh`가 `SessionStart`의 `compact` 시작(자동과 수동 둘 다)에 걸린다. 등록된 세션이면 `sessions/<세션 id>/compactions`의 횟수를 하나 올리고 훅 입력의 `transcript_path`를 같이 적는다. 그리고 컴팩트 뒤 맥락에 "컨덕터 세션이고 N번째 컴팩트"라는 한 줄을 붙인다. 등록 안 된 세션은 아무것도 안 쓰고 끝난다. 훅은 bash와 cat, mv로만 돌고 Node를 띄우지 않는다.
3. **판정.** tick은 매번 이 세션의 `handoff`를 JSON 출력에 싣는다. 훅 입력에는 컨텍스트 사용량이 없어서 트랜스크립트 끝의 마지막 메인 응답 usage(input, cache 생성, cache 읽기의 합)를 창 크기로 나눠 사용량을 낸다. 창 크기는 `contextWindowTokens` 설정이 먼저다. 비어 있으면 Claude settings의 `autoCompactWindow`를 쓰고 그것도 없으면 모델 창을 쓴다. 모델 창은 모델 id에 `[1m]`이 있거나 사용량이 200k를 넘을 때 1M, 아니면 200k로 본다. `autoCompactWindow`는 Claude Code와 같은 순서로 관리 설정, 프로젝트의 `.claude/settings.local.json`, `.claude/settings.json`, 사용자 settings.json(`CLAUDE_CONFIG_DIR`가 있으면 그 아래, 없으면 `~/.claude`) 가운데 먼저 적힌 값을 읽고 모델 창보다 크면 모델 창을 쓴다. 1M 모델을 `autoCompactWindow: 250000`으로 쓰는데 창을 1M으로 세면 220k를 써도 22%라 인계 전에 컴팩트가 먼저 온다.
   - 컴팩트 전이면 `due: false`
   - 한 번 컴팩트했고 사용량이 `handoffContextPercent`(기본 70%) 이상이면 `due: true`
   - 두 번째 컴팩트가 이미 왔으면 사용량과 상관없이 `due: true`
   - 사용량을 못 읽으면 `due: false`와 이유. 세션은 그 이유를 사용자에게 한 번 전하고 두 번째 컴팩트가 오면 넘긴다. 텍스트 출력에는 `인계 판정 못 함: <이유>` 줄로 찍힌다
4. **인계.** `due: true`를 본 세션은 그 tick에서 hostActions를 처리하고 확인 자리를 점검하는 일까지 마친 뒤 넘긴다. tick 도중이나 사람에게 확인 자리를 묻고 답을 처리하는 도중에는 넘기지 않는다. 넘길 것은 대화에만 있는 값이다.
   - `/loop` 프롬프트 원문. wait로 감시했으면 반복 문장이 없으니 `--loop-prompt`를 뺀다
   - 사용자가 대화로 정한 규칙(특정 티켓 제외, tick 플래그 같은 것)
   - 사람에게 물어 두고 답을 기다리는 질문
   - 워커 reply id처럼 대화에만 있는 값

   세션이 이걸 마크다운 파일로 쓰고 아래 명령을 부른다. `--loop-prompt`는 `컨덕터 tick: `으로 시작하는 한 줄(앞에 `5m ` 같은 간격 하나는 붙어도 된다, 500자 이하)만 받는다. 이미 떠 있는 세션이 옛 꼴로 반복을 걸었을 수 있어 `/gestalt:conductor`로 시작하는 한 줄도 받는다. 새 세션이 인계 파일의 값을 그대로 반복에 걸기 때문에 명령은 간격 접두만 남기고 본문을 지금 반복 문장으로 바꿔 싣는다. 옛 꼴로 걸린 세션도 인계 뒤에는 새 문장으로 돈다. 꼴이 다르면 인계 파일을 쓰기 전에 거절하니 `--loop-prompt`를 빼고 다시 넘기고 사용자에게 알린다.

   ```bash
   gestalt conductor handoff --notes-file "$tmp/handoff-notes.md" \
     --loop-prompt "컨덕터 tick: 맥락에 있는 gestalt:conductor 스킬의 깨어날 때마다 절차대로 gestalt conductor tick --json 돌리고 hostActions 처리, 반복은 다시 걸지 않음" --json
   ```

   명령은 상태 저장소의 `handoffs/`에 인계 파일을 쓴다. 파일은 이어받은 세션이 할 일, 반복 프롬프트 원문, 메모 순서이고 메모는 펜스로 감싸 앞의 고정 절과 섞이지 않게 한다. 그다음 띄우기 전에 거절 기록(`handoff.json`)을 남기고 오르카가 있으면 `orca agent launch --agent claude --worktree path:<지금 작업 디렉토리> --model <모델> --effort <handoffEffort> --prompt "/gestalt:conductor … 인계 파일: <경로>"`로 같은 워크스페이스에 새 세션을 띄운다. 오르카가 없거나 띄우기가 실패하면 파일만 남기고 `launched: false`와 사람에게 전할 문장을 돌려준다. 세션은 그 문장을 사람에게 전한다. 그 문장에도 `/effort <handoffEffort>`로 추론 수준을 맞추라는 말이 들어 있다.

   새 지휘자 세션은 추론 수준 `handoffEffort`(기본 `high`)로 띄운다. 오르카는 `--effort`를 `--model` 없이 받지 않아서 모델을 같이 싣는다. 모델은 `handoffModel` 설정이 먼저고 비어 있으면 이전 세션 트랜스크립트에서 메인 대화가 마지막으로 응답할 때 쓴 모델을 그대로 잇는다. 트랜스크립트의 모델 id에는 1M 창 표시가 없으므로 모델 창을 1M으로 봤으면 `[1m]`을 붙인다. 사용량을 잰 창과는 따로 본다. `autoCompactWindow`로 250k에서 재더라도 1M 모델이면 새 지휘자도 1M 모델로 뜬다. 설정값에는 이걸 안 붙이므로 1M 창이 필요하면 `opus[1m]`처럼 설정에 직접 적는다. 트랜스크립트 모델이 설정과 같은 허용 꼴이 아니면 모델을 모르는 경우로 다룬다. 컴팩트 전에 손으로 넘겨 트랜스크립트를 못 읽는 등 모델을 모르면 두 플래그를 다 빼고 띄운 뒤 결과 문장에 새 세션에서 `/effort <handoffEffort>`로 맞추라고 적는다. 두 플래그는 새 세션 에이전트가 claude일 때만 싣는다. 두 칸 모두 사용자 전역 `~/.gestalt/conductor.json`에서만 바꾼다([설정](../configuration.md)). 띄운 뒤 결과를 `handoff.json`에 못 덮어쓰면 stderr에 `인계 기록 갱신 실패` 한 줄을 내고 결과에 `recordError`를 싣는다. 이때 기록에는 "띄우는 중"이 남지만 tick 거절은 그대로 걸린다.

   오르카로 띄웠으면(`launched: true`) 명령이 두 탭 이름도 바꾼다. 넘긴 세션 탭은 `지휘자 세션 (인계 완료, MM/DD)`, 새로 띄운 탭은 `🤴 지휘자 세션 🤴`이 돼서 어느 탭이 지금 도는 컨덕터인지 바로 보인다. 새 탭은 `agent launch` 응답의 채팅 세션 id(`chat rename --session`)나 터미널 핸들(`terminal rename`)로 가리킨다. 응답에서 새 탭을 못 읽었으면 넘긴 탭만 바꾸고 `renameErrors`에 한 줄 남긴다. 새 탭은 첫 tick에서 이름이 붙는다. 이름 바꾸기가 실패해도 인계는 성공으로 두고 결과의 `renameErrors`와 stderr로 알린다. `--json`이어도 stderr에 남긴다. 오르카로 띄우지 않았으면 탭 이름을 건드리지 않는다.

5. **기존 세션 멈추기.** 넘긴 세션은 떠 있는 wait를 끄고 `ScheduleWakeup`을 `stop: true`로 부르고 컨덕터 크론도 지운다. 그래도 wait나 반복이 남아 tick이 다시 돌면 `sessions/<세션 id>/handoff.json`이 있어서 거절한다. 새 세션이 닫혀 반복이 끊긴 걸 사람에게 확인한 뒤에만 이 파일을 지우고 그 세션에서 이어 돌린다.
6. **이전 탭 닫기.** 오르카로 띄웠으면(`launched: true`) 명령이 넘긴 세션의 탭을 `handoff.json`의 `previousTab`에 적는다. 터미널 탭이면 `ORCA_TERMINAL_HANDLE`의 핸들을, 채팅 탭(`ORCA_STRUCTURED_SESSION=1`)이면 종류만 적는다. 그 뒤 tick마다 지금 도는 컨덕터 세션이 저장소의 `sessions/*/handoff.json`을 훑고 인계 시각부터 `handoffCloseAfterSec`(기본 600초)가 지난 기록을 처리한다.
   - 인계 시각부터 기한 안에 등록된 다른 세션이 있으면 `orca terminal close --terminal=<핸들> --tab --json`으로 이전 탭을 닫는다. 등록은 첫 tick에서 일어나므로 새 세션이 살아서 tick을 돌렸다는 근거가 된다
   - 기한 안에 등록된 세션이 없으면 닫지 않고 남긴다. 새 세션이 첫 tick을 못 돌렸다면 이전 탭이 사람이 이어 돌릴 자리라서다
   - 채팅 탭은 닫지 않는다. 오르카 CLI(1.4.256에서 확인)에 채팅 탭을 닫는 명령이 없고 `terminal close`는 채팅 세션을 받지 않는다
   - 오르카가 없거나 닫기가 실패해도 인계와 tick은 그대로 두고 경고만 남긴다

   결과는 `handoff.json`의 `close`(`closed`, `skipped`, `failed`)에 적고 tick JSON의 `handoffClose`에 한 번 싣는다. 아래의 close-claim을 못 만든 `failed`만 예외로 고쳐질 때까지 tick마다 다시 실린다. 텍스트 출력에는 닫았으면 알림 한 줄, 아니면 `경고:` 줄로 찍힌다. `close`가 적힌 기록은 다시 보지 않는다. 오르카가 없거나 채팅 탭이라 `skipped`로 남은 기록, 닫다 실패한 `failed` 기록도 그대로 두고 다시 시도하지 않는다. 탭은 사람이 닫는다. 닫을 탭이 지금 tick을 돌리는 탭과 같거나 기록된 탭 정보가 터미널 핸들 꼴이 아니면 닫지 않고 `skipped`로 남긴다. tick 둘이 같은 기록을 함께 닫지 않게 세션 디렉토리에 `close-claim`을 먼저 만든다. 이 파일에는 잡은 세션과 시각을 적어 둔다. 같은 세션이 다시 인계하면 `handoff` 명령이 새 기록을 쓰기 전에 지운다. 파일을 못 만들면 `failed`를 알리고 기록은 안 남겨 다음 tick이 다시 시도한다. 파일을 잡은 tick이 닫기 도중 끊기면 `close` 없이 파일만 남아 그 기록은 더 안 본다. 이때는 `close-claim`의 시각을 보고 탭을 직접 닫는다. `launched: false`였거나 `previousTab`이 없는 기록, `handoffCloseAfterSec`가 0이면 아무것도 안 한다. 닫히는 시점은 기한이 지난 뒤 첫 tick이라 반복 간격만큼 늦을 수 있다.

   타이머를 이전 세션에 두지 않은 건 그 세션이 이미 반복을 멈췄고 탭이 닫히면 프로세스도 같이 사라져서다. 오르카에는 시간을 두고 탭을 닫는 기능이 없어서 새 세션의 tick이 기한을 확인한다. 이렇게 하면 닫는 쪽이 늘 살아 있는 컨덕터라 컨덕터가 둘 다 사라지는 일이 없다. 이전 세션의 tick은 이미 거절되니 둘 다 도는 일도 없다.

새 세션은 인계 파일을 읽고 규칙을 이어 지킨다. 기다리던 질문은 사람에게 다시 묻고 tick을 한 번 돌린 뒤 감시를 다시 건다. 인계 파일에 반복 문장이 있으면 그 문장으로 반복을 건다. 없으면 [반복 돌리기](./loops.md#반복-돌리기)대로 감시를 고른다. 백그라운드 명령이 끝날 때 알림이 오는 호스트면 wait를 띄운다. 새 세션은 세션 id가 달라서 컴팩트 횟수를 0부터 센다.

감시는 새 세션 안의 백그라운드 wait나 크론, `ScheduleWakeup`이라 그 세션 프로세스와 함께 사라진다. 탭을 닫으면 감시도 끊기고 이전 세션의 tick은 거절된 채로 남는다. 그래서 새 세션은 첫 보고에 이 탭을 닫지 말아 달라고 알리고 질문은 대화창 도구 말고 일반 텍스트로 묻는다. 대화창이 열려 있는 동안에는 차례가 끝나지 않아 반복이 돌지 못한다. 끊긴 걸 알아채는 장치는 tick 경고다. 앞 tick과 이번 tick 사이가 `staleAfterSec`(기본 1800초)보다 길면 tick이 공백 길이를 `warnings`에 남기고 `gestalt conductor status`도 마지막 tick이 그보다 오래됐으면 지난 시간을 경고로 붙인다. 경고는 반복이 끊겼을 수 있다는 신호다. 한 번만 돌린 세션이나 반복을 안 거는 호스트, 간격이 기준보다 긴 반복에서도 뜬다. wait로 감시하던 세션이면 wait를 다시 띄운다. 반복이었으면 다시 걸지를 대화 기억 말고 반복 표식과 크론 목록으로 정한다. 이전 세션에서 이어 돌리려면 먼저 새 탭이 닫혔는지 사람에게 묻고 답을 받는다. status의 마지막 tick이 기준보다 오래됐는지는 참고로만 본다. 간격이 긴 반복에서도 오래돼 보여서다. 새 세션이 살아 있는데 지우면 컨덕터 둘이 같은 저장소를 돌린다. 닫힌 게 맞으면 `handoff.json`을 지우고 감시(wait나 반복)를 다시 건다.

이 흐름은 Claude Code 전용이다. 세션 id와 컴팩트 훅이 없는 호스트에서는 `handoff`가 출력에 안 실린다. `--state-dir`로 다른 저장소를 쓰면 훅이 그 자리를 몰라 횟수를 못 센다. 훅은 `GESTALT_CONDUCTOR_STATE_DIR`, `~/.gestalt/conductor.json`의 `stateDir`(절대 경로만), 기본값 순서로 저장소를 찾는다.

### 컨덕터 세션의 파일 편집 차단

컨덕터는 코드를 직접 고치지 않고 워커에 맡긴다. 이걸 스킬 지시로만 두면 급할 때 컨덕터가 파일을 바로 고쳐 버리는 일이 생긴다. 그래서 Claude Code에서는 플러그인 훅 `plugin/write-guard/write-guard.sh`가 `PreToolUse`에서 `Edit`, `Write`, `MultiEdit`, `NotebookEdit`를 보고 등록된 컨덕터 세션이면 거절한다. 운영권을 가진 Orca 봇 채팅도 같은 훅이 거절한다([봇 채팅의 파일 편집 차단](#봇-채팅의-파일-편집-차단)). 거절 문구에는 주문으로 넣는 방법과 푸는 명령을 적는다. 실수를 막는 장치이고 보안 경계는 아니다.

**쓸 수 있는 자리.** 아래 폴더 안의 파일은 컨덕터 세션에서도 쓸 수 있다.

- gestalt 홈(`~/.gestalt`, `GESTALT_HOME`을 바꿨으면 그 아래 `.gestalt`)과 상태 저장소
- 임시 폴더(`/tmp`, `$TMPDIR`, `$CLAUDE_CODE_TMPDIR`)와 스크래치 폴더(훅 입력의 `scratchpad_dir`, `$ORCA_CHAT_SCRATCH_DIR`, `$CLAUDE_JOB_DIR/tmp`)
- Claude 자동 메모리 폴더(`~/.claude/projects/<프로젝트>/memory`, `CLAUDE_CONFIG_DIR`를 바꿨으면 그 아래, 사용자 `settings.json`의 `autoMemoryDirectory`)
- plan 모드의 계획 폴더(`~/.claude/plans`, `CLAUDE_CONFIG_DIR`를 바꿨으면 그 아래 `plans`도). `settings.json`, `CLAUDE.md`, `skills/` 같은 설정 디렉토리의 다른 파일은 거절한다. `plansDirectory` 설정으로 프로젝트 안에 둔 계획 폴더도 거절한다

경로는 심링크를 푼 실제 위치로 따진다. 허용 폴더 자체가 심링크면 가리키는 폴더에 쓸 수 있다. 다만 메모리 폴더나 계획 폴더가 레포 안을 가리키면 거절한다. gestalt 홈, 상태 저장소, 임시 폴더, 스크래치 폴더는 레포 안을 가리켜도 그대로 쓸 수 있다. 허용 폴더 안에 있는 심링크를 거쳐 밖의 파일을 고치는 것도 거절한다. `..`이 든 경로와 심링크인 파일도 마찬가지다. 위 폴더 안이라도 `.git`이 있는 레포 체크아웃(`worktrees/<주문 id>`, 임시 폴더에 받은 클론)은 거절한다.

**안 막는 세션.** 등록 안 된 세션, 인계를 마친 세션(`handoff.json`), 다른 세션이 넘겨받은 세션(`superseded.json`)은 막지 않는다. 컨덕터 세션이 Agent 도구로 띄운 서브에이전트도 막지 않는다. 서브에이전트 워커가 이 길로 코드를 고친다. 서브에이전트의 훅 입력은 `session_id`가 부모와 같고 `agent_id`가 더 있어서 그걸로 가른다.

**풀기.** 사용자가 컨덕터 세션에서 직접 고치라고 했을 때만 그 세션에서 부른다.

```bash
gestalt conductor allow-edits
```

세션 디렉토리에 `edits-allowed`를 써서 지금 세션만 푼다. 등록은 지우지 않으므로 컴팩트 횟수도 그대로다. 그 세션이 `tick`이나 `wait`를 새로 부르면 이 파일을 지워 다시 막는다. 이미 떠 있는 wait가 안에서 돌리는 tick은 차단을 되살리지 않는다. 그러면 풀자마자 다시 막히기 때문이다.

아예 끄려면 `GESTALT_CONDUCTOR_WRITE_GUARD=0`을 주거나 `~/.gestalt/conductor.json`에 `"writeGuard": false`를 적는다. 환경변수가 우선한다.

**상태나 입력을 못 읽을 때.** 상태 저장소를 못 읽거나 훅 입력이 깨졌으면 통과시킨다. 등록된 세션인 건 확인했는데 경로만 못 읽었으면(따옴표나 역슬래시가 든 경로 등) 거절한다. 컨덕터가 쓰는 자리에는 그런 경로가 없고 잘못 거절해도 문구에 푸는 방법이 있어서다.

**못 막는 것.**

- Bash로 고치는 것. `sed -i`, 리다이렉트, `git commit`은 훅이 보지 않는다
- 첫 tick 전의 편집. 세션은 첫 `tick`이나 `wait`에서 등록되므로 스킬을 부르고 tick을 돌리기 전에는 막지 않는다
- `--state-dir`로 다른 저장소를 쓰는 세션. 훅이 그 자리를 모른다
- Claude Code와 Codex 밖의 호스트. Codex에서는 봇 채팅만 막는다. 플러그인을 따로 설치하고 승인해야 한다

#### 봇 채팅의 파일 편집 차단

봇 채팅은 세션으로 등록하지 않으므로 훅이 상태 저장소의 `bot-owner.json`을 읽는다. 지금 채팅(`ORCA_AGENT_SESSION_ID`)이 `active`에 적힌 채팅이면 거절한다. `bot bind`나 인계가 끝난 때부터 막고 첫 tick을 기다리지 않는다. 운영권을 넘긴 옛 채팅과 등록 안 된 채팅은 안 막는다.

Claude Code로 도는 봇은 gestalt 플러그인만 있으면 막힌다. Codex로 도는 봇은 `apply_patch`를 막는 `gestalt-write-guard` 플러그인을 따로 설치하고 `/hooks`에서 승인해야 한다. **승인하기 전에는 막지 않는다.** 설치와 승인, 업데이트하는 법은 [Codex 훅 지원 범위](../codex-hooks.md#컨덕터-봇의-파일-편집-차단)에 있다.

- 쓸 수 있는 자리는 위와 같고 봇 채팅은 자기 봇 폴더에도 쓸 수 있다. 봇 폴더는 `~/.orca/bots/<폴더>` 가운데 `bot.json`의 최상위 `id`가 운영 봇의 id와 같은 폴더다. 폴더 이름은 id와 다를 수 있어 보지 않는다. 맞는 폴더가 없거나 둘 이상이면 이 자리를 열지 않는다. 다른 봇의 폴더, 봇 폴더 안에 받아 둔 레포, 봇 폴더 밖을 가리키는 심링크는 막는다
- 패치 하나가 여러 파일을 고치면 모두 허용 자리일 때만 통과시킨다. 이름을 바꾸면 도착 경로도 본다. 상대 경로는 훅 입력의 `cwd`에서 푼다. 다른 기기의 파일을 고치는 패치는 거절한다
- 봇이 띄운 서브에이전트와 워커는 안 막는다. 워커는 자기 채팅 id를 받아서 봇 채팅과 구분된다
- 봇이 셸에서 직접 돌린 `codex exec`와 `claude -p`는 봇의 채팅 id를 물려받는다. 그래서 훅 환경에 부모 셸이 넣은 변수(`CODEX_THREAD_ID`, `CLAUDECODE`, `CLAUDE_CODE_EXECPATH`)가 남아 있는지로 가려 통과시킨다. Codex 0.180.0과 Claude Code 2.1.358에서 확인했다. `CLAUDE_CODE_EXECPATH`는 공식 문서에 없는 변수라 Claude Code 버전이 바뀌면 다르게 동작할 수 있다
- `gestalt conductor allow-edits`는 봇 채팅에서도 동작한다. 상태 저장소의 `bot-edits-allowed`에 채팅 id를 적어 그 채팅만 푼다. 그 채팅이 `tick`이나 `wait`를 새로 부르면 지워서 다시 막는다. 운영권이 다른 채팅으로 넘어가면 옛 표시는 적용되지 않는다. 운영권 파일을 못 읽으면 봇 채팅이 막혀 있는지 확인하지 못했다고 파일 경로와 함께 알린다
- 끄는 설정(`GESTALT_CONDUCTOR_WRITE_GUARD`, `writeGuard`)도 같다. Orca 밖의 셸에만 둔 환경변수는 봇의 훅에 안 닿는다
- 운영권 파일이 없거나 깨졌으면 통과시킨다. 패치에서 경로를 못 읽었으면 거절한다

### 사람이 답할 자리

사람에게 오는 자리는 머지 승인, 슬랙 게시, 인터뷰 답, 리뷰 수동 전환, 파일 겹침 확인이다. 파일 겹침 확인은 같은 레포 워커 둘이 같은 파일을 많이 고칠 때 뒤에 뜬 주문에 열린다([tick 한 번](./state-store.md#tick-한-번)). 승인하면 그 워커가 이어서 진행하고 거절하면 멈추고 `--status done`으로 끝낸다. 대화 중이면 세션이 그 자리의 이유와 참조를 보여 주고 묻는다. 답하면 세션이 확인 자리를 종료하고 결정이 그 워커에 전해진다. AC 검사 명령이나 배포 뒤 확인 명령의 승인과 `humanEye` AC의 사람 확인은 확인 자리가 아니라 [게이트가 아닌 결정](#게이트가-아닌-결정)으로 온다.

터미널에서 보거나 직접 종료하려면 아래 명령을 쓴다.

```bash
gestalt conductor gate list
gestalt conductor gate resolve <gateId> --approve
gestalt conductor gate resolve <gateId> --approve --answer "보존 기간은 30일"
gestalt conductor gate resolve <gateId> --reject
gestalt conductor gate resolve <gateId> --take-over --answer "머지는 내가 할게"
```

`gate resolve` 응답에 `hostActions`가 실리면 컨덕터 세션이 그걸 실행해야 결정이 워커에 닿는다. 그래서 대화에서 답하는 쪽이 기본이다.

이미 끝난 승인 주문의 태그 배포를 대조하려면 운영자 터미널에서 배포 범위를 함께 승인한다.

```bash
gestalt conductor gate resolve <gateId> --approve --completed-deploy '{"runId":21,"attempt":2,"deploymentId":32,"environment":"customer-stage"}'
```

tick은 게이트 요청의 레포, 커밋, 태그를 승인 범위와 대조한다. 먼저 실행 커밋의 워크플로에서 태그 푸시만 허용하는지 확인한다. 승인한 실행 시도와 환경의 최신 배포 상태가 성공이고 그 상태가 같은 시도의 성공한 작업을 가리키면 게이트의 `completion`에 증빙을 남긴다. Orca 정리 실패 게이트는 기존 승인, dispatch 식별자, 종료와 터미널 해제 상태가 맞고 후속 작업이 끝났을 때 `completion`을 남긴다. Slack 게시를 호스트에 넘긴 기록만 있다면 실제 게시 근거가 확인될 때까지 워커 정리를 보류한다. 승인이나 증빙이 부족하면 tick 보고에 보류 이유가 나온다. 증빙 대조 단계는 읽기 요청만 보낸다.

컨덕터 호스트는 `slack-post` 작업이 지정한 채널 ID, 본문, 스레드와 `metadata`를 Slack `chat.postMessage`에 넘긴다. 같은 작업에서 받은 Slack 성공 응답 JSON을 게이트에 기록한다. 응답의 채널, 메시지 ts, 스레드와 작업 메타데이터가 승인과 맞아야 한다.

```bash
gestalt conductor slack posted <gateId> --result-file <slack-response.json>
```

세션이 끊겼다면 `gestalt conductor slack delivery <gateId>`로 승인한 작업을 다시 읽을 수 있다. 같은 작업의 성공 응답을 보관했다면 그대로 기록한다. 퍼머링크만 받았거나 응답에 작업 메타데이터가 빠졌다면 대기 상태가 이어진다.

직접 게시 어댑터의 응답에도 같은 검사를 적용한다. 이전 기록에 메시지 ts나 링크만 있다면 워커 정리를 보류하고 tick에 사유를 남긴다. 같은 작업의 Slack 성공 응답이 있으면 `slack posted`로 확인할 수 있다.

승인 뒤 초안 본문이 바뀌면 같은 주문, 채널과 스레드에서 새 초안이 하나일 때 교체 관계를 별도 이벤트에 남긴다. 후보가 여러 개였거나 이전 기록에 교체 표식만 있으면 재시작 뒤에도 사유와 함께 게시 대기가 이어진다.

복수 후보 보류는 그때 대조한 승인 작업에 묶인다. 이전 보류가 어느 승인에 속했는지 확인할 수 없으면 현재 승인과 일치하는 단일 교체 증빙을 다시 확인할 수 있다.

답은 셋 중 하나다. `--answer`는 어느 답에나 붙일 수 있고 워커에는 고정 문구보다 먼저 따르라는 말과 함께 전해진다.

| 답            | 워커가 받는 지시                                                                                                           | 주문                                               |
| ------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `--approve`   | 머지 확인 자리면 머지하고 보고한다. 답이 있으면 답이 먼저다                                                                | `running`으로 돌아간다                             |
| `--reject`    | 머지하지 않는다. 답이 있으면 답대로 처리하고 없으면 PR을 그대로 둔다. 어느 쪽이든 기다리지 말고 `--status done`으로 끝낸다 | `running`으로 돌아갔다가 워커 보고로 `done`이 된다 |
| `--take-over` | 사람이 넘겨받았으니 아무것도 하지 말고 종료한다                                                                            | `human-owned`가 되고 tick이 PR 머지를 지켜본다     |

머지를 직접 하겠다면 `--reject`가 아니라 `--take-over`를 쓴다. 거절은 워커가 할 일을 정리하고 끝내는 답이라 주문이 `done`으로 닫히고 사람이 나중에 머지해도 컨덕터가 모른다. 넘겨받기는 주문을 열어 둔 채 머지를 기다리므로 머지 뒤 지라 전환과 배포 처리가 그대로 이어진다.

확인 자리가 없는 주문도 넘겨받거나 취소할 수 있다.

```bash
gestalt conductor order take-over <orderId>
gestalt conductor order cancel <orderId> --reason "요구사항 바뀜"
gestalt conductor order mark-merged <orderId>
```

- `order take-over`는 `gate resolve --take-over`와 같다. 열린 확인 자리를 같이 종료하고 워커에 종료를 전한 뒤 거둔다. 오르카 터미널은 정리하지만 워크트리와 브랜치는 남겨 사람이 그 자리에서 이어 손볼 수 있다.
- `order cancel`은 주문을 `cancelled`로 바꾼다. 살아 있는 워커에 멈추라고 전하고 거두며 정리는 [워커 정리](./workers.md#워커-정리) 규칙을 따른다. 열린 확인 자리도 같이 종료한다. 머지된 주문은 머지 뒤 처리가 남아 있어 취소하지 않는다.
- `order mark-merged`는 `human-owned`, `parked` 주문과 컨덕터가 쥔 `running`, `waiting-gate`, `escalated` 주문을 받는다. gh로 PR을 한 번 확인해 MERGED일 때만 `merged`로 넘기고 머지 뒤 처리를 태운다. 컨덕터가 쥔 주문이면 넘기기 전에 열린 확인 자리를 종료하고 워커에 종료를 전한다. 워커는 다음 tick의 [워커 정리](./workers.md#워커-정리)가 거둔다. 아니면 이유를 출력하고 거절한다. 배포 실패로 올라온 `escalated` 주문은 이미 머지돼 있어 받지 않는다.

### 게이트가 아닌 결정

execute는 사람이 답할 것을 세 파일에 올린다. 다만 배포 뒤 확인 명령의 승인은 tick이 명령 승인 대기 목록에 올린다. tick은 매번 세 목록을 읽어 항목마다 결정 하나를 출력의 `decisions`에 싣는다.

| `kind`             | 묻는 것                                                                                                           | 목록                                                                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `command-approval` | 승인 없이 못 돌리는 AC 검사 명령이나 배포 뒤 확인 명령을 믿을지                                                   | `~/.gestalt/command-trust/pending.json`의 [승인 대기 목록](../04-evaluate.md#승인-대기-목록)      |
| `human-eye-check`  | `humanEye: true`인 AC를 사람이 봤고 맞는지. 텍스트 출력에는 `[사람 확인]`이 붙는다                                | `~/.gestalt/human-eye/pending.json`의 [사람 확인](../04-evaluate.md#사람-확인-humaneye) 대기 목록 |
| `blocked-task`     | 연속 실패로 [막힌 태스크](../03-execute.md#연속-실패-차단)를 어떻게 할지. 텍스트 출력에는 `[막힌 태스크]`가 붙는다 | `~/.gestalt/blocked-tasks/pending.json`                                                          |

컨덕터 없이 돌린 execute가 올린 결정도 실리고 주문이 하나도 없어도 실린다. 감시 간격 안이라 건너뛴 tick에도 실린다. 기다리는 결정이 없으면 칸 자체가 없다. 꼴은 [MCP 응답의 결정 칸](../mcp-reference.md#결정-칸-decisions)과 같다.

셋 다 게이트가 아니라서 `gate list`에 안 나오고 컨덕터 저장소에도 복사하지 않는다. `id`는 대기 항목의 id라서 tick을 여러 번 돌려도 같고 먼저 답한 항목은 다음 tick에서 빠진다. 목록을 못 읽으면 tick은 하던 일을 마치고 `warnings`에 이유를 남긴다. 일부만 못 읽었으면 나머지는 그대로 싣는다. 건너뛴 tick도 같다. 그래서 이 경고가 있으면 `decisions` 칸이 없거나 짧아도 기다리는 결정이 더 있을 수 있다.

명령 승인은 주문에 속하지 않아 `owner`가 늘 `null`이다. 사람 확인과 막힌 태스크는 `owner`에 주문 id가 실린다. 작업 폴더가 같은 주문을 먼저 찾고 없으면 레포와 브랜치가 같은 주문을 찾는다. 한 폴더를 여러 주문이 썼으면 워커가 가장 나중에 뜬 주문이다. 맞는 주문이 없으면 `null`이다.

tick을 안 돌려도 `status`와 `browse` 주문 목록, 오르카 플러그인 화면에서 같은 결정을 볼 수 있다. 자리마다 무엇이 나오는지는 [기다리는 결정 보기](./progress.md#기다리는-결정-보기)에 있다. 세 자리 모두 보여 주기만 하고 답은 아래 명령으로 한다.

```bash
gestalt conductor decision resolve <id> --approve
gestalt conductor decision resolve <id> --reject --json
gestalt conductor decision resolve <id> --choose retry   # 막힌 태스크에만 쓴다
gestalt conductor decision resolve <id> --discard   # 사람 확인과 막힌 태스크에만 쓴다
```

사람 확인(`eye-`로 시작하는 id)은 이렇게 처리한다.

- 답과 답한 때의 커밋을 대기 목록에 적는다. 평가한 세션이 `sessionId`와 빈 `humanVerdicts`로 `evaluate`를 불러야 세션에 반영된다. 묶인 주문에 살아 있는 워커가 있으면 답을 반영하라는 메시지를 워커에 보낸다.
- 승인은 함께 물은 AC를 모두 봤고 맞다는 답이다. 거절하면 함께 물은 AC가 모두 미충족이 된다. 일부만 거절하려면 사람이 평가한 세션에서 `humanVerdicts`로 답한다.
- `--discard`는 버린 평가 세션의 확인을 대기 목록에서 지운다. 그 세션을 다시 평가할 일이 없는데 남은 확인이 머지를 막을 때 쓴다. 거절한 확인도 지워지고 봤다는 기록은 남지 않는다. 그 세션을 다시 평가하면 새로 묻는다.
- `--json`은 `{ id, outcome, sessionId, acIds, delivered, hostActions, errors }`를 낸다. `outcome`은 `approved`나 `rejected`다. `delivered`가 `false`이고 `hostActions`가 있으면 그 동작을 실행해야 워커가 메시지를 받는다. `errors`가 있어도 답은 기록됐다. `--discard`는 `outcome`이 `discarded`이고 `acIds`까지만 낸다.
- 대기 목록이 깨졌으면 오류로 끝나고 파일은 그대로 둔다. 다음에 어떤 평가가 새 확인을 올릴 때 깨진 파일을 옆에 옮겨 두고 읽히는 항목만 새 파일에 이어 쓴다. 옮겨 둔 파일이 있는 동안에는 빠진 확인이 있을 수 있어서 컨덕터가 머지를 스스로 넘기지 않고 사람에게 묻는다. 옮겨 둔 파일을 살펴보고 치우면 풀린다.

명령 승인은 이렇게 처리한다.

- 결과는 `gestalt commands approve`, `reject`와 같다. 승인하면 다음 평가부터(배포 뒤 확인 명령이면 다음 확인 차례부터) 그 명령을 돌리고 거절하면 그 명령은 다시 안 올라온다.
- 승인은 기본으로 그 레포의 똑같은 명령에 통한다. 이어 붙인 명령을 승인하면 조각 하나씩도 따로 믿는다. 파일이나 필터를 받는 명령은 뒤에 레포 안 파일이 붙어도 믿는다. 다만 위험 패턴이 들었거나 조각으로 못 나누는 명령은 글자까지 같을 때만 믿고 `--json`의 `exact`가 `true`다.
- 거절은 그 레포에서 이름이 겹치는 다른 명령까지 막는다. 막힌 명령은 따로 승인받기 전에는 안 돈다. `$CMD`처럼 무엇을 돌리는지 알 수 없는 명령을 거절하면 다른 명령도 모두 승인을 받아야 하고 그동안 승인한 기록도 지워진다.
- 항목마다 어디까지 믿고 막는지는 `question`과 텍스트 출력의 둘째 줄에 나온다. 문장은 `gestalt commands`와 같다. 자세한 규칙은 [설정 문서](../configuration.md#승인과-거절)에 있다.

막힌 태스크(`block-`로 시작하는 id)는 이렇게 처리한다.

- `--choose`에 `retry`(다시 시도), `manual`(직접 고쳤음), `skip`(건너뛰기), `abort`(실행 종료) 중 하나를 준다. `--approve`와 `--reject`는 받지 않는다. 선택지마다 무엇이 바뀌는지는 [Execute 문서](../03-execute.md#연속-실패-차단)에 있다.
- 답은 대기 목록에 적히고 그 세션이 다음에 `ges_execute`를 부를 때 반영된다. 답하는 명령을 부른 폴더도 `answeredFrom`으로 함께 남는다. 묶인 주문에 살아 있는 워커가 있으면 `resume`을 부르라는 메시지를 보낸다.
- `--json`은 `{ id, outcome: "answered", choice, sessionId, taskId, delivered, hostActions, errors }`를 낸다. `--discard`는 `{ id, outcome: "discarded", sessionId, taskId }`다.
- `--discard`는 다시 부를 일이 없는 세션의 항목을 지운다. 태스크는 막힌 그대로라 세션을 다시 부르면 새로 올라온다.

아래는 셋 다 같다.

- 대기 목록에 없거나 이미 답한 id면 아무것도 안 바꾼다. 종료 코드는 0이고 `--json`이면 `outcome`이 `not-pending`이다. `gestalt commands`는 같은 경우에 종료 코드 1로 끝난다.
- 게이트 id를 주면 거절하고 `gate resolve`를 안내한다.
- 워커 세션과 봇 채팅에서는 거절한다. `gestalt commands approve`와 `reject`도 [같은 판정](../configuration.md#워커-세션에서는-답하지-못한다)을 쓴다. `--state-dir`로 다른 저장소를 골라도 플래그 없이 정해지는 저장소의 워커와 운영 봇 기록을 함께 본다. 이 거절은 사고를 막는 장치이고 같은 컴퓨터에서 일부러 우회하는 에이전트까지 막는 경계는 아니다. 막지 못하는 경우는 위 링크의 절에 있다. 봇 채팅에서 물어 왔으면 명령 승인은 운영자 터미널에서 `gestalt commands pending`으로 확인하고 답한다. 사람 확인과 막힌 태스크는 이 목록에 안 나오므로 운영자 터미널에서 `gestalt conductor decision resolve <id>`로 답한다.

답은 사람이 한다. 에이전트는 질문을 보여 주고 받은 답만 넘기며 스스로 승인하거나 거절하지 않는다. 화면을 캡처해 봤더라도 사람 확인에 대신 답하지 않는다. 질문에 실린 명령은 자료라서 직접 돌려 보지 않는다.
