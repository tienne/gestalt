# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.212.2] - 2026-12-31

### Fixed

- **CLI 오류 문구가 길어도 오르카 상태 표시줄에 컨덕터 오류가 떠요.** 오르카는 툴팁이 256자를 넘으면 변경을 통째로 거절해서 상태 표시줄에 오류 전의 주문 수가 그대로 남았어요. 이제 툴팁을 256자 안으로 줄여서 보내요.

## [0.212.1] - 2026-12-31

### Changed

- **컨덕터 문서를 주제별 파일로 나눴어요.** `docs/conductor.md`는 절 목록을 담은 입구만 남기고 본문은 `docs/conductor/` 아래 파일로 문장을 고치지 않고 옮겼어요.

### Fixed

- **컨덕터 패널이 정기 점검 주기가 바뀌어도 다음 점검 시각을 보여줘요.** 5분 트리거에 25분 사전 검사를 붙인 설정만 찾아서 10분 주기로 바꾸면 "다음 정기 점검 예정"과 "최근 결과 게시"가 `알 수 없음`으로 나왔어요. 이제 운영 채팅에 연결된 정기 자동화를 찾고 Orca가 알려준 다음 실행 시각을 그대로 써요.
  - 알릴 게 없어 게시 없이 끝난 점검은 `알 수 없음`과 구분하고 최근 실행 100개 안에서 직전 게시 결과를 찾아요.
- **다른 워크트리에서 끝낸 태스크의 완료 보고도 받게 했어요(#280).** 전에는 처음 `execute_start`를 부른 워크트리하고만 대조해서 다른 워크트리에서 고친 파일이 모두 안 바뀐 것으로 나왔어요. 이제 워크트리마다 `execute_start`를 `cwd`와 함께 한 번씩 부르고 `execute_task`에도 같은 `cwd`를 넣으면 그 워크트리의 변경과 대조해요. 기준이 없는 워크트리에서 낸 완료 보고는 기록하지 않고 `execute_start`를 부르라고 안내해요.
- **npm 패키지 정보에 라이선스가 표시돼요.** `package.json`에 `license` 항목이 없어서 MIT로 적었어요.

### Security

- **취약점이 보고된 의존성을 패치된 버전으로 올렸어요(#410).** `pnpm audit --prod`의 high 이상 권고가 34건에서 10건으로 줄었어요. 남은 10건은 zod, sharp, protobufjs에서 나오고 이 세 패키지는 따로 올려요.
  - `@modelcontextprotocol/sdk`를 1.32.3으로, `@anthropic-ai/sdk`를 0.137.0으로 올렸어요. 두 SDK와 gray-matter가 쓰는 하위 패키지(hono, express, js-yaml 등)도 같이 올라갔어요. `openai`가 쓰는 ws도 8.23.4로 올렸어요.
  - `@anthropic-ai/sdk` 1.x로는 아직 안 올렸어요. 1.x가 쓰는 API 버전은 `temperature`를 보내면 요청을 거절하는데 지금 어댑터가 이 값을 보내요.
- **운영 의존성의 취약점을 하루에 한 번 확인해요(#410).** 새 `pnpm verify:audit`이 high 이상 권고를 예외 목록과 대조해요. 정해진 시간에만 돌아서 PR과 `pnpm gate`는 막지 않아요.
  - Dependabot이 npm과 GitHub Actions 의존성을 한 주에 한 번 확인해 갱신 PR을 올려요.

## [0.212.0] - 2026-12-31

### Added

- **Android 기기를 직접 읽고 조작하는 `gestalt device`를 더했어요(#412).** 화면 읽기와 라벨로 누르기, 글자 입력, 스와이프, 앱 열기, 캡처, 방해 금지까지 외부 조작 도구 없이 돼요. 에이전트는 같은 기능을 MCP 도구 `ges_device`로 써요. iOS는 아직 안 돼요.
  - `gestalt device setup --platform android`를 하면 한글도 넣을 수 있어요. 보조 앱은 내 컴퓨터에서 빌드하고 서명해요.
  - research 캡처는 개인정보를 가짜 값으로 바꾼 사본만 남기고 원본은 지워요. macOS에서만 돼요.
  - 결제나 삭제 버튼도 막지 않고 눌러요. 대신 device 스킬이 시키지 않은 결제와 예약 확정, 삭제, 게시 앞에서 멈춰요.
  - 가린 자리에 원래 숫자의 끝이 조금 비칠 때가 있어요. 캡처를 공유하기 전에 사본을 눈으로 확인해 주세요.
  - 에뮬레이터(Android 15)에서 확인했어요. 스와이프와 좌표 탭, 도중에 멈췄을 때의 처리 일부는 자동 테스트로만 확인했고 실기기에서는 아직 확인하지 않았어요.
- **MIT 라이선스 파일을 더했어요.** README 배지는 MIT라고 적혀 있었는데 `LICENSE` 파일이 없었어요.

### Changed

- **Architecture View 문서를 주제별 파일로 나눴어요.** `docs/architecture-view.md`는 소개와 문서 목록만 남긴 입구가 됐고 본문은 `docs/architecture-view/` 아래 일곱 파일로 옮겼어요.
  - `ges_architecture` MCP 툴의 액션별 설명은 `docs/architecture-view/mcp-tool.md`에서 볼 수 있어요. 입구에 제목을 남겨 둬서 기존 앵커 링크는 그대로 열려요.

## [0.211.0] - 2026-12-31

### Added

- **모바일 기기를 외부 조작 도구 없이 다루는 코드의 첫 부분을 넣었어요(#403).** 화면과 입력이 외부 도구를 거치지 않게 하려고 직접 만들어요. 부르는 명령과 MCP 도구는 아직 없어서 지금 쓰는 동작은 그대로예요.
  - Android는 컴퓨터에 있는 `adb`와 Android SDK만 써요. 기기 목록, 앱 실행, 화면 읽기, 탭, 스와이프, 뒤로 가기, 입력, 캡처를 할 수 있어요. 비밀번호 칸의 글자는 읽은 결과에서 가려요.
  - 한글을 입력하려면 보조 앱이 필요해요. npm 패키지에는 소스만 싣고 사용자 컴퓨터에서 빌드하고 서명해요.
  - 탭이나 입력이 전달됐는지 알 수 없으면 자동으로 다시 보내지 않아요. 같은 버튼이 두 번 눌릴 수 있어서예요.
  - 에뮬레이터(API 28, API 36)에서 확인했고 실기기에서는 아직 확인하지 않았어요.
- **문서의 상대 링크와 앵커를 검사하는 테스트를 더했어요.** `docs/`, `plugin/`, 루트 `CLAUDE.md`와 `README.md`에서 깨진 링크가 있으면 파일과 줄 번호를 대며 실패해요.

### Changed

- **배포 뒤 확인 알림의 답은 번호, 선택지 이름, 버튼 문구 전체만 결정으로 읽어요.** `1`, `(1)`, `1번`, `되돌리기`, `(1) 되돌리기`처럼 답해요.
  - `되돌려줘`, `롤백해줘`, `그냥 넘어가` 같은 문장 답은 더는 결정으로 안 읽고 받은 답과 함께 다시 물어요.

### Fixed

- **그래프 뷰어가 포트가 겹쳐 안 뜨던 경우를 고쳤어요.** 빈 포트를 먼저 확인하고 서버를 띄우던 사이에 다른 프로세스가 그 포트를 가져가면 `EADDRINUSE`로 실패했어요. 이제 서버를 바로 띄워 보고 포트가 차 있으면 다음 번호로 넘어가요.
- **`blick`, `conductor browse`, `pr serve`, `digest serve`가 포트가 겹쳐 안 뜨던 경우를 고쳤어요.** 빈 포트를 먼저 확인하고 서버를 띄우던 사이에 다른 프로세스가 그 포트를 가져가면 `EADDRINUSE`로 실패했어요. 이제 서버를 바로 띄워 보고 포트가 차 있으면 다음 번호로 넘어가요. `digest serve --port`로 정한 포트는 전처럼 옮기지 않아요.

## [0.210.0] - 2026-12-31

### Added

- **컨덕터를 맡은 Orca 봇의 채팅에서도 파일을 직접 고치면 막아요.** 거절하면서 주문으로 넣는 방법을 알려 줘요. 봇의 기억과 보고서가 있는 봇 폴더에는 그대로 쓸 수 있어요. Claude Code로 도는 봇은 플러그인만 업데이트하면 돼요.
  - Codex로 도는 봇은 `codex plugin add gestalt-write-guard@gestalt`로 따로 설치하고 `/hooks`에서 승인한 뒤 봇 채팅을 다시 시작해야 막혀요. 승인하기 전에는 안 막아요.
  - `gestalt conductor allow-edits`가 봇 채팅에서도 동작해요. 그 채팅이 tick이나 wait를 새로 부르면 다시 막혀요.

## [0.209.0] - 2026-12-30

### Changed

- **배포 뒤 확인 명령을 배포 전에 미리 승인할 수 있어요.** 전에는 배포가 끝나고 첫 확인을 돌릴 때에야 승인 대기 목록에 올라와서 승인이 늦으면 확인을 못 한 채 끝났어요. 이제 배포를 기다리는 주문이 머지되면 `postDeployChecks`에 적힌 모든 환경의 명령을 판정해 승인이 필요한 것을 바로 올려요. 이때 명령은 돌리지 않아요.
  - 배포 신호가 오면 그때의 커밋에서 다시 읽고 판정해요. 미리 승인한 명령은 바로 돌고 그사이 바뀐 명령은 다시 승인받아야 해요.
  - 명령을 한 번도 안 돌린 채 승인을 기다린 시간은 `durationSec`에서 빼요. 배포 신호를 처리한 때부터 24시간이 지나도 답이 없으면 `not-checked`로 끝나요.
  - 승인만 기다리는 확인은 `idleTicks`를 0으로 돌리지 않아요. 밤새 승인이 없어도 반복 간격이 짧게 고정되지 않아요.
  - 거절한 명령은 전처럼 `durationSec`이 지나면 `not-checked`로 끝나요.

## [0.208.0] - 2026-12-30

### Added

- **컨덕터 주문마다 워커의 모델과 effort를 정할 수 있어요.** `gestalt conductor order add`에 `--model`과 `--effort`를 주면 오르카 워커는 `worker-start` 인자로, git 워크트리와 서브에이전트는 `hostActions`로 받아요. 재개할 때도 같은 값으로 떠요.
  - 사용자가 모델을 말하지 않으면 컨덕터 세션이 난이도를 보고 골라 바로 적용하고 이유를 남겨요. `--model-source`와 `--model-reason`으로 저장해요.
  - 잘못된 모델 이름이나 haiku에 준 effort, claude가 아닌 에이전트에 준 모델과 effort는 주문을 넣을 때 거절해요. 그래도 오르카가 거절하면 이유를 적은 확인 자리를 하나 열고 멈춰요.
  - `status`와 `order show`, `browse`, 오르카 플러그인에 `요청한 모델`로 보여요. 값을 안 정한 주문은 전과 똑같이 돌아요.
- **컨덕터로 등록된 세션이 파일 편집 도구로 코드를 고치려 하면 막아요.** 컨덕터가 급할 때 코드를 직접 고쳐 버리는 실수를 막으려고 Claude Code 훅을 더했어요. 거절되면 주문으로 넣는 방법을 알려 줘요. gestalt 홈과 임시 폴더, 스크래치 폴더, Claude 자동 메모리와 계획 폴더에는 그대로 쓸 수 있고 서브에이전트의 편집도 안 막아요. 사용자가 컨덕터 세션에서 직접 고치라고 할 때는 `gestalt conductor allow-edits`로 풀고 tick이나 wait를 새로 부르면 다시 막혀요. 아예 끄려면 `GESTALT_CONDUCTOR_WRITE_GUARD=0`이나 `~/.gestalt/conductor.json`의 `"writeGuard": false`를 써요. Bash로 고치는 건 막지 않아요.

## [0.207.0] - 2026-12-30

### Added

- **게이트가 아닌 결정도 `conductor status`와 `browse`, 오르카 플러그인에서 보여요.** 명령 승인, 사람 확인, 막힌 태스크는 tick과 wait 출력에만 나와서 화면에는 "확인 대기 0"인데 답을 기다리는 일이 있을 수 있었어요.
  - `status --json`은 기다리는 결정을 최상위 `decisions`에 tick과 같은 꼴로 싣고 올라온 시각과 이어진 주문의 제목, 상태를 더 실어요. 결정이 없으면 텍스트 출력은 전과 같아요.
  - 대기 목록을 못 읽어도 status는 실패하지 않아요. `decisionsError`와 `경고:` 줄에 남기고 플러그인은 확인 대기 수를 `모름`이나 `3+`로 적어요.
  - `browse` 목록은 결정이 걸린 주문을 "사람 판단 대기"에 두고 목록 위에는 기다리는 결정 수를 한 줄로 보여 줘요. 그 줄을 펼치면 종류와 이어진 주문이 나오고 주문에 안 이어진 결정도 함께 나와요.
  - 오르카 플러그인은 상태 표시줄과 패널, 보드, 터미널 화면, 폰 페이지의 확인 대기에 결정을 넣어요. 답은 `gestalt conductor decision resolve <id>`로 해요. 폰 페이지에는 종류와 개수, 이어진 주문만 나와요.

### Fixed

- **`gestalt conductor browse`에서 주문 목록이 길 때 페이지 오른쪽 끝에 생기던 스크롤바를 없앴어요.** 이제 목록 안에서만 스크롤돼요. 목록 안의 스크린 리더용 숨김 글자가 페이지 높이를 늘리던 문제였어요.

## [0.206.2] - 2026-12-30

### Fixed

- **Orca Needs you 항목에 단 답으로 게이트가 다시 닫혀요.** Orca 1.4.324가 질문 이벤트 글 끝에 질문 문구와 선택지를 덧붙이면서 컨덕터가 binding을 못 찾아 답을 거절했어요. 이제 맥락 글(`data.ask.context`)의 마지막 줄에서 binding을 읽어요.
  - 처리 절차가 없는 자리와 인터뷰 답, 머지 같은 승인 자리, 운영권 작업에 모두 적용돼요. `data.ask`가 없는 옛 이벤트는 지금처럼 `data.text`에서 읽어요.
  - 맥락 글 중간이나 질문 문구, 선택지에 적힌 binding은 받지 않아요. `data.ask`의 모양을 읽을 수 없으면 답을 받지 않고 오류로 알려요.
- **`repoPaths` 키와 레포 이름의 대소문자가 달라도 경로를 찾아요.** 철자를 그대로만 비교해서 `Acme/App`으로 적어 두면 `acme/app` 주문이 경로를 못 찾았어요.
  - 철자가 같은 키를 먼저 쓰고 없을 때만 대소문자를 무시해요. 대소문자만 다른 키 여럿이 서로 다른 경로를 가리키면 경로가 없는 것으로 봐요.
  - `prWatchRepos`에 대소문자만 다르게 두 번 적은 레포는 한 번만 감시해요.
  - `accounts`도 같은 규칙으로 찾아요. 대소문자만 다른 키 여럿에 서로 다른 계정이 적혀 있으면 전역 계정으로 넘어가지 않고 워커를 띄우지 않아요. 겹친 키는 워커를 띄울 때는 게이트에, PR을 감시할 때는 tick 오류에 적어요.
  - 이미 도는 주문이나 사람이 넘겨받은 PR을 PR 감시가 찾을 때도 레포 이름의 대소문자를 무시해요.

## [0.206.1] - 2026-12-29

### Fixed

- **확정 계획으로 받은 주문에도 지라 키와 유형을 저장해요.** `order add --prepared-plan`이 `--issue-key`와 `--issue-type`을 아무 말 없이 버려서 지라 상태가 안 바뀌고 배포 뒤 확인도 안 돌았어요.
  - `plan submit`도 두 옵션을 받아 운영 채팅에 보내는 접수 명령에 실어요. 두 옵션은 같이 줘야 하고 하나만 주면 접수하기 전에 거절해요.
  - 이미 받은 주문에 저장된 값이 요청과 다르면 `accepted` 대신 `issue_mismatch`와 함께 주문 ID와 저장된 값을 알려 줘요.

## [0.206.0] - 2026-12-28

### Added

- **실행 계획을 한 번에 내는 `plan_submit` 액션을 더했어요.** AC 분류와 태스크, 그룹, DAG를 한 번에 받아 검증하고 계획을 확정해요. execute 스킬도 이제 이 액션을 기본으로 쓰고 플래닝 서브에이전트를 한 번만 띄워요.
  - 검증에서 떨어지면 아무것도 저장하지 않고 고칠 문제를 한 응답에 모아 돌려줘요.
  - 의존 경고가 있으면 확정을 미뤄요. 고친 계획을 다시 내거나 `plan_complete`를 불러 그대로 확정하면 돼요.
  - `plan_step`과 `plan_complete`는 그대로 남아 있어서 계획 중이던 세션도 이어서 쓸 수 있어요.
  - 계획 단계나 확정을 저장하다 실패해도 세션이 저장된 데까지만 남아요. 다시 내면 이어서 확정할 수 있어요.
  - 컨덕터에 넘길 계획을 이어받을 때 `plan_complete` 안내에 `conductor: true`가 빠지던 문제를 고쳤어요.

### Changed

- **인터뷰와 스펙 생성에 리뷰 기록이 섞여 들어가지 않아요.** 코드 리뷰를 마칠 때마다 리뷰 요약과 critical 이슈가 프로젝트 기억의 `architectureDecisions`에 쌓이던 동작을 없앴어요. 이미 쌓인 `[Review]`, `[Review:critical]` 항목은 파일에 그대로 두고 프롬프트에 넣을 때만 빼요. 사람이 내린 `[Escalation:...]` 결정은 전처럼 들어가요.
- **인터뷰를 시작할 때 한글로 쓴 예전 스펙도 찾아요.** 관련 스펙 검색을 임베딩 모델에서 단어를 비교하는 방식으로 바꿨어요. 조사가 붙은 말도 찾고 모델을 받느라 기다리지 않아요. 맞는 스펙이 없으면 빈 목록을 내요.

### Removed

- CI에서 임베딩 모델을 받아 캐시하던 단계와 `scripts/ci-embedding-model.ts`를 없앴어요. 텍스트 드리프트 점수를 없앤 뒤로 이 모델이 있어야 통과하는 테스트가 없어요. 제품의 임베딩 기능은 바뀌지 않아요

## [0.205.0] - 2026-12-28

### Changed

- **CM-8 심각도를 `high`에서 `warning`으로 낮췄어요.** 주석의 단언을 확인하는 테스트가 없다는 것만으로는 리뷰를 막지 않아요. 단언이 코드와 실제로 어긋나면 그대로 CM-5(`high`)예요.
- **review와 ship 스킬을 부를 때 실리는 글이 줄었어요.** 조건이 맞을 때만 쓰는 절차를 각 스킬의 `references/`로 옮겼어요. review 본문은 196KB에서 164KB로, ship 본문은 108KB에서 90KB로 줄었어요. 규칙은 그대로예요.
  - 본문에는 언제 읽는지와 읽기 전에 진행하면 안 된다는 말을 남겼어요. 승인 확인과 외부 텍스트 규칙도 본문에 그대로 있어요.
- **SKILL.md 크기를 보는 `verify:skill-size` 검사를 더했어요.** `scripts/skill-size-ratchet.json`의 기록보다 4,096바이트 넘게 늘거나 줄면 실패해요. 줄었으면 기록도 같이 내려야 해요. 기록에 없는 스킬은 20,480바이트까지예요. `pnpm gate`와 CI에서 돌아요.

### Removed

- `execute_task`가 결과 문장을 목표, 제약, 온톨로지와 견줘 내던 드리프트 점수와 `retrospectiveContext`, `Drift threshold exceeded` 경고를 없앴어요. 태스크 대부분이 임계값을 넘어 경고로 쓸 수 없었고 응답만 길어졌어요. `driftScore`에는 바뀐 파일이 보고와 계획에서 벗어난 비율인 `code`만 남아요
- `evolve_patch`는 바뀐 AC, 채우지 못한 AC, 온톨로지 변경에 걸린 태스크와 그 뒤에 의존하는 태스크만 다시 돌려요. 제약만 바꾼 패치는 채우지 못한 AC가 없으면 다시 돌릴 태스크가 없어요. 이때 응답이 이유를 알려 주고 코드를 고쳐야 하는 제약은 AC에도 적으라고 안내해요
- `ges_status`와 `ges_execute`의 `status` 응답에서 `driftAlerts`를 뺐어요
- `execute.driftThreshold`와 `GESTALT_DRIFT_THRESHOLD`는 더는 쓰지 않아요. 설정에 남아 있어도 그대로 읽혀요
- 패키지에서 `DRIFT_WEIGHTS`, `DriftDimension`, `RetrospectiveResult` export를 뺐어요. `DriftScore` 타입은 `taskId`만 필수이고 옛 점수 칸은 선택 필드로 바뀌었어요

### Fixed

- **dev 배포가 실패한 적이 있어도 stage 배포 성공이 반영돼요.** 전에는 운영 채팅에서 승인한 배포가 성공해도 앞 환경의 실패 신호가 남아 있으면 대상 주문을 건너뛰었어요. 같은 환경이나 뒤 환경의 실패, 환경을 모르는 실패는 전처럼 막아요.
  - 머지된 뒤 사람에게 올라간 주문도 앞 환경의 실패만 남았다면 이어갈 수 있어요. 경고에 적힌 게이트를 승인하면 지라 이동과 배포 뒤 확인이 이어져요.
- **dev 배포가 실패해 사람에게 올라간 주문도 stage 배포를 요청할 수 있어요.** 전에는 PR이 이미 머지됐는데도 "아직 머지되지 않았어요"라며 운영 채팅의 배포 요청을 막았어요. 이제 배포하려는 환경보다 앞 환경의 배포 실패만 남았으면 요청부터 승인, 배포 시작까지 이어져요.
  - 요청 결과의 `afterDeploy`에 배포가 성공한 뒤 승인할 게이트를 알려줘요. 그 게이트를 승인해야 지라 이동과 배포 뒤 확인이 이어져요.
  - 같은 환경이나 뒤 환경의 실패가 남아서 막을 때는 무엇 때문에 막혔고 무엇을 하면 되는지 알려줘요.
  - 배포 신호 파일을 못 읽으면 승인을 버리지 않고 다음 tick에 다시 봐요.

## [0.204.0] - 2026-12-27

### Added

- **확정한 계획에 공개 API를 더하는 `plan_amend` 액션을 더했어요.** `plan_complete` 뒤에 꼭 공개해야 하는 이름을 알게 되면 이유와 함께 `plannedStructure.publicApi` 대조 목록에 더해요.
  - 원래 계획은 그대로 두고 더하기만 해요. 와일드카드나 묶음은 받지 않고 더한 이름은 이름이 맞는 항목만 덮어요.
  - 구조 검사에서 떨어진 응답에 `unplannedPublicApi`가 실리고 더한 이름과 이유는 통과한 평가와 `status` 응답에도 남아요.
- **배포에 성공한 뒤 컨덕터가 운영 상태를 확인해요.** `postDeployChecks`에 적은 명령을 정한 시간 동안 간격을 두고 돌리고 연달아 실패하면 사람에게 알려요. 지라는 전처럼 바로 In-QA로 옮기고 주문은 확인이 끝나면 `done`이 돼요.
  - 배포 신호에 환경이 있어야 확인해요. 확인하지 않고 끝낸 배포는 tick 출력에 `운영 상태 확인 안 함` 줄과 이유가 나와요.
  - `curl`이나 `$`가 든 명령은 처음 한 번 승인해야 돌아요. `gestalt commands pending`에서 보고 승인하면 다음 차례부터 돌려요.
  - 같은 배포에 든 주문이 여럿이어도 명령은 한 번만 돌리고 알림도 하나만 보내요. 같은 환경에 새 배포가 오면 앞 확인은 끝내요.
  - 명령 문자열과 출력은 상태나 알림에 남기지 않아요. 실패한 출력의 끝 8KB만 상태 저장소의 `post-deploy/`에 남겨요.
- **배포 뒤 확인이 실패했다는 알림에 되돌리기, 고치기, 넘어가기로 답할 수 있어요.** 되돌리기나 고치기를 고르면 컨덕터가 그 일을 할 후속 주문을 만들고 넘어가기를 고르면 확인만 끝내요.
  - `되돌려줘`나 `고쳐줘`처럼 고르는 말로 끝내거나 `1번`처럼 번호만 적으면 돼요. 미루는 답이나 이미 했다는 답이면 주문을 만들지 않고 다시 물어요.
  - 후속 주문도 머지와 배포 승인을 따로 받아요. 알림에 답했다고 바로 머지되거나 배포되지 않아요.
  - 지라는 어느 답을 골라도 옮기지 않아요. 되돌려도 In-QA 그대로예요.
- **첫 배포 정산이 끝난 주문에 온 배포도 컨덕터가 운영 상태를 확인해요.** `done`이 된 주문에 `deploy report --env stage`나 `--env prod`를 남기면 다음 tick이 그 환경을 확인해요.
  - 주문 상태와 지라는 바꾸지 않아요. `status`는 `--all` 없이는 `done` 주문을 숨기니 진행은 `order show <id>`로 보세요.
  - 확인 중이거나 알림의 답이 아직 반영되지 않은 주문은 `order remove`와 보관이 거절돼요.
- **배포 뒤 확인 명령을 적는 `postDeployChecks` 설정을 더했어요.** `gestalt.json`에 dev, stage, prod별 확인 명령과 주기, 실패 횟수를 적어요. 배포에 성공하면 컨덕터가 이 명령을 돌려요. 적은 명령은 평가에서 믿는 명령의 출처로도 써요.
  - 작업 트리가 아니라 커밋에 든 `gestalt.json`에서 읽어요. 형식이 틀리면 이 칸만 안 믿고 다른 설정은 그대로 읽어요.
  - 네트워크 명령이나 `;`, `|`, `||`로 이은 명령은 여기 적어도 같은 문자열을 사람이 승인해야 해요.
- **배포 신호에 환경을 남기는 `gestalt conductor deploy report --env <dev|stage|prod>`를 더했어요.** 환경별 파일을 따로 남겨서 다른 환경의 보고가 덮지 않아요. `--env`를 안 적으면 전과 같아요.
  - 운영 채팅에서 승인한 배포는 승인한 환경을 대상 주문의 신호에 자동으로 실어요. 이미 끝난 대상에도 신호를 남겨요.

### Fixed

- **`execute_start`의 결과 기록과 자동 수집 때문에 응답이 3초 넘게 늦어지던 문제를 고쳤어요.** git이 안 끝나거나 기록 파일 잠금이 오래 잡히면 5초까지 늦어지기도 했어요. 이제 기록 저장과 수집이 2.5초를 나눠 써요.
  - 시간이 모자라면 기록이나 수집을 건너뛰고 서버 로그에 남겨요. `execute_start`는 그대로 성공해요.
  - 건너뛴 기록은 평가나 실행 종료처럼 다음에 기록하는 시점에 다시 적어요. 그런 시점 없이 머지하면 그 실행은 기록에 안 남아요. 놓친 수집은 다음 `execute_start`나 `gestalt outcome collect`가 이어서 해요.
  - 로컬 PR을 읽는 중에는 PR 하나를 읽는 시간만큼 더 걸릴 수 있어요. 레포를 처음 조회할 때는 로컬 PR 저장소 자리를 찾는 git이 이 시간 제한을 안 받아서 그만큼 더 걸릴 수도 있어요.

## [0.203.0] - 2026-12-26

### Added

- **실행한 스펙이 머지된 뒤 어떻게 됐는지 모아 볼 수 있어요.** 기본 브랜치의 커밋을 스펙에 잇고 로컬 PR의 리뷰 수치, 되돌린 커밋 수, 재작업 후보 수를 `.gestalt/outcomes.json`에 적어요. `gestalt outcome collect`로 모으고 `gestalt outcome show`로 봐요.
  - 마지막 머지 뒤 14일 동안 들어온 커밋까지 세어 줘요. 기간은 `gestalt.json`의 `outcome.reworkWindowDays`나 `--window`로 바꿔요.
  - 커밋에 스펙 줄이 없고 로컬 PR로도 못 찾으면 시각과 파일로 추정해서 `inferred`로 표시해요. 추정한 연결과 재작업 후보는 틀릴 수 있어요.
  - 숫자만 모으고 리뷰어 이름과 코멘트 내용은 안 남겨요. `git fetch`는 하지 않아서 받아 둔 커밋까지만 봐요.
- **`execute_start`를 부르면 앞선 스펙들의 결과를 자동으로 모아요.** 그만큼 응답이 최대 3초쯤 늦어질 수 있어요. 실패해도 실행은 그대로 이어져요. 끄려면 `gestalt.json`에 `"outcome": { "autoCollect": false }`를 넣어요. 자세한 내용은 `docs/outcome.md`에서 볼 수 있어요.
- **실행할 때마다 점수와 evolve 횟수가 레포에 남아요.** `ges_execute`로 실행하면 목표와 해상도 점수, evolve 횟수, 첫 점수와 최종 점수를 본체 레포의 `.gestalt/outcomes.json`에 적어요. 워크트리 여럿이 파일 하나를 같이 써서 워크트리를 지워도 기록이 남아요.
  - 시작할 때 먼저 적어서 평가를 안 받은 실행도 남아요. 기록에 실패해도 도구 응답은 그대로예요.
  - 내 머신에만 두는 기록이에요. 기록할 때마다 git이 이 파일을 무시하는지 보고 아니면 `.git/info/exclude`에 한 줄을 적어서 커밋에 안 섞여요. 자세한 내용은 `docs/outcome.md`에서 볼 수 있어요.
- **커밋이 어느 스펙에서 나왔는지 메시지에 남길 수 있어요.** `ges_execute`로 실행하면 에이전트가 커밋 메시지 끝에 `Gestalt-Spec: <스펙 번호>` 한 줄을 붙이도록 안내해요. 붙일 줄은 `execute_start`, `resume`, 평가 완료 응답의 `commitTrailer`에 그대로 와요.
  - 스펙 번호만 적고 세션 번호나 목표, 경로는 안 적어요. git 훅은 설치하지 않아요. 자세한 내용은 `docs/outcome.md`에서 볼 수 있어요.
  - 로컬 PR에도 스펙 번호가 남아요. `gestalt pr create --spec <스펙 번호>`나 `ges_pr` create의 `specId`로 줘요. 안 주면 커밋에 적힌 스펙이 하나일 때만 채워요. `gestalt pr show`에서 볼 수 있어요.
- **리뷰할 때 슬랙 스레드를 기획 자료로 줄 수 있어요(#369).** `review`를 부르면서 스레드 링크를 적으면 스레드를 읽어 `spec-alignment-reviewer`가 diff와 대조해요. `review-loop`와 `ship`에서도 라운드마다 같은 링크를 넘겨요.
  - 사용자가 직접 적은 링크만 읽고 PR 본문이나 커밋 메시지의 슬랙 링크는 따라가지 않아요. 슬랙에는 읽기만 해요.
  - 못 읽으면 이유를 남기고 리뷰를 계속해요. 스레드 문장과 작성자 이름, 링크는 리뷰 코멘트에 옮기지 않아요. 메시지 본문에 적힌 슬랙 주소도 가려서 넘겨요.

### Changed

- **로컬 `pnpm gate`가 vitest 워커를 3개까지만 띄워요.** 다른 세션이 같이 도는 컴퓨터에서 시간 초과로 실패하는 일을 줄이려는 거예요. CI와 릴리스, `pnpm test`의 워커 수는 그대로예요. 다른 값으로 돌리려면 `VITEST_MAX_FORKS=5 pnpm gate`처럼 주면 돼요.
- **`evaluate`와 리뷰 합의, `gate_resolve`가 실행한 레포의 `.gestalt/memory.json`에 기록해요.** 전에는 MCP 서버를 띄운 폴더에 적어서 다른 레포나 워크트리에서 실행한 기록이 엉뚱한 파일에 쌓일 수 있었어요. 이제 배정한 워크트리, 호출할 때 준 `cwd`, 실행을 시작한 레포, 세션을 만든 워크트리 순으로 찾아 쓰고 넷 다 없을 때만 서버 폴더에 적어요.
  - `start`에 `codeGraphRepoRoot` 없이 git 레포가 아닌 폴더만 줬고 그 뒤 호출에도 `cwd`를 안 줬으면 어느 레포인지 알 수 없어서 전처럼 서버 폴더에 적어요.
  - 이미 다른 폴더에 쌓인 기록은 옮기지 않아요.
- **`execute_start`를 `cwd` 없이 부르면 서버를 띄운 폴더 대신 세션의 레포를 실행 기준으로 잡아요.** `start`에 준 `codeGraphRepoRoot`나 `cwd`의 레포예요. 태스크 완료 보고를 git 변경과 대조하는 기준도 그 레포로 같이 바뀌어요. 세션이 레포를 모르면 전처럼 서버 폴더를 써요.

### Fixed

- **테스트가 다 통과해도 `onTaskUpdate` 시간 초과로 실행이 실패하던 원인을 하나 막았어요.** 동기 테스트가 60초 넘게 이어질 때 나던 오류라 루트 테스트 설정이 테스트 사이마다 이벤트 루프를 한 번 돌려요. CI와 `pnpm test`에도 적용돼요.

### 검증 범위

- outcome 기록과 수집은 수용 기준 23개로 나눠 만들었어요. 구현에 참여하지 않은 채점자가 머지된 코드로 다시 확인했고 23개를 모두 충족했어요(0.95).
- 같은 평가의 구조 대조는 통과하지 못했어요. 계획에 적지 않은 공개 이름 46개가 걸렸는데 계획을 쓸 때 목록을 빠뜨린 탓이고 동작과는 관계없어요.

### 남긴 것

- `execute_start`의 자동 수집이 3초를 넘길 수 있어요. 여러 실행이 `.gestalt/outcomes.json`을 동시에 쓰면 잠금을 기다리는 시간이 3초 상한에 안 들어가요. 응답이 늦어질 뿐 실행은 실패하지 않아요. 실제 git으로 이 시간을 재는 테스트도 아직 없어서 다음 작업에서 같이 고쳐요.

## [0.202.0] - 2026-12-25

### Added

- **`execute_task`로 완료를 보고하면 바뀐 파일이 보고와 계획에서 얼마나 벗어났는지 점수로 남겨요.** 응답과 `EXECUTE_DRIFT_MEASURED` 이벤트의 `driftScore.code`에서 볼 수 있어요.
  - 점수는 바뀐 파일 중 보고에 없었거나 계획에 없는 파일의 비율(0~1)이에요. 이유를 적어 받은 파일도 세요.
  - 못 쟀으면 0으로 적지 않고 `status: "skipped"`와 사유를 남겨요.
  - 기록만 해요. 완료 보고를 받을지, 드리프트 경고를 띄울지, 어떤 태스크를 다시 돌릴지는 그대로예요.
- **같은 태스크가 연속으로 실패하면 서버가 막고 사람에게 물어요.** 기본 3번이에요. 거기에 의존하는 태스크는 기다리고 상관없는 태스크는 계속 돌아요.
  - `execute_task`의 `failed`와 `verification_failed`, `evolve_re_execute`의 `failed`를 세요. 서버의 git 오류(`serverError: true`)는 안 세요. 같은 태스크가 `completed`로 기록되면 0으로 돌아가요.
  - 응답에 `taskAttempts`, `blockedTasks`, `waitingOnBlockedTaskIds`가 실리고 `decisions`에 `blocked-task`가 올라와요. 답은 `gestalt conductor decision resolve <id> --choose <retry|manual|skip|abort>`로 해요.
  - 막힌 태스크가 남아 있으면 평가 점수가 넘어도 성공이 아니에요.
  - 막힌 태스크에 받은 답은 평가 응답과 종료 사유가 정해진 세션의 모든 응답에서 `personDecidedTasks`에 태스크, 선택, 답한 폴더와 함께 실려요. `status`에는 세션의 차단 기준 `taskBreakerThreshold`가 실려요.
  - 알림 이벤트 `task_blocked`를 더했어요.
  - 기준은 `execute.taskBreakerThreshold`나 `GESTALT_TASK_BREAKER_THRESHOLD`로 바꾸고 `0`이면 꺼요.

### Changed

- **완료 보고를 태스크마다 잡은 기준점과 견주고 보고나 계획에 없는 변경은 이유를 물어요.** 기준점은 태스크가 처음 착수 가능해진 때의 git 작업 트리예요.
  - 앞 태스크가 바꾼 파일만 `artifacts`에 내던 호스트는 이제 `unchanged`로 돌려보내져요. 지금 태스크가 바꾼 파일을 적고 바꾼 파일이 없으면 `noCodeChange: true`로 내세요.
  - `evolve_re_execute`의 `completed`도 대조해요. 재실행에 맞지 않는 `artifacts`를 내던 호스트는 빈 목록까지 포함해 돌려보내져요. 바꿀 파일이 없던 재실행은 `noCodeChange: true`로 내세요.
  - `artifacts`나 계획의 `files`에 없는 파일이 바뀌었으면 `reasonRequired`로 돌려줘요. 그 파일을 `artifacts`에 넣고 `fileReasons`에 이유를 한 줄씩 적어 다시 내면 받아요. 사람 승인은 필요 없어요.
  - 함께 열려 있던 다른 태스크가 바꿨을 수 있는 파일은 이유를 묻지 않고 `attribution: "shared"`로 알려요.
  - 이유가 빠져 돌려보낸 것도 연속 실패로 한 번 세요.
  - 견주지 않을 경로는 `execute.changeCheckIgnore`에 적어 커밋해 두세요.
  - 예전처럼 실행 시작 시점 하나와만 견주고 이유를 안 물으려면 `execute.taskBaseline`이나 `GESTALT_TASK_BASELINE`을 `session`으로 두세요. 이때도 재실행에 빈 `artifacts`만 내면 돌려보내요.
- **실패한 태스크에 의존하는 태스크는 이제 기다려요.** 아직 안 막힌 `failed` 태스크는 착수 목록에 남아 다시 나오고 뒤 태스크는 그게 끝난 뒤에 나와요.
  - `skipped`는 끝난 것으로 쳐서 뒤 태스크가 이어져요.
  - `execute.taskBreakerThreshold`를 `0`으로 두면 예전처럼 골라요.
- **handoff가 PR로 끝나는 일을 맡길 때 지시서에 리뷰 경로를 적어요.** 따로 말하지 않으면 `ship`으로 적어서 워커가 리뷰 없이 PR만 올리고 끝내지 않게 했어요.
  - 워커는 리뷰를 실제로 돌렸는지와 근거(로컬 PR id, 라운드 수, 마지막 판정)를 함께 보고해요.
  - 맡긴 쪽은 그 근거를 `gestalt pr --json show`로 확인하고 리뷰가 빠졌으면 먼저 알려줘요.

### Fixed

- **아이소메트릭 장면에서 라벨이 움직이는 패킷과 배지를 가리지 않아요.** 패킷이 흐르는 선의 라벨은 선 옆으로 비켜 놓고 태그는 같은 노드의 상태 배지와 띄워요.
  - 장면 lint가 라벨이 배지를 가리면 `badge-overlap`, 패킷을 가리면 `packet-overlap` 경고를 내요. 온보딩에서는 패킷을 가릴 때 `ISO_SCENE_PACKET_OVERLAP` 경고로 나오고 생성은 막지 않아요.
  - 문서 사이트의 장애 회고 예제는 1200px 창에서 가로로 스크롤되지 않아요.
  - 문서 사이트의 로컬 PR 예제는 범례에만 있던 조회 점을 그림에도 보여주고 세션 공유 예제는 열쇠가 라벨에 가려지지 않아요.
- **PR이 고친 `REVIEW.md`를 정합 판정의 기준으로 쓰지 않아요.** `/review`에서 결함을 보는 리뷰어에게는 이미 막아 뒀는데 변경 전체를 보는 `continuity-judge`에는 그 지시가 없었어요. 이 에이전트는 변경 파일을 전부 읽어서 PR이 자기 리뷰 기준을 고치면 판정이 흔들릴 수 있었어요. `REVIEW.md` 변경 자체는 다른 파일처럼 봐요.
- **오류 문구와 실패 사유에 섞인 접속 주소의 비밀번호도 가려요.** `postgres://user:pass@host` 꼴이 대상이고 아키텍처 그림에서 쓰는 가림도 같은 규칙이에요. 비밀번호나 사용자 이름에 `@`가 있으면 마지막 `@` 앞까지 가려서 `http://localhost:8080?to=a@b.com`처럼 경로 없이 쿼리에 `@`가 있는 주소는 포트부터 가려져요. 인코딩하지 않은 `/`나 따옴표가 든 비밀번호는 못 가려요.
- **전체 테스트를 돌릴 때 viewer 테스트 두 개가 가끔 실패하던 문제를 고쳤어요.** 제품 코드는 바꾸지 않았고 테스트의 시간 제한도 그대로예요. 인라인 프레임 합계 단언은 더 엄격하게 바꿨어요.
  - 브라우저로 여는 UI 문서 테스트는 크롬을 `--disable-best-effort-tasks`로 띄워요. 코어가 꽉 차면 페이지가 통째로 멎을 때가 있었는데 급하지 않은 작업을 끄니 멎지 않았기 때문이에요(크롬이 우선순위 낮은 작업을 기다리다 멎는 것으로 추정해요).
  - 인라인 프레임 합계 테스트는 몇 MB짜리 base64를 정규식 반복으로 잡지 않아요. 정규식 코드가 많이 쌓인 프로세스에서는 그 반복이 스택을 넘기기 때문이에요(V8이 정규식 최적화를 끄는 것으로 추정해요).

## [0.201.0] - 2026-12-24

### Added

- **`evaluate`가 충족 AC의 근거를 실제 파일과 대조해요.** `evidence`는 `code`, `test`, `command`, `note` 항목의 배열이 됐고 충족으로 내려면 확인되는 `code`나 `test`가 하나는 있어야 해요. 명령 검사의 결과가 나온 command AC와 `humanEye` AC는 예외예요.
  - 틀린 근거가 있으면 한 번은 저장하지 않고 `evidence_rejected`로 돌려보내요. 두 번째 제출에서도 틀린 AC는 미충족으로 바꾸고 점수 상한을 낮춰요. 사유는 `scoreAdjustment.reasons`에 남아요.
  - 줄 번호만 밀린 `code` 근거는 거부하지 않고 서버가 `line`을 고쳐 적어요.
  - 인용한 줄과 테스트 이름이 있는지만 봐요. AC를 충족하는지와 테스트가 통과했는지는 판단하지 않고 명령도 새로 돌리지 않아요.
  - 문자열 `evidence`도 받지만 설명으로만 읽어요. 옛 스킬과 새 서버를 섞어 쓰면 평가마다 한 번씩 거부를 받으니 플러그인과 서버를 같이 올려 주세요. 예전에 저장한 평가 결과는 점수가 그대로예요.
- **`evaluate`가 채점자에게 건넬 `evaluatorPacket`을 돌려줘요.** 구조 검사를 통과한 Call 2 응답에 스펙 목표와 제약, AC 목록, 바뀐 파일, 검사 결과, 채점 규칙이 모여 있어요. execute 스킬은 이것만 서브에이전트에 건네 채점을 맡겨요.
  - 구현한 쪽이 보고한 `taskResults`는 `contextualContext`와 평가 프롬프트에서 빠졌어요. 응답의 `contextualContext.taskResults`를 읽던 코드가 있으면 고쳐 주세요.
  - 바뀐 파일은 200개까지 실어요. 실행을 시작한 커밋 기록이 없으면 직전 커밋과 작업 트리의 파일만 싣고 `changedFilesError`에 일부만 담겼다는 이유를 적어요. git을 쓸 수 없거나 시작 커밋과 비교할 수 없으면 목록을 비우고 이유를 적어요. 어느 쪽이든 Call 2는 성공해요.
- **누가 채점했는지 평가 결과에 남아요.** Call 3의 `evaluationResult.grader`에 `subagent`나 `same_session`을 적으면 서버가 `selfGraded`를 정해 응답과 `ges_status`에 실어요. `same_session`에는 이유를 적어야 해요.
  - `grader` 없이 부르는 옛 호출도 오류 없이 되고 `selfGraded: true`로 남아요. 이 칸이 생기기 전의 평가는 `ges_status`에서 `null`이에요.
  - 서버는 선언을 그대로 기록하고 정말 따로 채점했는지는 확인하지 않아요. 점수와 성공 여부에도 영향을 주지 않아요.
  - `evidence_rejected`를 받고 다시 낼 때는 `grader`도 다시 실어야 해요.
- **사람이 직접 봐야 하는 AC를 `humanEye: true`로 표시할 수 있게 했어요.** 다른 조건을 다 채워도 사람이 봤다고 답하기 전에는 `evaluate`가 성공 대신 `awaiting_human_check`를 돌려줘요. `manual` AC에만 쓸 수 있어요.
  - 답은 평가한 세션에서 `humanVerdicts`로 내거나 `gestalt conductor decision resolve <id> --approve|--reject`로 내요. 거절하면 그 AC가 미충족으로 바뀌고 Evolve로 이어져요. 컨덕터에서 답하면 워커에 답을 반영하라고 알려요.
  - 평가에서 `humanEye` AC가 하나라도 미충족이면 점수를 채웠어도 성공으로 치지 않고 Evolve로 가요. 사람이 승인하지 않은 AC는 Evolve 패치로 빼거나 표시를 없앨 수 없어요.
  - 고쳐서 다시 평가하면 앞서 받은 답은 무효가 되고 새로 물어요. 커밋만 늘었으면 답을 그대로 두고 확인한 커밋을 기록해요.
  - 응답과 컨덕터 tick의 `decisions`에 `human-eye-check`이 명령 승인과 함께 실려요. tick에서는 `owner`로 어느 주문의 확인인지 볼 수 있어요.
  - 컨덕터는 답이 없거나 거절된 주문의 머지 승인을 막아요. PR 올리기와 리뷰는 그대로 진행돼요. 버린 평가 세션의 확인은 `decision resolve <id> --discard`로 지워요.

## [0.200.1] - 2026-12-24

### Changed

- **PR CI가 코드와 상관없이 실패하는 일을 줄였어요.** 배포되는 동작은 그대로예요.
  - native 잡의 macOS 두 칸은 의존성, Node 버전, 네이티브 모듈을 쓰는 코드, `tests/native`, CI 설정이 바뀐 PR에서만 돌아요. main push와 nightly는 지금처럼 macOS까지 전체를 돌아요.
  - 테스트가 쓰는 임베딩 모델을 CI에서 캐시해요. 다 받아서 다시 읽히는 것까지 확인한 모델만 저장해요.
- **리포트가 바뀌지 않았으면 HEAD 요청 때 HTML을 다시 읽지 않아요.** 뷰어는 새로 그린 리포트가 있는지 보려고 HEAD 요청을 계속 보내요. 화면 문서가 든 리포트는 그때마다 HTML을 통째로 읽었는데 이제 파일이 바뀔 때만 읽어요. GET에서 같은 파일을 두 번 읽던 것도 한 번으로 줄었어요.

## [0.200.0] - 2026-12-23

### Added

- **command AC를 평가 때 명령 결과로 판정해요.** `evaluate` Call 1이 돌릴 검사를 `structuralContext.acChecks`로 요청하고 호스트가 `structuralResult.acChecks`로 보고해요. 서버는 명령을 직접 돌리지 않아요.
  - `judge: "exit-code"`인 검사가 실패하면 그 AC의 `satisfied`를 `false`로 내리고 `overallScore`를 낮춘 뒤 `scoreAdjustment`에 남겨요. `judge: "human"`은 `humanPresent: true`일 때만 요청하고 `humanVerdicts`로 사람의 답을 받아요.
  - 검사에 실패한 AC가 하나라도 있으면 점수가 기준을 넘어도 성공으로 끝내지 않아요. 응답의 `hint`에 실패한 AC와 명령이 실려요.
  - 제약만 바꾼 `evolve_patch`처럼 다시 돌릴 태스크가 없는 패치 뒤에도 `evaluate`를 새로 받아요. 전에는 `nextAction: evaluate`를 주고도 거절했어요. 성공했거나 종료된 세션은 그대로 거절해요.
  - 믿지 못한 명령의 AC는 그 평가에서만 `manual`로 낮추고 저장한 스펙은 그대로 둬요. `pnpm test || true`처럼 앞 명령의 실패를 가릴 수 있는 명령도 같은 문자열을 승인하기 전에는 `manual`이에요.
- **승인 대기 목록과 `gestalt commands pending|approve|reject`를 더했어요.** 승인이 필요한 명령이 `~/.gestalt/command-trust/pending.json`에 쌓여요. 기다리는 명령이 있으면 인터뷰, 스펙, 실행의 시작 응답과 실행이 끝난 응답에 `decisions`가 다섯 개까지 실려요. 목록을 못 읽었으면 `decisionsError`에 이유가 실려요.
  - 컨덕터 워커 세션에서는 `approve`와 `reject`를 거절해요. `pending`은 그대로 돼요. 서브에이전트 워커처럼 컨덕터와 구분할 수 없는 워커는 막지 못해요.
- **AC 검사 명령을 믿을지 가르는 판정 모듈을 더했어요.** 명령 문자열과 레포 루트, 실행 시작 커밋을 받아 믿는 명령, 모르는 명령, 위험 패턴이 든 명령 가운데 하나로 판정해요(`packages/engine/src/execute/command-trust/`).
  - 믿는 명령은 로컬 승인 기록, `gestalt.json`, 패키지 스크립트, CI 워크플로우 `run` 줄, 레포 코드에서 모아요. 레포 출처는 작업 트리가 아니라 실행 시작 커밋에서 읽어요.
  - 자동으로 믿는 건 단어와 따옴표, `&&`, `||`, `;`, `|`만 쓴 단순한 명령이에요. 리다이렉트나 `$`, 글롭 같은 셸 문법이 들면 같은 문자열을 승인했을 때만 믿어요.
  - 믿는 명령 뒤에 단어가 더 붙으면 옵션이 하나도 없을 때만 믿어요. `"test": "vitest run"`이면 `pnpm test src/a.test.ts`는 통과하고 `pnpm test --run foo`는 승인을 받아요. 옵션까지 똑같이 레포에 적혀 있으면 통과해요. 뒤 단어까지 믿는 건 `eslint`, `jest`, `vitest run`처럼 파일이나 필터만 받는다고 확인한 명령과 본문이 그런 명령으로 끝나는 `package.json` 스크립트예요. 본문이 `node --test`나 `run` 없는 `vitest`로 끝나면 스크립트 이름이 `test`일 때만 뒤 단어를 믿어요. `run` 없는 `vitest`는 그중에서도 `/`나 `.`이 든 단어만 믿어요. Makefile 타깃과 justfile 레시피, `scripts/` 셸 파일을 비롯한 나머지는 똑같은 명령일 때만 믿어요. `make run PORT=1`처럼 자주 쓰는 명령은 `trustedCommands`에 끝까지 적으면 승인 없이 돌아요. `eslint --fix`처럼 옵션이 든 명령은 뒤 단어를 안 믿어요. 이름이 `test`인 스크립트는 예외라 본문이 `jest --coverage`처럼 앞에서 말한 명령에 옵션을 붙인 것이어도 뒤 단어를 믿어요. 레포 밖 경로나 `..`이 든 단어, `@`로 시작하는 단어, 글롭 문자, 중괄호, 괄호, 역슬래시가 든 단어가 붙으면 승인을 받아요.
  - curl, wget, ssh, 셸로 파이프, sudo, 레포 밖 `rm -rf`, `git push`, 홈 아래 쓰기는 목록에 올라 있더라도 승인 대상이고 승인은 같은 문자열에만 통해요.
  - 명령을 거절하면 거기 든 이름이 하나라도 있는 명령을 모두 막아요. 도구나 순서, 옵션, 패키지를 바꿔 불러도 막아요. `pnpm test e2e`를 거절하면 `pnpm e2e`도 막히는 것처럼 상관없는 명령까지 걸릴 수 있고 그 명령을 그대로 승인하면 풀려요. `make deploy`를 거절하면 타깃 없는 `make`와 타깃 앞에 옵션이 온 `make -C web lint`도 막히고 `bash scripts/x.sh "$ENV"`처럼 셸과 변수가 같이 든 명령을 거절하면 모든 명령에 사람 승인이 필요해요.
  - 승인과 거절은 `~/.gestalt/command-trust/records.json`에 레포 단위로 남아요. 이 파일이 깨졌거나 못 읽으면 아무 명령도 안 믿고 새 기록도 쓰지 않아요.
- **`gestalt.json`에 `trustedCommands`를 더했어요.** 사람 승인 없이 돌려도 되는 명령을 적는 자리예요.
- **컨덕터 tick이 승인을 기다리는 AC 검사 명령을 `decisions`로 알려요.** 주문이 없거나 컨덕터 없이 execute를 돌렸어도 실려요. `gestalt conductor wait`는 처음 보는 결정이 있을 때만 `decisions` 이유로 깨워요. 이미 보여 준 결정은 `decisionsWaiting`에 id만 실어요.
- **`gestalt conductor decision resolve <id> --approve|--reject`를 더했어요.** 결과는 `gestalt commands approve`, `reject`와 같아요. 이미 처리된 결정이면 아무것도 바꾸지 않고 종료 코드 0으로 알려요.
- **명령 승인은 사람만 해요.** 워커 세션과 봇 채팅에서 부른 `decision resolve`와 `gestalt commands approve`, `reject`는 거절해요. `--state-dir`로 다른 저장소를 골라도 기본 저장소의 워커 기록을 함께 봐요.
- **거절하면 어디까지 막히는지 알려요.** 결정 질문과 거절 결과에 이름이 겹치는 다른 명령도 승인을 받아야 한다는 문장이 나와요.

### Changed

- **(Breaking) 스펙의 수용 기준(AC)이 문자열 배열에서 `{ id, criterion, verifyBy, check? }` 레코드 배열로 바뀌었어요.** `ges_generate_spec` 응답과 `ges_execute` 세션의 `spec.acceptanceCriteria`를 문자열로 읽던 쪽은 `criterion`을 읽도록 고쳐야 해요.
  - 입력은 지금처럼 문자열도 받아요. i번째 문자열은 `AC-<i+1>`, `verifyBy: 'manual'`이 되고 옛 세션의 이벤트도 다시 읽을 때 같은 규칙으로 바뀌어요.
  - id는 서버가 붙여요. evolve 패치에서 그대로 둔 AC는 id를 지키고 새 AC는 지금까지 쓴 가장 큰 번호 다음을 받아요. 지운 id는 다시 쓰지 않아요. 현재 스펙에 없는 id를 담은 패치는 그 id를 오류 문구에 싣고 거부해요.
  - 패치 항목이 현재 AC 문장과 글자까지 같은 문자열이면 그 AC를 id, `verifyBy`, `check`째로 남겨요. 문자열만 보내도 문장을 그대로 둔 AC는 id가 유지되고 고친 문자열은 새 AC가 돼요.
  - 스펙의 AC를 직접 싣는 프롬프트는 `[0] AC-1 (manual) 문장` 꼴로 적어요.
- **스펙의 수용 기준(AC)에 검증 방법이 실려요.** 스펙 생성 프롬프트가 AC마다 `test`, `command`, `manual` 가운데 하나를 고르게 하고 `command` AC의 `check`는 `{ run, judge }`로 저장해요. `judge`는 `exit-code`나 `human`이에요.
  - **(Breaking)** `check` 없는 `test`와 `command` AC, 비었거나 500자를 넘는 `run`, 줄바꿈이나 제어문자, 눈에 안 보이는 문자가 든 `check`, 일반 공백이 아닌 공백이 든 `run`, 빈 AC 배열은 이제 거절해요. evolve 패치도 같은 `check` 규칙으로 보고 새 AC나 `manual` AC에 `verifyBy` 없이 `check`만 보내면 거절해요.
  - 문자열로 보낸 `command`의 `check`, 빠진 `verifyBy`와 `judge`, `manual` AC에 달린 `check`는 고쳐서 저장하고 `ges_generate_spec` 응답의 `warnings`에 AC id와 함께 알려요.
  - 이미 저장된 스펙과 세션은 거절하지 않고 계속 읽어요. `command`의 문자열 `check`는 `{ run, judge: 'exit-code' }`로, 규칙에 안 맞는 AC는 `manual`로 읽어요.
- **`.env`에서는 `GESTALT_`, `ANTHROPIC_`, `OPENAI_`로 시작하는 변수만 읽어요.** 레포가 `.env`로 게슈탈트가 부르는 프로그램에 다른 명령을 끼워 넣지 못하게 했어요. 프록시 변수나 `GH_TOKEN`, 리서치 출처의 API 키를 `.env`에 적어 쓰고 있었다면 셸에서 주세요.
- **`.env`에 적은 `GESTALT_HOME`, `GESTALT_CONDUCTOR_STATE_DIR`, `GESTALT_LENS_PYTHON`은 무시해요.** 레포가 승인 기록이나 컨덕터 상태 저장소 위치, 실행할 파이썬을 바꾸지 못하게 했어요. 셸에서 준 값은 그대로 써요. 컨덕터 상태 저장소 위치를 `.env`에 적어 뒀다면 셸 환경 변수나 `~/.gestalt/conductor.json`의 `stateDir`로 옮겨 주세요.

### Fixed

- **evolve로 AC를 더하거나 지운 뒤에도 평가와 재실행이 맞는 AC를 가리켜요.** 지금까지는 순번으로만 찾아서 가운데 AC를 지우면 미충족 목록에 다른 AC의 문장이 실렸어요. 이제 AC id로 찾아요.
  - `classifiedACs`와 `verifications`는 `acId`를, 태스크는 `sourceACIds`를 받아요. 순번만 보내던 호스트도 그대로 돌아요. 서버가 현재 스펙으로 id를 채우고 순번과 id가 서로 다른 AC를 가리키면 거절해요.
  - 분류나 검증이 빠진 AC가 있으면 오류에 그 id를 실어요. 평가 제출에 현재 스펙에 없는 순번이 있으면 전에는 무시했지만 이제 거절해요.
  - AC를 지우거나 고치기만 한 패치는 그 AC를 맡은 태스크만 다시 돌려요. 더한 AC가 있거나, 고쳤거나 충족되지 않은 AC를 맡은 태스크가 계획에 없으면 전처럼 AC에 연결된 태스크를 전부 다시 돌려요.
- **평가에서 충족되지 않은 AC의 태스크를 자동으로 다시 돌려요.** 지금까지는 스펙이 맞고 코드만 덜 된 경우에도 AC를 고쳐야 재실행 대상이 잡혔어요. 이제 `evolve_patch`에 `specPatch: {}`만 내도 돼요.
  - 재실행 프롬프트에 AC 문장과 빠진 점, 실패한 명령과 종료 코드, 출력이 실려요.
  - 맡은 태스크가 없는 AC는 `unclaimedAcIds`로, 사람의 승인이나 판정을 기다리는 AC는 `waitingAcIds`로 알려요.
  - `evolve_lateral_result`도 `evolve_patch`처럼 `nextAction`과 `hint`를 돌려줘요.

## [0.199.0] - 2026-12-23

### Added

- **읽기 렌즈와 영상 요약에 직접 움직여 보는 화면이 붙어요.** 값을 바꾸거나 단계를 넘겨 봐야 이해되는 소섹션에만 리포트마다 최대 2개 붙고 맞는 자리가 없으면 안 붙어요. 끄려면 `ui=false`를 줘요.
  - 소섹션을 직접 골라 붙이려면 마크다운과 JSX로 쓴 문서를 `gestalt lens ui <slug> --section <id> --file <mdx>`로 붙여요. 문서가 없는 리포트는 전과 똑같이 나와요.
  - 모르는 컴포넌트와 원문에 없는 주소, 출처 없이 적은 숫자는 줄 번호와 함께 오류로 돌려줘요. 원문 숫자와 가정값, 계산값은 화면에서 밑줄로 나뉘어요.
  - 계산식과 조건은 문서를 쓰지 않은 `formula-checker` 에이전트가 원문과 맞춰 봐요. 틀린 식이 있으면 안 붙고 원문으로 확인하지 못한 계산은 화면에 접지 않고 표시해요. 식 목록은 `gestalt lens ui-formulas`로 뽑고 판정은 `gestalt lens ui --check`로 넘겨요.
  - 원문에 없는 흐름을 이어 그렸으면 그 가정이 접히지 않는 자리에 나와요.
  - 점과 상자, 선으로 직접 그리는 `Scene`이 있어서 버튼이나 스위치를 누르면 그림이 움직여요. 글자가 겹치거나 그림 밖으로 나가면 조작한 뒤의 화면까지 검사해서 알려줘요.
  - 문서의 코드는 네트워크가 막힌 격리 iframe 안에서만 돌아요. 코드가 멈추지 않거나 `file://`로 열면 그 소섹션만 정적 화면으로 바뀌어요.
  - 쓰는 법은 `gestalt lens ui-guide`로 볼 수 있어요.
- **레포 루트의 `REVIEW.md`를 코드 리뷰가 읽어요(#356).** 장애 이력, 도메인 규칙, 꼭 돌릴 테스트를 적어 두면 결함을 보는 리뷰어들에게 자료로 넘어가요. 이 파일을 근거로 낸 이슈에는 `REVIEW.md <절 제목>:`이 붙어요.
  - PR이 갈라진 커밋의 내용을 앞 8,000자까지 읽어요. 잘렸거나 PR이 이 파일을 고쳤거나 새로 추가했으면 리포트에 한 줄로 알려요.
  - `gestalt review-loop review-md --pr <PR>`로 리뷰어에게 넘어갈 내용을 JSON으로 볼 수 있어요.
  - 리뷰어는 PR 쪽 `REVIEW.md`를 열어 봐도 기준으로 쓰지 않고 GitHub PR 코멘트에는 근거가 `REVIEW.md`의 어느 절인지 문장으로 남아요. `REVIEW.md`에 승인하라는 문장이 있었다는 건 리포트에만 적고 PR에는 안 올려요.
- **고위험 PR은 결함이 없어도 리뷰가 바로 승인하지 않아요(#355).** GitHub PR 리뷰에서 `APPROVE`가 나오면 `gestalt review-loop approve-gate --pr`이 PR의 base와 head를 비교해 위험 등급을 매겨요. `high`거나 등급을 못 구했으면(`unknown`) `COMMENT`로 내리고 이유를 남겨요. approve를 명시하면 그대로 나가요.
  - 레포마다 민감 경로를 `.gestalt-structure/rules.yaml`의 `sensitivePaths` 절에 적을 수 있어요. 기본값은 없어요. 이 절을 넣은 레포는 팀원 모두 이 버전 이상을 써야 해요. 옛 버전은 모르는 절을 오류로 봐요.
  - 리뷰와 게이트는 규칙을 PR이 갈라진 커밋에서 읽어요. PR이 자기 규칙을 지우거나 낮춰도 등급이 안 바뀌어요.
  - 리뷰 리포트의 판정 줄 아래에 등급과 걸린 규칙이 한 줄로 나와요. 구조 비교가 실패했으면 그 원인이 나와요.

## [0.198.0] - 2026-12-19

### Changed

- **운영 봇 채팅에서 슬랙 게시와 인터뷰 질문도 닫아요.** 슬랙 게시 게이트는 `bot gate`가 초안 본문을 `draft`로 실어 주고 Needs you 항목의 승인과 거절 버튼으로 닫아요. 인터뷰 질문은 처리 절차가 없는 게이트처럼 항목 답으로 닫고 답 본문이 워커에 그대로 가요.
- **세션 한도와 재개 게이트를 항목 답으로 승인하면 앞 워커를 먼저 멈춰요.** `orca orchestration worker-stop`이 실패하면 게이트를 열어 둬요. 주문을 넘겨받을 수 있는 게이트에는 `넘겨받기` 버튼이 붙고 터미널의 `gate resolve --take-over`와 같게 처리해요.
- **닫힌 게이트의 운영 봇 항목을 `bot item-cleanup`으로 정리해요.** 게이트가 어느 경로로 닫혔든 그 게이트가 쓴 항목을 `orca bot item done --force`로 닫고 결과를 기록해요. 열린 게이트가 함께 쓰는 항목은 남겨요. 채팅 안내 없이 질문만 단 항목은 `bot item-attach`로 게이트에 연결해요.
- **운영권을 넘겨받은 채팅이 `bot reattach` 한 번으로 항목과 질문을 다시 달아요.** 열린 게이트마다 이 채팅의 항목을 고르거나 새로 만들고 채널에 맞게 연결해 Needs you 질문을 다시 달아요. 질문을 단 뒤 옛 채팅 항목은 닫고 닫지 못한 항목은 `staleItems`로 알려요.
- **운영권 이전과 종료, 인계도 운영 채팅이 항목으로 묻고 사람 승인을 받아 해요.** `bot ops transfer`, `release`, `handoff`, `approval-policy`가 운영권 리비전을 담은 질문 재료를 주고 Orca 항목의 승인 답을 확인한 뒤 실행해요. 질문 뒤 운영권이 바뀌면 옛 답은 받지 않아요. 운영권 없는 채팅의 요청과 첫 등록은 지금처럼 거절하고 기본 승인 정책이 `signed`면 운영자 터미널로 넘겨요.
- **서명 정책 레포의 답 게이트도 항목에서 닫아요.** 처리 절차가 없는 게이트와 재개 게이트, 인터뷰 질문에 첫 줄은 답, 마지막 줄은 `서명 <승인자-ID> <base64>`로 답하면 받아요. 서명은 binding과 답 본문을 함께 묶어서 답을 바꾸면 맞지 않아요. `bot gate`가 선택지별 서명 문자열을 주고 `--answer`로 직접 쓴 답의 서명 문자열도 받을 수 있어요.
- **주문 없이 쓴 슬랙 게시도 기본 승인 정책으로 닫아요.** `defaultApprovalPolicy`가 `trusted-chat`이면 버튼으로, `signed`면 `gateApprovers`의 기본 키 `"*"` 아래 승인자의 서명 두 줄 답으로 닫아요.
- **서명 승인자가 없으면 항목 맥락 글에 등록 안내를 달아요.** `bot gate`가 `itemNotice`에 이유와 키 생성 명령, 공개키를 넣을 자리를 싣고 `bot reattach`는 질문 없이 그 안내만 단 항목을 `noticed`로 알려요.

### Security

- **봇 채팅은 서명 승인 정책을 채팅 승인으로 풀지 못해요.** `bot approval-policy`가 `signed`인 값을 `trusted-chat`으로 바꾸는 요청을 봇 채팅에서 거절해요. 푸는 쪽은 봇 채팅이 아닌 운영자 터미널에서 바꾸고 출력의 `changedBy`는 `terminal`이에요. 항목으로 받는 정책 변경은 `signed`로 조이는 것뿐이에요.

## [0.197.4] - 2026-12-19

### Changed

- **MCP 도구들이 IR JSON을 같은 로더로 읽으면서 0.197.0부터 달라졌는데 그때 안 적은 응답이 있어요.** 이번에 바꾼 코드는 없고 지금 동작을 테스트로 고정했어요.
  - prd의 `viewPath`와 research의 `irPath`에 절대 경로를 주면 `..`나 `//`, 끝의 `/`를 글자로 정리한 뒤에 읽어요. 예전에는 받은 그대로 열었어요. 상대 경로와 이미 정리된 절대 경로는 전과 같아요.
    - 있는 파일 뒤에 `/`를 붙이면 `VIEW_NOT_FOUND`, `IR_NOT_FOUND`로 끝나지 않고 그 파일을 읽어요.
    - 심볼릭 링크 폴더 뒤에 `..`가 오면 링크가 가리키는 쪽이 아니라 글자로 푼 경로에서 찾아요. 거기에 파일이 없으면 `VIEW_NOT_FOUND`, `IR_NOT_FOUND`예요.
    - 읽기 권한이 없는 파일은 전처럼 `VIEW_NOT_JSON`, `IR_NOT_JSON`이지만 문구의 경로가 정리된 꼴로 나와요.
  - architecture의 `irPath`가 없는 파일이거나 자기를 가리키는 링크, 중간에 파일이 낀 경로, 실행 권한 없는 폴더 안의 파일이면 `IR_READ_ERROR` 문구의 원인이 `open` 오류에서 `stat` 오류로 바뀌어요(`ENOENT: no such file or directory, stat '…'`). 코드는 전과 같은 `IR_READ_ERROR`예요. 0.197.0 항목에는 없는 파일만 적었어요.
  - 이름 있는 파이프(FIFO)처럼 일반 파일이 아닌 경로는 폴더와 똑같이 읽지 않고 끝나요. 예전에는 파이프 내용을 읽어서 검증했어요. architecture irPath는 `IR_READ_ERROR`, architecture tour의 `tour.data.json`은 `INVALID_INPUT`, research slug 저장본은 `IR_NOT_FOUND`예요. prd와 onboarding, research의 irPath는 예전에도 파이프를 읽지 않았어요.

### Fixed

- **evolve로 재실행한 뒤 재평가가 끝나도 `ges_status`가 재실행 중으로 보이던 문제를 고쳤어요(#346).** evolve_patch나 evolve_lateral_result 뒤 재평가가 성공해서 세션이 completed가 되면 `evolveStage`가 `re_executing`으로 남아 있었어요. 이제 평가가 끝나는 자리에서 `null`로 돌아가요.
  - 이벤트를 다시 읽어 세션을 만드는 방식이라 이미 저장된 세션도 다음 조회부터 `null`로 보여요.
  - `evolution.scoreProgression`과 `evolution.summary`에 마지막 세대의 평가 점수가 빠지던 것도 고쳤어요. 진화 이력은 패치 직전에만 쌓여서 패치 없이 끝난 세대가 안 보였어요. 이제 평가가 끝난 현재 세대를 끝에 붙여요. 패치한 뒤 재평가 전에는 붙이지 않아요.

## [0.197.3] - 2026-12-16

### Fixed

- **Evaluate의 계획 대비 구조 대조가 패키지 진입점 밖 내부 모듈에 만든 계획 이름을 안 생긴 공개 API로 세지 않아요.** 파일에 export로 있어도 진입점이 안 내보내면 구조 추출에 안 나와서 평가가 계속 끊겼어요.
  - 공개 API에서 못 찾은 이름이 있을 때만 세션 산출물 파일(태스크와 `fixTasks`의 `artifacts`)이 내보내는 이름을 읽어요. 산출물 밖 파일과 테스트 파일의 같은 이름은 인정하지 않고 `진입점#이름`으로 적은 계획에도 안 걸어요.
  - 찾은 이름과 파일은 판정의 `outsideEntrypoints`와 `structure-verdict` 줄에 남겨요. TS와 JS 파일만 봐요.

## [0.197.2] - 2026-12-16

### Fixed

- **Evaluate의 계획 대비 구조 대조가 `evolve_fix`로 낸 산출물과 계획한 심볼의 시그니처 타입을 계획한 것으로 봐요.** PR 여러 개로 낸 세션은 산출물이 비어서 남의 공개 API까지 계획에 없던 것으로 걸렸고 계획한 함수의 옵션 타입도 따로 걸렸어요.
  - `fixTasks[].artifacts`를 세션 산출물 경로에 합쳐요. `evolve_fix` 이벤트에서 다시 읽어서 이어 받은 세션도 같아요.
  - 계획한 함수나 타입의 매개변수, 반환 타입, 필드 타입에 이름이 나오는 export interface와 type alias는 안 세고 판정의 `signatureTypes`와 `structure-verdict` 줄에 이름을 남겨요. 함수나 값 export는 그대로 세요.
  - 계획에 없던 공개 API가 있을 때도 작업 트리의 공개 API를 한 번 더 추출해요(이 레포에서 0.4~0.6초).

## [0.197.1] - 2026-12-16

### Fixed

- **Evaluate의 계획 대비 구조 대조가 계획에 없던 공개 API를 세션 산출물 파일 안에서만 세요.** 실행 시작 커밋 뒤에 다른 세션의 PR이 머지되면 그 세션이 내놓은 공개 API까지 계획에 없던 공개 API로 걸렸어요.
  - 태스크가 산출물로 보고한 파일 밖 항목은 빼고 뺀 개수를 `structure-verdict` 줄과 판정의 `outsideArtifacts`에 남겨요.
  - 산출물이 없는 세션과 위치를 모르는 항목은 예전처럼 세요. 안 생긴 공개 API 판정은 그대로예요.
  - 구조 변경 요약 항목에 그 항목이 있는 파일 `path`를 선택 칸으로 더했어요.

## [0.197.0] - 2026-12-16

### Added

- **ts-public-api 추출기가 package.json exports의 와일드카드 항목을 따라가요.** `"./src/*"`로만 내보내는 core와 design-system, engine의 이름이 공개 API에 나와요.
  - 패턴에 맞는 소스 파일마다 진입점(`@gestalt/core/src/llm/llm-json.ts` 같은 것)을 하나씩 만들고 `pattern` 속성에 exports 키를 담아요.
  - Node 규칙대로 더 구체적인 키나 `null` 대상이 먼저 맞으면 그 파일은 빼요. 테스트와 목, 스토리 파일, 내보내는 이름이 없는 파일도 빼요. 대상에 `*`가 둘 이상인 항목은 지원하지 않아요.
  - 추출기 version을 5로 올렸어요. 커밋 시점 캐시는 새로 뽑고 기존 항목은 그대로라 adopt해 둔 스냅샷과 비교하면 추가로만 나와요.

### Changed

- **코드 그래프와 구조 추출기에 남아 있던 중복을 정리했어요.** 추출 결과와 그래프 출력은 그대로예요.
  - tsconfig paths와 package.json `imports`의 키 고르기(정확 일치 먼저, 그다음 `*` 앞 접두가 가장 긴 키)를 `ts-path-pattern.ts` 하나로 모았어요. 코드 그래프 해석기와 구조 추출기의 `pathAliasCandidates`가 같이 써요.
  - 구조 묶음의 괄호 깊이 루프를 `parsers.ts`의 `splitTopLevel`(꺾쇠 옵션)과 `bracketDepth`로 모았어요.
  - github-actions, workspace-deps, plugin-assets, mcp-tools, ts-public-api 추출기가 `StructureBuilder`로 항목과 관계를 만들어요.
  - TypeScript 플러그인이 노드 중복을 배열 탐색 대신 id 집합으로 확인해요.
- **LLM 응답 JSON 읽기와 git remote 주소 파싱, gh CLI 호출을 core 함수로 모았어요(#323).** 겉으로 바뀌는 동작은 없어요.
  - `readLlmJson`과 `readLlmJsonObject`는 `packages/core/src/llm/llm-json.ts`로 옮겼고 explain 심판과 코드 지식 요약도 이 함수로 응답을 읽어요.
  - remote 주소를 읽던 여섯 곳(`normalizeRemoteUrl`, `remoteMatches`, `githubSlugOf`, `parseGitHubRepo`, `resolveRemoteUrl`, `resolveGithubOwner`)은 `packages/core/src/utils/git-remote.ts`의 `parseGitRemote`, `githubRepoOf`, `resolveSshAlias` 위에서 돌아요. 자리마다 받던 주소 범위는 옵션으로 그대로 뒀어요.
  - `gh`를 직접 부르던 세 곳은 `packages/core/src/utils/gh.ts`의 `runGh`를 써요. 타임아웃, 출력 상한, stdio, `GH_PROMPT_DISABLED`는 자리마다 쓰던 값을 그대로 넘겨요.
- **레포 파일을 직접 걷던 여섯 곳을 core `walkFiles`로 모았어요(#330).**
  - `packages/core/src/utils/walk-files.ts`가 건너뛸 디렉토리를 내려가기 전에 자르고 루트 기준 posix 경로를 돌려줘요. 깊이 상한, 파일 수 상한, 파일 거르기, 디렉토리 심링크 따라가기, 읽기 실패 처리는 옵션으로 받아요.
  - 코드 구조 추출의 작업 트리 걷기, 아키텍처 투어의 파일 목록, 관련 레포 탐지, 플레이스홀더 풀이, 자기 오염 검사, 로컬 검색이 이 함수를 써요. 건너뛸 목록은 자리마다 그대로 두고 플레이스홀더 풀이와 자기 오염 검사가 같이 쓰던 목록만 한 곳으로 합쳤어요.
  - 재귀 `readdirSync`를 쓰던 세 곳(플레이스홀더 풀이, 자기 오염 검사, 로컬 검색)은 동작이 조금 바뀌었어요. 예전처럼 디렉토리 심링크 안까지 내려가지만 지나온 디렉토리를 다시 가리키는 심링크는 따라가지 않아서 링크끼리 서로 가리켜도 같은 파일이 여러 번 나오지 않아요. node_modules 같은 건너뛸 디렉토리는 안을 읽지 않고 건너뛰어요.
  - 자기 오염 검사가 찾은 룰북 목록은 경로순으로 정렬해서 돌려줘요.
- **scripts 아래 겹치던 코드를 공용 라이브러리로 모았어요.** 동작은 그대로이고 아래 두 자리만 달라져요.
  - 래칫 검사 넷(verify:silent-catch, verify:lint-hygiene, verify:design-tokens, verify:design-hardcode)이 기준 ref를 `scripts/lib/allowlist-ratchet.ts`의 `baselineRef` 하나로 정해요. PR CI에서는 세 검사도 verify:design-hardcode처럼 `GITHUB_BASE_REF`의 브랜치와 비교해요.
  - 진입점 판정과 생성물 `--check` 분기는 `scripts/lib/cli-entry.ts`, 훅 런처의 켜고 끄는 필터와 입력 읽기는 `scripts/lib/hook-common.sh`, npx bin 해석은 `scripts/lib/resolve-bin.sh`가 맡아요. code-graph 훅의 `GESTALT_CODE_GRAPH_HOOKS`는 webfetch 캐시처럼 공백과 대소문자를 따지지 않아요.
- **interview와 execute 세션 코드에서 따로 적던 값을 한 곳으로 모았어요.** 동작은 그대로예요.
  - 인터뷰 흐름이 이벤트를 쓰고 읽을 때 `'interview'`를 직접 적지 않고 `INTERVIEW_AGGREGATE_TYPE`을 써요.
  - 실행 세션을 새로 만들 때와 이벤트로 다시 복원할 때 초기 세션 객체를 `createInitialExecuteSession` 하나로 만들어요. 새로 만든 세션의 `createdAt`과 `updatedAt`은 같은 시각이에요.
- **응답 헤더 CSP와 남은 HTML 뼈대도 design-system 빌더로 만들어요.** 영상 요약(`DIGEST_CSP`), 컨덕터, 로컬 PR, peer 서버의 헤더 CSP를 `buildCsp`와 `cspNonce`로 조립해요. peer 뷰어, 로컬 PR 웹, 컨덕터 결과 화면(서버와 파일), 코드 그래프와 진화 화면, research 리포트, 영상 요약 리포트, 시각 시스템 문서 사이트는 `htmlDocument`로 뼈대를 찍어요.
  - 헤더 CSP 네 곳은 지시문 순서와 해시 순서까지 이전 문자열과 같아요. 넓힌 지시문은 없고 코드 그래프 화면에는 전처럼 CSP를 안 실어요.
  - research와 영상 요약 리포트는 렌더 결과가 이전과 바이트 단위로 같아요.
  - peer 뷰어, 로컬 PR 웹, 컨덕터 결과 화면은 테마 부트 스크립트가 style 앞으로 옮겨졌어요. 여전히 head 안이라 첫 화면 전에 돌아요.
  - 컨덕터 결과 파일은 CSP meta가 viewport meta 앞으로 옮겨졌어요.
  - 로컬 PR 웹과 코드 그래프, 진화 화면은 doctype과 charset이 소문자로 바뀌고 viewport의 `initial-scale=1.0`이 `1`로 바뀌었어요. 문서 사이트는 viewport 쉼표 뒤에 공백이 붙고 color-scheme meta가 title 뒤로 옮겨졌어요. 진화 화면 title의 세션 id는 이스케이프해서 넣어요.
  - `htmlDocument`에 `viewport` 옵션을 더했어요. 영상 요약 리포트가 `viewport-fit=cover`를 이 옵션으로 넘겨요.
- **HTML 문서 뼈대와 meta CSP를 design-system 한 곳에서 만들어요.** `ui/csp.ts`(`sha256Base64`, `cspHash`, `cspHashes`, `cspNonce`, `buildCsp`, `cspMeta`)와 `ui/document.ts`(`htmlDocument`)를 새로 두고 architecture, onboarding, PRD 뷰어, 요약 보관함, blick, explain-view, 합친 뷰어 페이지, 컨덕터 스냅샷이 이걸 써요. 화면마다 따로 두던 sha256 해시 계산과 정책 문자열 조립을 걷어 냈어요.
  - 정책의 지시문과 출처는 그대로예요. 넓힌 지시문은 없어요.
  - `htmlDocument`로 뼈대를 찍는 화면은 CSP meta가 charset 바로 뒤(explain-view는 generator meta 바로 뒤)에 와요. blick, explain-view, 합친 뷰어, PRD 뷰어는 viewport meta와 순서가 바뀌었어요. 컨덕터 스냅샷은 전처럼 viewport 뒤예요.
  - PRD 뷰어와 요약 보관함은 뼈대 태그 사이 줄바꿈이 빠졌고 요약 보관함의 viewport content는 쉼표 뒤에 공백이 붙었어요(`width=device-width, initial-scale=1`). 브라우저가 그리는 화면은 같아요.
  - 응답 헤더로 내는 CSP는 보관함(`LIBRARY_CSP`)만 옮겼어요. 영상 요약(`DIGEST_CSP`)과 컨덕터, 로컬 PR, peer 서버의 헤더 CSP는 아직 직접 조립해요.
  - onboarding의 head 스크립트는 viewport meta 앞에서 viewport와 title 뒤로 옮겼어요. 여전히 head 안이라 첫 화면 전에 돌아요.
- **MCP 도구들이 IR JSON 파일을 같은 로더로 읽어요.** prd, onboarding, research, architecture, architecture tour가 파일마다 따로 하던 경로 풀기와 파일 검사, 크기 검사, JSON 파싱을 `src/mcp/tools/ir-file.ts`의 `readIrJson` 하나로 해요. 에러 code와 문구는 도구마다 전과 같아요. repoRoot 밖 경로는 전처럼 onboarding만 막아요.
  - research를 slug로 부르면 저장본도 irPath처럼 파일인지 봐요. 저장본 자리가 폴더면 `IR_NOT_FOUND`로 끝나요. 예전에는 폴더를 그대로 읽으려다 `IR_NOT_JSON`이 났어요. 5MB 상한은 전처럼 irPath에만 걸어요. render가 들여쓰기로 저장해서 저장본은 입력보다 커질 수 있어요.
  - architecture irPath가 폴더면 전처럼 `IR_READ_ERROR`지만 메시지 끝 원인이 `EISDIR` 대신 "파일이 아니다"로 나와요. 없는 파일은 원인 문구가 `open` 대신 `stat` 오류로 나와요. 크기 상한은 여전히 없어요.
  - architecture tour에 `tourDescriptions`를 줬는데 `tour.data.json` 자리가 폴더면 전처럼 `INVALID_INPUT`이지만 원인이 `EISDIR` 대신 "파일이 아니다"로 나와요. 깨진 JSON은 전처럼 파서 에러가 그대로 붙어요.
- **MCP 도구들이 실패 응답을 같은 헬퍼로 만들어요.** 응답 꼴과 에러 code, 문구는 그대로예요.
  - passthrough 도구 일곱 개(prd, onboarding, digest, architecture, research, architecture tour, blick 투영)가 파일마다 따로 두던 `fail`과 실패 타입을 `src/mcp/tools/tool-failure.ts` 하나로 써요. blick 투영만 `errors` 배열 없이 `code`와 `message`를 바로 싣는 꼴도 그대로예요. digest처럼 같은 code로 메시지를 여러 개 싣는 자리는 `failEach`를 써요.
  - `formatError` 세 벌을 하나로 합쳤어요. 도구 열 개(peer, review, benchmark, agent, sync-kb, search-kb, generate-kb, pr, spec, execute)가 손으로 쓰던 `{ error }` 문자열도 같은 함수로 만들어요. 들여쓰기와 `error` 뒤에 붙는 칸의 순서는 자리마다 전과 같아요.
- **스킬과 리뷰어 문서에 따로 적던 공통 절차를 공유 문서로 옮겼어요(#329).** 리뷰어 여덟 개의 맥락 활용 규칙은 `review-context.md`로, pr, review, review-reply, ship의 로컬 PR을 골라내는 절차는 `local-pr-lookup.md`로, slack-send, jira-create, presentation의 승인 규칙은 `approval-gate.md`로 모았어요. 아래 두 가지 말고는 스킬 동작이 그대로예요.
  - pr 스킬만 `gestalt pr list --json`으로 적혀 있던 조회 명령을 도움말 꼴인 `gestalt pr --json list`로 맞췄어요. 두 꼴 모두 같은 결과를 내요.
  - ship은 리베이스나 amend로 이력에서 떨어진 로컬 PR이 이 브랜치에서 만든 PR이면 head를 지금 HEAD로 맞춰 이어 써요. 멈추지 않고 한 줄로 알리고 완료 메시지에도 같은 줄을 실어요. 다른 브랜치의 PR로 보이면 말없이 빼고 어느 브랜치 것인지 못 가리면 멈춰서 물어요. 거기서 새로 만들기를 고르면 옛 PR을 `gestalt pr close`로 종료해요.
- **viewer에 남아 있던 중복을 정리했어요.** 화면과 저장 파일 내용은 그대로예요.
  - 영상 요약과 PRD, 온보딩, 리서치 저장소가 `shared/slug-store.ts`의 `SlugDirStore`를 같이 써요. slug 규칙은 `shared/slug.ts` 하나로 모았고 `digest/schema-base`의 `SLUG_PATTERN`은 다시 내보내요.
  - 윤문 되돌려 넣기의 공통 검사(같은 경로 두 번, 모르는 경로, 원문이 바뀜, 빈 글, 표시 불일치)를 `shared/prose.ts`로 옮겼어요. 리서치는 digest를 import하지 않아요.
  - 영상 요약과 PRD lint의 이슈 타입을 `shared/lint-issue.ts`의 `LintIssue` 하나로 모았어요. 옛 이름은 별칭으로 남겼어요.
  - 글자 폭 어림을 design-system `visual/text-width.ts`로, 소수 둘째 자리 반올림을 `visual/round.ts`로 모았어요. 부르는 쪽이 계수를 넘겨서 폭 값은 그대로예요.
  - 리서치 저장소가 상대 경로로 받은 repoRoot를 절대 경로로 풀어서 써요.

### Fixed

- **정규식 언어 플러그인 다섯 개(java, kotlin, go, python, objc)가 선언을 놓치거나 잘못 잇던 자리를 고쳤어요.** 파서 버전을 3으로 올려서 다음 빌드 때 저장소 전체를 한 번 다시 인덱싱해요. TS 인터페이스 CONTAINS 엣지로 버전 2에서 이미 다시 인덱싱한 저장소도 한 번 더 인덱싱해요. 그 뒤로 해당 언어 파일의 노드와 엣지가 바뀔 수 있어요.
  - java는 `//` 줄과 `/* */` 구간 안에 주석 처리한 메서드를 더 이상 노드로 만들지 않아요. 문자열과 문자 리터럴, 여러 줄 텍스트 블록(`"""`) 안의 `//`, `/*`(`"image/*"` 같은)는 주석으로 보지 않아요.
  - kotlin은 `fun <T> name(` 꼴 함수를 잡고 `data class X(...) : Base(...)`처럼 주 생성자 뒤에 온 상위 타입도 INHERITS로 이어요. `<T : Comparable<T>>`나 `(f: (Int) -> Unit)`처럼 한 단계 중첩한 꺾쇠와 괄호까지 읽어요. 점 없는 `import Foo`도 엣지로 남겨요.
  - go는 `alias "path"`, `_ "path"`, `. "path"`처럼 별칭이 붙은 import와 들여쓴 `func` 선언을 잡아요.
  - python은 중첩 클래스를 파일 대신 바깥 클래스 아래에 두고 클래스 안 메서드는 들여쓰기 칸 수와 상관없이 잡아요. 4칸 들여쓴 `def`는 함수 안쪽이어도 전처럼 잡고 메서드 안 함수처럼 더 깊은 중첩 함수는 건너뛰어요. 여러 줄 문자열은 구분자(`"""`, `'''`)를 맞춰 따라가고 괄호나 역슬래시로 앞 줄에서 이어지는 줄은 들여쓰기가 얕아도 스코프를 닫지 않아요(여러 줄 시그니처와 반환 타입, 함수 본문의 여러 줄 식).
  - objc는 `@interface`와 `@implementation`에 같이 나온 메서드를 노드 하나로 남겨요.
- **KB 문서에 파일에 든 선언 목록이 안 나오고 앞 20줄만 나오던 문제를 고쳤어요.** `ges_generate_kb`가 파일 경로를 함수 id처럼 조회해서 결과가 늘 비어 있었어요. 이제 파일 노드에서 CONTAINS를 따라 닿는 함수, 클래스, 타입을 `### Functions` 같은 절로 적어요. Java와 Objective-C처럼 메서드를 클래스 밑에 붙이는 언어도 메서드까지 나와요. `CodeGraphEngine.fileDeclarations`가 새로 생겼어요. TS 인터페이스와 타입 별칭은 파일에 CONTAINS로 안 붙어 있어서 이번에 이었어요. 이미 만든 그래프는 다음 빌드나 KB 생성 때 한 번 전부 다시 파싱해요.
- **로컬 임베딩을 동시에 부르면 모델을 두 번 받던 문제를 고쳤어요.** `LocalEmbeddingProvider`가 로딩 중인 Promise를 들고 있다가 같이 기다리게 했고 로딩이 실패하면 다음 호출에서 다시 받아요.
- **explain-view에서만 저장된 테마가 안 먹던 문제를 고쳤어요.** 다른 화면처럼 head에 테마 부트 스크립트를 싣고 CSP `script-src`에 그 해시를 더했어요.
- **Evaluate의 계획 대비 구조 대조가 계획한 공개 API를 작업 트리에서 찾아요.** 세션 PR이 머지된 뒤 미뤄 둔 evaluate를 돌리면 실행 시작 커밋에 계획한 이름이 이미 들어가 있어서 그 이름이 코드에 다 있어도 "계획했는데 안 생긴 공개 API"로 걸렸어요.
  - 새로 생긴 항목에서 계획 이름을 못 찾았을 때만 작업 트리의 공개 API 항목을 한 번 더 추출해서 찾아봐요. 다 찾으면 추출을 더 안 돌려요.
  - 계획에 없던 공개 API는 지금처럼 실행 시작 커밋 이후 새로 생긴 항목으로만 봐요.
  - `ExecuteCodeGraph` 포트에 한 시점의 항목을 돌려주는 `structureItemsAt`을 더했어요.
- **Evaluate의 계획 대비 구조 대조가 심볼 이름만 적은 계획을 맞춰요.** ts-public-api 항목 이름이 `진입점#심볼` 꼴이라 계획에 `readLlmJson`처럼 이름만 적으면 늘 "계획했는데 안 생긴 공개 API"로 걸렸어요.
  - 계획 이름에 `#`이 없으면 항목 이름의 `#` 뒤 심볼 이름과도 맞춰요. `#`이 있으면 지금처럼 전체 이름으로만 맞춰요.
  - 같은 심볼 이름이 여러 진입점에서 나오면 이름 하나로 다 맞아요. 하나만 지정하려면 전체 이름을 적어요.
  - 심볼을 거느린 진입점 항목(`ts-entry`, `api-entry`)은 계획과 대조하지 않아요. 거느렸는지는 `진입점#`으로 시작하는 새 심볼로 보고 `#utils` 같은 tsconfig 별칭 진입점도 똑같이 봐요. 심볼이 하나도 없는 새 진입점은 그대로 대조해요.
  - 계획한 심볼의 필드와 멤버는 계획한 것으로 보고 계획에 없던 심볼은 그 필드까지 늘어놓지 않고 심볼 한 줄만 적어요.
  - 이름만 적어도 맞는 건 TS와 mcp, Go예요. Rust는 `a::B`, C#은 `Ns.Cls`까지 적어야 맞고 Swift 오버로드는 전체 이름을 적어요. 괄호와 대괄호, 꺾쇠 안의 `.`는 멤버 경계로 안 봐서 오버로드와 인덱서, 제네릭 메서드도 타입 한 줄로 모아요. C# 변환 연산자는 `.operator`에서 끊고 Swift 점 연산자는 점 두 개가 이어지는 첫 점에서 끊어요.
  - TS에서 식별자가 아닌 이름으로 내보낸 항목(`export { x as "foo-bar" }`)은 전체 이름을 적었을 때만 맞춰요. 진입점 이름만 적은 계획으로는 안 덮여요.

## [0.196.0] - 2026-12-14

### Added

- **normal 모드 인터뷰와 스펙에도 passthrough에만 있던 기능을 붙였어요.** API 키를 넣고 client를 `both`로 둔 normal 모드에서 빠져 있던 것들이에요.
  - `ges_interview`의 `compress`를 쓸 수 있어요. `compressedSummary`를 넘기면 그대로 남기고 생략하면 서버가 LLM으로 요약해요. 압축할 차례가 되면 `respond` 응답에 `needsCompression`이 붙어요.
  - `start`가 프로젝트 메모리의 지난 스펙을 첫 질문 프롬프트에 붙이고 응답에 `memoryInjected`와 `priorContext`를 실어요.
  - `ges_generate_spec`이 `text`와 `template`을 받아 인터뷰 없이 스펙을 만들어요. 프롬프트는 passthrough 텍스트 경로와 같아요.
  - 만든 스펙을 `.gestalt/memory.json`에 남겨요. CLI `gestalt spec`도 같이 남겨요.
- **`ges_status` 응답 필드를 두 모드의 상위 집합으로 맞췄어요.** passthrough 인터뷰 상세에 `summary`, `forcedComplete`, `contradictions`, `rounds`가 붙고 목록에 `hasContradictions`가 붙어요. 실행 세션 목록은 두 모드 모두 `summary`, `currentStep`, `hasPlan`, `evaluateStage`, `evolveStage`, `lateralPersonas`, `updatedAt`을 실어요.
  - spec 스킬이 `ges_status({ sessionId })`에서 읽는 `forcedComplete`가 passthrough에서 빠져 있던 것도 이걸로 채워졌어요.

### Changed

- **정규식 언어 플러그인 일곱 개(go, java, kotlin, swift, rust, python, objc)가 노드와 엣지 만드는 코드를 같이 써요.** 코드 그래프에 들어가는 노드와 엣지는 전과 같아요.
- **objc 플러그인이 큰 파일을 더 빨리 읽어요.** 클래스를 찾을 때 노드 목록을 처음부터 훑지 않게 바꿔서 10만 줄 파일을 읽는 시간이 963ms에서 44ms로 줄었어요.
- **execute와 interview 세션 코드의 겹치는 부분을 한 벌로 모았어요.** 동작은 그대로예요.
  - 다음에 돌릴 태스크를 고르는 반복문을 실행 단계와 재실행 단계가 같은 함수로 써요. 끝난 것으로 칠 상태는 단계마다 달라서 지금처럼 호출하는 쪽이 정해요.
  - 태스크 결과를 세션에 반영하는 코드를 라이브 세션과 이벤트 replay가 같이 써요. 재시작 뒤 복원한 세션의 `completedTaskIds`와 `nextTaskIds`가 라이브와 같은지 테스트로 확인해요.
  - 인터뷰와 실행 세션 매니저가 이벤트 수로 캐시를 무효화하고 TTL로 정리하는 코드를 core의 공용 클래스 하나로 써요.
  - lateral 프롬프트와 evolve 프롬프트가 스펙과 평가 결과를 서술하는 함수를 같이 써요. 프롬프트 문자열은 그대로예요.
- **`ges_status` 실행 세션 상세에 `taskCounts`가 생겼어요.** 두 모드 모두 `{ total, completed, failed, pending }`을 실어요. `taskProgress`는 원래 꼴 그대로라 normal은 `"완료/전체"` 문자열, passthrough는 객체예요.
- **normal과 passthrough가 인터뷰 흐름과 스펙 저장을 같은 코드로 돌아요.** LLM을 부르는 자리(질문 생성, 해상도 채점, 스펙 추출)만 모드별로 갈리고 세션 시작, 원칙 선택, 라운드 기록, 압축, 스펙 검증과 저장은 한 벌이에요. passthrough의 채점 방식(직전 라운드 범위로만 다시 채점하고 근거 없는 ready 점수를 거부하기)은 그대로예요.
- **스펙과 압축 요약을 호출한 쪽 레포의 프로젝트 메모리에 남겨요.** 두 모드 모두 `ges_generate_spec`과 `ges_interview` `compress`가 넘겨받은 `cwd`의 `.gestalt/memory.json`에 기록해요. 전에는 MCP 서버 프로세스가 떠 있는 디렉토리에 남았어요. `cwd`를 안 넘기면 전처럼 서버 디렉토리를 써요.
- **로컬 서버와 git 호출을 core 함수로 모았어요.** 동작은 그대로이고 같은 코드를 여러 벌 고칠 일이 줄었어요.
  - 로컬 PR 웹, 아키텍처 라이브, digest 뷰어, peer 뷰어가 core `local-server.ts`의 서버 골격(`createLocalServer`, `isLocalHost`, `isLocalOrigin`, `safeDecode`, `listenLocalInRange`, `readLocalJsonBody`, `sendRewrittenHtmlFile`)을 써요. 포트와 CSP, Host 검사, Origin 검사, 쿠키 토큰은 서버마다 그대로예요.
  - 로컬 PR 웹의 모든 응답에 공용 보안 헤더(`nosniff`, `X-Frame-Options: DENY` 등)가 붙어요.
  - git을 직접 부르던 30개 파일이 core `runGit`, `tryGit`, `spawnGit`을 써요. `maxBuffer`를 따로 안 주던 호출은 출력 상한이 Node 기본값 1MB에서 64MB로 올라가요. 호출마다 따로 준 상한은 그대로예요. stdio를 안 주던 호출은 git의 stderr를 터미널에 흘리지 않고 에러에만 실어요.

## [0.195.0] - 2026-12-13

### Added

- **처리 절차가 없는 게이트도 운영 봇 채팅의 Orca 항목 답으로 닫아요.** `bot gate`가 `no-procedure` 게이트를 읽어 `item-answer` 채널과 선택지(사유의 `(1)`, `(2)` 항목이나 `처리했어요`)를 줘요. `bot item-decide`는 답 본문을 `gate resolve --answer`와 같은 길로 워커에 전해요.
  - 승인 규칙은 그대로 두고 따로 둔 목록(`BOT_ANSWER_GATE_TYPES`)으로 다뤄요. 서명 정책 레포와 정책 파일을 못 읽은 경우는 운영자 터미널로 보내요. `<ID> 승인해줘` 채팅 문구는 받지 않아요.
  - 봇이 못 닫는 게이트의 거절 문장이 승인을 받아 닫는 넷과 항목 답으로 닫는 처리 절차 없는 게이트를 나눠 알려요. 처리 절차가 없는 게이트를 `chat-offer`나 `bot decide`로 부르면 항목 답 경로를, 서명 정책 레포나 정책 파일을 못 읽은 경우는 터미널 명령을 줘요.
  - 거절 버튼이나 첫 줄 `거절`, `rejected` 한 단어로 거절해도 닫혀요. 효과는 `gate resolve --reject`와 같아서 워커 없는 주문은 취소되고 `plan-child-failed`면 같은 계획의 부모와 안 뜬 형제도 같이 취소돼요. 취소가 생기면 `bot gate`가 결과 한 줄(`rejectOutcome`)을 질문 재료와 거절 버튼 글에 실어 누르기 전에 보여 줘요. 둘째 줄부터 쓴 거절 이유는 워커와 기록에 남아요.

### Changed

- **처리 절차가 없는 게이트를 답과 함께 닫으면 워커가 답을 먼저 따라요.** `gate resolve --approve --answer`로 닫아도 워커 메시지가 "사람이 답했어요. 사람의 답: …"으로 시작하고 기본 지시보다 답을 먼저 따르라고 적어요. 답 없이 닫으면 이어서 진행하라는 문장만 가요.
- **패키지마다 따로 있던 작은 유틸을 core로 모았어요.** 부르는 쪽에서 보이는 동작은 그대로예요.
  - HTML escape와 `<script>` 안 JSON 이스케이프는 core `utils/html-escape.ts`를 써요.
  - 원자적 파일 쓰기는 core `writeTextAtomic`과 옵션(`mode`, `dirMode`, `hiddenTmp`, `indent`, `trailingNewline`)을 더한 `writeJsonAtomic`을 써요.
  - 원자적 쓰기가 실패하면 임시 파일을 지워요. CLI `memory-merge`는 임시 이름에 pid와 uuid가 붙고 부모 디렉토리를 먼저 만들어요.
  - SQLite를 불러오는 함수와 쓰기 전에 거는 pragma는 core `core/sqlite.ts`, catch로 받은 값에서 메시지를 꺼내는 일은 core `errorMessage`를 써요.
  - 프로세스가 살아 있는지 보는 함수와 동기 sleep은 core `core/process.ts`, 브라우저를 여는 함수는 core `utils/open-browser.ts`를 써요.
  - 코사인 유사도는 core `llm/vector.ts`에 두 벌로 뒀어요. 길이가 다르면 0을 돌려주는 `cosineSimilarity`와 짧은 쪽까지만 비교하는 `cosineSimilarityTruncated`예요.

## [0.194.1] - 2026-12-13

### Fixed

- **따로 나간 0.194.0과 0.193.1을 한 버전으로 합쳤어요.** 두 버전이 몇 분 차이로 각자 publish돼서 npm 0.194.0에는 0.193.1의 컨덕터 채팅 승인 수정(#315)이 빠졌고 latest는 버전 번호가 더 낮은 0.193.1을 가리켰어요. 0.193.1은 #314 위에서 잘랐지만 CHANGELOG 항목에는 #314 정리 중 provider 삭제만 적혀 있었어요.
  - 0.194.1에는 #314 정리(어투 검사 절차 공유 문서, rule-writer 헬퍼 통합, vitest 설정 팩토리, graph-viz 보안 헤더, provider 삭제)와 #315의 Needs you 항목 승인 수정이 둘 다 들어 있어요.
  - dist-tag를 손으로 옮기지 않고 병합된 main으로 새 패치를 내서 latest를 넘겼어요.

## [0.194.0] - 2026-12-13

### Changed

- **스킬 여러 곳에 거의 같게 적혀 있던 어투 검사 절차를 공유 문서로 옮겼어요.** jira-create, slack-send, presentation, pr, local-pr, review(세 곳), review-loop의 공통 부분을 `_shared/humanize-scan.md` 한 곳으로 모았어요.
  - 파일 쓰기 도구로 쓰라는 규칙, 종료 코드 뜻, register, 정리, gestalt를 못 부를 때의 처리는 공유 문서에 적었어요. 각 스킬에는 포인터와 register, scanTmp 위치, 재시도 대상, exit 12 처리처럼 스킬마다 다른 값만 남겼어요.
- **rule-writer의 옛 규칙 함수를 지우고 AGENTS.md 헬퍼를 한 벌로 합쳤어요.** `writeGestaltRule`, `updateGestaltRule`, `deleteGestaltRule`은 테스트만 불렀고 실제 경로는 `formatRuleContent`와 `IHostAdapter`예요. 세 함수와 그 테스트를 지웠어요.
  - host-adapter가 글자까지 같게 따로 들고 있던 AGENTS.md 구간 헬퍼와 규칙 파일 경로는 engine의 rule-writer가 export하고 host-adapter가 가져다 써요.
- **패키지 vitest 설정을 공통 팩토리 하나로 모았어요.** `packages/*/vitest.config.ts` 여덟 개가 바이트까지 같아서 루트 `vitest.package.ts`의 `definePackageConfig()`로 옮겼고 패키지 설정은 그걸 부르기만 해요.
  - Nx `testConfig` 입력에 새 파일을 넣었어요. 패키지별 `vitest list` 개수는 바꾸기 전과 같아요.

### Removed

- **코드 그래프의 안 쓰는 요약 provider 세 개를 지웠어요.** `providers/`의 Anthropic, OpenAI, Gemini 구현은 어디서도 만들지 않았어요. `SummaryProvider` 인터페이스와 엔진의 `summaryProvider` 옵션은 그대로예요.

### Security

- **graph-viz 서버와 화면을 다른 로컬 뷰어와 같은 방식으로 막았어요.** `/api/graph`의 `Access-Control-Allow-Origin: *`를 지우고 Host와 Sec-Fetch-Site 검사, nosniff 같은 보안 헤더, 핸들러 예외 처리를 붙였어요.
  - 노드 `doc`에 `</script>`가 있으면 인라인 스크립트가 끊기던 문제를 core의 `jsonForScript`로 막았어요.
  - Ctrl+C로 끌 때 서버 close가 실패해도 프로세스가 끝나요.

## [0.193.1] - 2026-12-13

### Removed

- **코드 그래프의 안 쓰는 요약 provider 세 개를 지웠어요.** `providers/`의 Anthropic, OpenAI, Gemini 구현은 어디서도 만들지 않았어요. `SummaryProvider` 인터페이스와 엔진의 `summaryProvider` 옵션은 그대로예요.

### Fixed

- **운영 봇 채팅이 게이트마다 Needs you 항목을 만들어 승인을 받아요.** 머지 승인, 파일 중첩, 리뷰 수동 전환, 배포 요청이 열리면 컨덕터 스킬이 `orca bot item add`로 항목을 만들거나 이미 연결된 항목을 다시 쓰고 `chat-offer --item`으로 연결한 뒤 `orca bot item set --status needs-you`로 binding을 실은 질문을 달아요. 전에는 이 단계가 없어 운영자에게 채팅 문구만 안내했어요.
  - `trusted-chat` 안내 문구가 Needs you 버튼과 한 줄 답을 먼저 알리고 `<ID> 승인해줘` 채팅 문구는 대체 경로로 뒤에 둬요.
  - `chat-offer`를 항목 없이 부르면 출력의 `itemHint`가 항목을 만들어 `--refresh --item`으로 연결하라고 알려요.
  - 새 운영 채팅으로 인계한 뒤에는 열린 게이트마다 새 채팅의 항목을 만들어 다시 연결하고 질문을 다시 달아요.

### Security

- **graph-viz 서버와 화면을 다른 로컬 뷰어와 같은 방식으로 막았어요.** `/api/graph`의 `Access-Control-Allow-Origin: *`를 지우고 Host와 Sec-Fetch-Site 검사, nosniff 같은 보안 헤더, 핸들러 예외 처리를 붙였어요.
  - 노드 `doc`에 `</script>`가 있으면 인라인 스크립트가 끊기던 문제를 core의 `jsonForScript`로 막았어요.
  - Ctrl+C로 끌 때 서버 close가 실패해도 프로세스가 끝나요.

## [0.193.0] - 2026-12-13

### Added

- **디자인 시스템에 아이소메트릭 장면(`iso-scene`)을 더했어요.** 노드와 연결을 2:1 아이소메트릭으로 그리고 굵은 잉크 외곽의 `dts`, 둥근 면과 안쪽 패널의 `wks` 두 스타일을 그려요. 색은 테마 토큰만 써서 밝은 테마와 어두운 테마에서 같은 코드로 돌아요.
  - 도형 프리셋은 box, slab, cylinder, hex, figure, tower, rack, building, ghost이고 연결 라벨과 흐르는 토큰(봉투, 봉인, 열쇠), 이름표, 지표 카드, 안쪽 패널, 상태(on, warn, pwned, shield, lock)를 단계에 맞춰 바꿔요.
  - 렌더러와 lint가 같은 배치 계산을 써서 없는 노드를 가리키는 연결, 겹치는 노드, 함께 보이는 라벨 겹침을 그리기 전에 잡아요. 관계 그래프 데이터는 `isoFromNodeGraph`로 옮겨요.
  - 카탈로그에 `iso-scene`과 단계 넘기기 조합 `combo-iso-steps`를 올렸고 문서 사이트에서 두 스타일을 함께 보여줘요.
  - 연결 위 토큰이 흐르는 주기로 MotionId `motion-ambient`(3200ms)를 더했어요. 움직임을 줄인 환경에서는 흐르지 않고 상태만 보여요.
- **온보딩 화면에서 입체 장면 그림(`iso-scene`)을 고를 수 있어요.** 노드 그래프 데이터를 그대로 받고 노드마다 도형(`shape`)과 아이콘(`glyph`)을 더 적어 서버, DB, 사람을 모양으로 구분해요.
  - 좌표를 입체 칸으로 반올림해 노드가 바닥에서 겹치면 `ISO_SCENE_OVERLAP` 오류, 라벨이 겹치면 `ISO_SCENE_LABEL_OVERLAP` 경고로 알려요.

## [0.192.0] - 2026-12-12

### Changed

- **mock이 실제 계약과 어긋난 자리는 test-reviewer만 봐요.** correctness-reviewer와 test-reviewer가 같은 PR에서 같은 mock 줄에 같은 의견을 두 번 달던 문구를 나눴어요.
  - test-reviewer는 mock을 정의한 테스트 줄에 내요. 프로덕션 코드도 같은 틀린 모양을 가정하고 있으면 correctness-reviewer가 프로덕션 줄에 내고 test-reviewer는 따로 내지 않아요.
  - correctness-reviewer의 계약 항목은 프로덕션 코드끼리나 외부 API와의 타입, 필드, 옵셔널만 봐요.

### Fixed

- **review-loop와 ship이 2라운드부터 기획서를 review에 안 넘기던 문제를 고쳤어요.** 라운드마다 review 0단계 3번에 직전 라운드 요약만 실어서 `spec-alignment-reviewer`가 2라운드부터 기획서 없이 빠지거나 티켓만 보고 돌았어요.
  - 호출 문장에서 받은 티켓 키, 기획서 경로나 링크, 백엔드 PR 주소를 상태 자리의 `spec-sources`에 남기고 라운드마다 3번 답에 `기획 자료:` 줄로 다시 실어요. PR 본문이나 커밋 메시지에서 찾은 링크는 넣지 않아요.
  - 재개로 들어왔는데 기록이 없으면 묻지 않고 review가 직전 라운드에 남긴 `spec-version.json`의 `planSource`를 이어 써요. 그것도 없으면 티켓만으로 대조한다고 한 줄 알려요.

## [0.191.0] - 2026-12-12

### Added

- **문서 사이트에 랜딩 쇼케이스 페이지를 더했어요.** 디자인 시스템 토큰과 ui 조각, 공통 시각화 렌더러만으로 히어로와 다섯 원리, 파이프라인, 시각화, 토큰, FAQ를 제품 랜딩처럼 한 장에 그려요.
  - 색은 사이트 테마 선택기를 그대로 따르고 페이지 안 배경 버튼도 같은 선택기를 불러요. 시각화 칸의 숫자는 빌드할 때 테마별 대비를 검사하고 카탈로그를 읽어서 뽑은 값이에요. 지어낸 숫자에는 예시라고 적었어요.
- **리뷰어 세 개를 더했어요.** 지난 30일 외부 리뷰에서 기존 리뷰어 범위 밖으로 빠진 의견이 67%였고 그중 로직, 상태 수명, 비동기 순서, API 계약이 148건이었어요.
  - `correctness-reviewer`는 프로덕션 코드가 의도대로 도는지만 봐요. 분기와 경계값, 언마운트 뒤 남는 전역 상태, 늦은 응답과 중복 요청, 재시도와 실패 콜백, 호출자와 피호출자의 계약이 대상이에요. 정규식이나 검증기가 바뀌면 반례를 종류별 표로 한 번에 꺼내요.
  - `test-reviewer`는 테스트가 동작을 실제로 지키는지 봐요. 가드를 지워도 통과하는 테스트, 약한 단언, 바뀐 분기에 없는 테스트, 실제와 어긋난 mock을 잡고 재리뷰에서는 수정 커밋이 더한 테스트를 먼저 봐요. `comment-reviewer`의 CM-8과는 주석의 단언이 출발점인지로 나눠요.
  - `spec-alignment-reviewer`는 diff를 지라 티켓 AC, 기획서 최신본, 연관 백엔드 PR과 맞대요. review 스킬 1.65단계가 자료를 모아 프롬프트에 싣고 자료가 하나도 없으면 띄우지 않아요. 리포트에 완료 조건 대조 절이 붙어요. 외부 텍스트를 받는 리뷰어라 도구를 Read, Grep, Glob으로 좁혔고 셸이 없어요. 메인이 대상 head를 임시 워크트리로 떼어 내 심볼릭 링크를 지운 뒤 그 경로만 읽게 하고 리뷰가 끝나면 지워요. 세션이 중간에 죽어 남은 워크트리는 24시간이 지나면 다음 실행이 지워요. 플러그인 에이전트 타입을 못 찾는 런타임에서는 셸이 있는 Explore로 폴백하지 않고 건너뛰어요.
- **리뷰어가 공통으로 따르는 전제 확인 절차(`review-premise-check.md`)를 더했어요.** "테스트가 없다", "처리가 안 됐다"를 쓰기 전에 찾아봐요. 게시 전 검증이 버린 제안 152건 중 72%가 전제 틀림이었어요.

### Changed

- **기존 리뷰어 범위를 다시 나눴어요.**
  - `quality-reviewer`는 로직 결함, 테스트, 계약을 새 리뷰어에게 넘기고 에러를 어떻게 처리하는지 볼 항목을 구체적으로 적었어요. README와 `docs/`가 바뀐 코드와 어긋난 자리도 이쪽이 봐요.
  - `frontend-reviewer`에 늦은 응답 가드, 언마운트 뒤 setState, 재마운트로 생기는 중복 호출, inert와 포커스 트랩, 모달 쌓임과 백버튼 순서를 더하고 접근성과 레이아웃 항목을 구체적으로 적었어요.
  - `performance-reviewer`는 스스로 "지금은 조치 불필요"라고 결론 낸 의견을 이슈로 올리지 않아요.
  - `security-reviewer`는 노출 범위(인터넷, 사내망과 tailnet, 로컬 전용)를 먼저 정하고 근거 없이 원격 공격자를 가정한 의견을 올리지 않아요.
- **review 스킬의 기본 리뷰어 순서가 보안, 정확성, 테스트, 성능, 품질, 주석으로 바뀌었어요.** 코드 파일이 바뀐 PR이면 `correctness-reviewer`와 `test-reviewer`가 기본으로 들어가고 `correctness-reviewer`는 effort high로 돌아요. 테스트 파일만 바뀐 PR에서는 `correctness-reviewer`를, import 순서나 주석만 바뀐 PR에서는 `test-reviewer`를 빼요.
- **review 스킬이 fetch할 remote를 `baseRemote` 한 곳에서 정해요.** GitHub PR이면 PR이 열린 base 저장소를 가리키는 remote를 쓰고 로컬 PR과 브랜치 리뷰는 `origin`을 써요. 1.03단계 재리뷰에서 직전 리뷰 커밋을 받아 올 때도 `origin` 대신 이 값을 써서 포크에서 리뷰해도 커밋을 찾아요.

## [0.190.0] - 2026-12-12

### Added

- **브라우저를 다루는 스킬이 같은 순서로 도구를 골라요.** 캡처(`capture`)와 업로드(`upload`), 녹화(`record`)마다 순서를 두고 pr, review, 수정 전 캡처가 모두 `plugin/skills/_shared/browser-choice.md`를 따라요. 기본은 캡처와 업로드가 aside 다음 chrome-devtools, 녹화는 chrome-devtools예요. research의 웹 캡처도 같은 순서를 따라요.
  - orca 브라우저는 캡처와 올리기, 녹화(webm)가 다 되는 걸 확인해서 순서에 넣어 쓸 수 있어요.
- **브라우저 순서를 직접 정할 수 있어요.** 레포 `gestalt.json`의 `browser`나 사용자 전역 `~/.gestalt/browser.json`에 용도별 순서를 적으면 돼요. 사용자 파일이 앞서고 적지 않은 용도는 기본값을 써요. `ges_status`가 합친 순서를 돌려줘요.
- **화면이 바뀐 PR이면 review가 전후 화면을 찍어 요구사항과 대조해요.** 1.6단계가 프리뷰 주소를 먼저 쓰고 없으면 임시 워크트리에 base와 head를 띄워 같은 경로를 찍어요. 판정은 새 리뷰어 `visual-reviewer`가 맡아요.
  - 요구사항은 PR 본문, 지라 티켓, 피그마, 기획 문서, 커밋에서 모아요. 요구사항을 확인 못 한 화면은 "변경사항 확인했어요"와 전후 캡처만 남기고 변경 요청을 만들지 않아요.
  - 캡처는 GitHub 코멘트 칸에 첨부해 user-attachments 주소로 올려요. 요구사항과 어긋난 화면은 인라인 코멘트에도 전후 캡처를 붙이고 4.8단계가 화면 전체를 일반 코멘트로 올려요. 같은 head 커밋에는 두 번 달지 않아요.
  - 화면은 요구사항이 가리키는 것부터 열 개까지 찍어요. 움직임은 정지 이미지로 판정이 안 될 때만 애니메이션 webp로 녹화하고 세 화면까지만 해요.
  - 재리뷰에서 지난 라운드와 똑같이 찍힌 화면은 판정과 게시에서 빼요.
  - 캡처나 업로드가 실패하면 시각 리뷰만 건너뛰고 리포트에 이유를 적어요.
- **`gestalt.json`에 `visualReview` 설정 칸을 더했어요.** 프리뷰 주소를 만드는 틀, 로컬에서 설치하고 띄우는 명령, 포트, 바뀐 파일을 화면 경로와 잇는 목록, 화면 크기를 적어요. PR이 실행 명령을 바꾸지 못하게 설정은 base 커밋에서 읽어요.
- **`ges_status`가 `visualReview` 설정 요약을 돌려줘요.** 화면을 어디서 띄울지(`captureMode`)와 화면 경로를 몇 개 이어 뒀는지가 나와요. 실행 명령 문자열은 싣지 않아요.

## [0.189.0] - 2026-12-12

### Added

- **온보딩 그림도 화면에 들어올 때 차례로 떠요.** 영상 요약에만 있던 진입 모션을 design-system 공용 모듈(`visual/enter-motion.ts`)로 올리고 MotionId에 연결했어요. 온보딩의 도식과 위젯, 공통 그림(관계 그래프, 수렴, 출처 인용 등)이 같은 모션을 써요.
  - 움직임 줄이기(reduce)와 인쇄, PDF에서는 최종 상태를 바로 그려요. 무한 반복은 없어요.

### Changed

- **영상 요약과 렌즈의 진입 모션이 공용 모듈을 써요.** 클래스 이름이 `armed`, `play`에서 `vs-armed`, `vs-play`로, 다시 재생하는 버튼의 속성이 `data-vs-replay`로 바뀌었어요.
  - 이징을 모션 토큰(`--gestalt-ease-base`)으로 맞췄어요. 눈으로 보이는 차이는 거의 없어요.
  - 고른 칸의 글자가 재생이 끝난 뒤에도 얇게 남던 문제를 고쳤어요. 이제는 재생이 시작되면 바로 원래 굵기로 돌아와서 고르기 강조가 오기 전부터 굵게 보여요.
  - 위젯 단계 공개 모션이 영상 요약과 렌즈, 문서 사이트에서도 돌아요.

## [0.188.0] - 2026-12-11

### Added

- **온보딩 화면 맨 앞에 기능 지도를, 기능마다 부품 칩 표를 더했어요.** IR에 선택 칸 세 개(`repo.kind`, `map.groups`, 기능의 `facts`)가 생겼고 비우면 화면은 예전 그대로예요.
  - `map.groups`는 기능을 하는 일로 1~8묶음으로 나눠요. 카드를 누르면 첫 기능 설명으로, 기능 이름을 누르면 그 기능 설명으로 가요.
  - `facts`는 기능 하나를 이루는 도구, 코드, 남는 것 같은 부품을 칸별 칩으로 보여 줘요. 근거가 없는 칩에는 "확인 안 됨"이 붙고 비개발자 쪽에서도 숨기지 않아요.
  - `repo.kind`(harness, web-app, library, cli, generic)마다 기본 칸 네 개가 정해져 있어서 `facts.columns`를 비우면 그 칸을 써요.
  - 묶음과 칩이 가리키는 기능 id, 근거 id, 칸 key가 없으면 `validate`가 `INVALID_ONBOARDING`과 경로를 돌려줘요.
  - 온보딩 스킬 안내에 묶음 나누는 법, kind 판정, 칸 늘리는 법, example 단계의 stepper와 why 단계의 설계 이유 그림, 한 문장에 식별자를 다섯 개 이상 늘어놓지 않는 규칙을 적었어요.

### Changed

- **온보딩 화면의 그림을 다듬었어요.** 렌더러만 고쳤고 IR 틀은 그대로예요.
  - flow, cycle, hub 같은 도식과 시퀀스가 그림 칸 폭에 맞춰 커지고 가운데에 놓여요. 글자는 본문보다 커지지 않아요.
  - 단계가 다섯 이상인 flow도 그림 칸에 들면 가로로 눕혀요.
  - compare-columns 칸 글자를 말줄임으로 자르지 않고 칸 안에서 줄을 바꿔 다 보여 줘요.
  - 시퀀스 아래에 늘 보이던 목록을 접힌 "목록으로 보기" 안으로 옮겼어요.
  - 시퀀스 레인 머리를 칩처럼 그리고 반복 구간 틀을 강조 색으로 바꿨어요. 메시지에 선택 필드 `note`로 설명 줄을 달 수 있어요.
  - 영상 요약과 읽기 렌즈 화면은 그대로예요. 공용 렌더러에는 선택 옵션(`rowWidth`, `wrapWidth`)과 설명 줄만 더했어요.
- **온보딩 사이드바의 "확인 안 된 설명" 수에 지도 묶음과 칩을 같이 세요.** 화면에 "확인 안 됨"이 붙는 자리 수와 같아요. 설명 하나, 묶음 하나, 칩 하나가 각각 하나예요.
- **온보딩 lint에 지도와 칩 표 경고 두 가지를 더했어요.** 둘 다 경고라 화면 만들기는 막지 않아요.
  - 칩이나 지도 묶음이 `verified: true`인데 `evidence`가 비면 `MAP_FACTS_VERIFIED_WITHOUT_EVIDENCE`로 알려요.
  - 기능 하나가 지도 묶음 두 곳 이상에 들면 두 번째 묶음부터 `MAP_FEATURE_IN_MANY_GROUPS`로 알려요. 어느 묶음에도 안 든 기능은 보지 않아요.
  - guide 예시 IR이 lint를 경고 없이 통과하는지 테스트가 다시 확인해요.
  - 스킬 안내와 guide 규칙에 한 칸 전체 식별자 6개 기준과 새 경고 두 가지를 적었어요.
- **온보딩 lint에 경고 두 가지를 더했어요.** 둘 다 경고라 화면 만들기는 막지 않아요.
  - 질문과 기능 단계의 제목과 본문에서 한 문장에 백틱 식별자나 파일 경로가 5개 이상이면 `IDENTIFIER_LIST`로 알려요. 개발자 말과 쉬운 말을 따로 보고 백틱 안의 마침표로는 문장이 나뉘지 않아요.
  - 문장마다는 4개 이하여도 제목이나 본문 한 칸 전체에 식별자가 6개 이상 모이면 같은 `IDENTIFIER_LIST`로 알려요. path 끝에 문장 번호가 없는 게 이 경고예요. 문장 기준(5개)보다 커서 두 검사가 겹치지 않고 같은 칸에서 문장 경고가 났으면 따로 내지 않아요.
  - 완료 조건 AC10은 '샘플 화면은 식별자가 단계마다 반복돼 읽기 힘든 경우라 lint 대상이 아니다, 샘플에서 오탐 0건과 경계값 테스트로 대신한다'로 바꿨어요.
  - 기능의 예시 단계에 stepper 그림이 없거나 이유 단계에 그림이 없으면 `FEATURE_VISUAL_MISSING`으로 알려요.

### Fixed

- **움직임 녹화가 실제 레포에서 막히던 자리를 고쳤어요.** 사내 웹 서비스 레포에서 웹과 iOS 시뮬레이터 웹뷰로 직접 녹화해 보고 걸린 자리를 모았어요.
  - webp를 0초가 아니라 움직임이 시작된 시각에서 자르고 길이는 프레임마다 붙은 시간을 더해 확인해요. 프레임 수로 세면 같은 프레임이 합쳐져 실제보다 짧게 나와요.
  - 화면을 처음부터 다시 띄우는 `reload` 단계와 iOS 스와이프 시간을 정하는 `ms` 키를 더했어요.
  - chrome-devtools screencast는 경로 없이 시작해 끝난 뒤 옮겨요. 작업 폴더 밖 경로를 거절해서요.
  - base 서버가 대화형 명령이거나 첫 로드가 빈 화면이거나 실험 플래그에 막힐 때 어떻게 할지 적고 `화면 못 띄움` 대체 이유를 더했어요.
  - iOS 녹화 도구를 mobile-mcp에서 `device` 스킬이 고른 idb로 바꾸고 device의 idb 표에 녹화, 스와이프, 앱 종료, companion 연결 명령을 더했어요.
  - 웹뷰 화면은 앱을 빌드하지 않고 깔린 앱을 수정 전 서버와 수정 후 서버에 차례로 붙여 녹화해요. 붙일 수단이 없으면 `웹뷰 연결 수단 없음`으로 이미지로 물러나요.

## [0.187.0] - 2026-12-11

### Added

- **`ges_onboarding` render 응답에 `htmlUrl`을 더했어요.** `htmlPath`를 `file://` 주소로 바꾼 값이라 경로에 공백이나 `#`, `?`, `%`, 한글이 있어도 그대로 열 수 있어요. HTML에 박힌 독자 값 `reader`도 같이 실려요. `htmlPath`는 전과 같아요.
- **레포 온보딩 화면을 만드는 `onboarding` 스킬을 더했어요.** 세션이 문서, 커밋, PR, 코드를 읽어 `onboarding.json`을 쓰고 `ges_onboarding`이 검사해 그리면 브라우저로 열어 줘요. 사용법과 화면 구성은 `docs/onboarding.md`에서 볼 수 있어요.
  - 검사는 최대 세 번 돌고 근거를 확인하지 못한 설명에는 "확인 안 됨"이 붙어요.
  - 스킬이 고른 독자를 IR의 `reader`에 넣어 처음 보이는 쪽을 정해요. 주소에 `?reader=`를 붙이지 않아서 Windows와 WSL에서도 고른 쪽으로 바로 열려요. Windows의 기본 핸들러가 file 주소의 쿼리를 브라우저에 온전히 넘기지 않아서예요.
  - `docs/choosing-skills.md`와 README 스킬 표에도 올렸어요.
- **라우팅에서 `architecture`와 `onboarding`을 갈라 놓았어요.** 온보딩 화면 요청은 `onboarding`으로, 읽을 파일 순서를 보여 주는 코드 투어는 `architecture`로 가요.
  - `architecture`의 "온보딩 투어 그려줘" 트리거를 지웠어요. 코드 투어는 "코드 투어 그려줘"나 "읽을 파일 순서 투어 그려줘"로 불러요.
- **`lens-reader` 에이전트가 스테퍼의 `sides`와 시퀀스의 `loops`를 안내하게 했어요.** 선택 단계로 갈라졌다 돌아오는 흐름과 되풀이되는 구간을 그림 데이터에 담도록 알려 줘요.
- **레포 온보딩 화면을 그리는 `ges_onboarding` 도구를 더했어요.** 세션이 레포를 읽고 쓴 `onboarding.json`을 서버가 검사하고 HTML 한 장으로 그려요. 서버는 LLM을 부르지 않아서 같은 IR이면 같은 HTML이 나와요.
  - 액션은 `guide`, `validate`, `render` 셋이에요. 결과는 `.gestalt/onboarding/<slug>/`에 `onboarding.json`과 `index.html`로 남아요.
  - 장면은 무엇을 하나, 어떻게 도나, 왜 이렇게 만들었나, 기능, 어디서 시작하나, 명령, 근거 순으로 정해져 있어요. 기능마다 흐름, 예시, 이유, 더 보기 네 단계를 이 순서로 설명해요. 레포마다 바뀌는 건 글과 그림, 기능 수예요.
  - 개발자 말과 비개발자 말을 둘 다 싣고 화면 토글이나 주소의 `?reader=`로 한쪽을 골라 봐요.
  - lint가 근거 없이 확인했다고 적은 설명, 순서가 틀린 기능 단계, 카탈로그에 없는 그림 id, 그림 데이터 오류를 막아요. 근거를 확인하지 않은 설명에는 "확인 안 됨"이 붙어요.
- **렌즈 lint의 스테퍼와 시퀀스 모양 검사를 렌즈 밖에서도 부를 수 있게 뺐어요.** 온보딩 lint가 같은 기준으로 보도록 `stepperShapeChecks`와 `sequenceShapeChecks`로 내보냈고 렌즈 lint 결과는 그대로예요.
- **투어 틀에서 보는 사람에 따라 한쪽 칸을 숨기는 CSS를 값 목록을 받아 만들도록 바꿨어요.** `sideOnlyCss`가 받은 값끼리 서로 숨기는 규칙을 만들어서 온보딩은 developer와 nontech를 넘겨요. 투어 HTML은 한 바이트도 안 바뀌어요.
- **고치기 전에 수정 전 영상을 미리 녹화해요.** execute와 컨덕터 워커가 움직임 후보(스크롤 동작, 트랜지션, 제스처)를 만나면 코드를 고치기 직전에 조작 순서를 짜서 `manifest.json`의 움직임 쌍에 남기고 지금 화면을 녹화해 애니메이션 webp로 둬요.
  - pr 스킬은 최종 diff로 짠 조작 순서가 이 기록과 같으면 미리 찍은 영상을 쓰고 base 워크트리를 띄우지 않아요. 다르면 영상을 버리고 그 화면을 이미지 전후로 대체해요.
  - 녹화가 안 되면 워커는 묻지 않고 그 쌍의 `fallback`에 이유를 남기고 넘어가요. handoff 지시서에도 같은 줄이 실려요.
- **움직임 녹화가 iOS 시뮬레이터에서도 돌아요.** `platform`이 `ios`인 움직임 쌍은 mobile-mcp로 시뮬레이터 화면을 녹화해 웹과 같은 webp 변환을 거쳐 전후 표에 붙여요.
  - 같은 `steps`를 iOS 도구 호출로 옮겨요. `scroll`은 스와이프, `tap`은 접근성 라벨로 찾은 요소 누르기, `wait`는 대기예요.
  - 수정 전 앱은 base 워크트리에서 `xcodebuild`로 다시 빌드해요. 빌드가 5분을 넘기거나 실패하면 이미지로 대체하고 끝나면 빌드 결과물째 워크트리를 지워요.
  - mobile-mcp가 연결돼 있지 않으면 `녹화 도구 없음: mobile-mcp`로 이미지 대체해요.
  - iOS 쌍은 manifest의 `app`에 워크스페이스, 스킴, 번들 ID, 시뮬레이터 이름을 남겨요. 수정 전과 수정 후가 같은 값으로 빌드하고 같은 기기에서 찍혀요.
- **PR 전후 표에 움직임 녹화를 붙여요.** diff에 스크롤 동작이나 트랜지션, 제스처 변경이 보이면 pr 스킬이 먼저 녹화를 제안하고 웹 화면을 같은 조작 순서로 수정 전과 후 두 번 찍어 애니메이션 webp로 전후 표의 같은 행에 나란히 붙여요.
  - 조작 순서(`scroll`, `tap`, `wait`)는 `manifest.json`의 움직임 쌍에 남기고 두 녹화가 그대로 읽어요. 수정 전 영상이 없으면 base 브랜치를 워크트리로 따로 띄워 찍고 끝나면 지워요.
  - 녹화가 안 되면 움직임 변경이 보이는 장면의 정지 이미지로 대체하고 그것도 안 되면 PR을 그대로 올려요. 대체한 행의 판정은 기본이 확인 필요예요.
  - ship이 넘기는 `후보:` 줄에도 움직임 후보가 실려요.
- **구조 그림에 공개 API 렌더러(`structure-api`)를 더했어요.** 심볼마다 시그니처 전후를 `- 전`, `+ 후` 줄로 보여 줘요. 위험 규칙에 걸린 변경은 맨 위에 등급과 이유로 모아요.
  - `--base`로 비교한 그림에 시그니처 전후가 실린 항목이 있으면 렌더러를 비워도 이걸 골라요.
  - 배치는 GitHub Next Projections(MIT)의 API 렌더러를 참고했어요.
- **위험 규칙에 `reason` 칸을 더했어요.** 왜 위험한지 한 줄로 적으면 `structure diff` 위험 줄과 구조 그림에 규칙 이름 대신 보여요.
  - `structure-groups`와 `structure-graph`도 위험 항목에 등급과 이유 줄을 달고 제목 아래에 등급별 개수를 적어요. 그래프는 위험이 걸린 관계의 화살표를 굵게 긋고 등급 색으로 칠해요.
- **DB 스키마를 ER 그림으로 그리는 `structure-er` 렌더러가 생겼어요.** 테이블마다 카드 하나에 칸과 타입을 적고 `PK`, `FK`, `UK`를 달아요. 외래키는 FK 칸에서 대상 테이블의 PK 칸으로 선을 긋고 enum 타입 칸은 enum 카드까지 점선으로 이어요. DB 스키마 추출기는 `--renderer`를 비워도 이 그림으로 그려요.
  - 칸은 카드당 40줄까지 그리고 위험이나 변경이 있는 칸, PK, FK부터 남겨요. 넘친 칸은 카드 바닥에 `외 N개`로 적어요.
  - 열은 10개까지 세우고 외래키 사슬이 그보다 깊으면 남은 테이블을 마지막 열에 모아요.
- **추출기 다섯 개에 맞춘 구조 그림 렌더러가 생겼어요.** 런타임 보안 정책(`tetragon-policies`)은 정책마다 규칙 표로(`structure-policy`), 에이전트 워크플로(`github-agentic-workflows`)는 칩 카드로(`structure-chips`), 코드 통계(`code-statistics`)는 가로 막대로(`structure-bars`), 명령 출력(`command-output`)은 줄 단위 diff로(`structure-text-diff`), 레포 지도(`repository-map`)는 원 안에 원을 담는 그림으로(`structure-packing`) 그려요. 이 추출기들은 `--renderer`를 비워도 이 그림으로 그려요.
  - 입력이 커도 정해 둔 개수까지만 그리고 나머지는 세어서 적어요. `structure-text-diff`는 항목 하나에 120줄까지 적고 넘친 줄은 `… 지운 줄 N개 더`, `… 추가한 줄 N개 더`로 세요. `structure-packing`은 한 부모 아래 원을 80개까지 그리고 나머지는 `외 N개` 원 하나로 합쳐요. 원이 3,000개를 넘으면 작은 잎부터 부모마다 묶고 부모 사슬이 120단을 넘으면 그 아래를 `외 N개` 원 하나로 합쳐요.
- **구조 그림에 관계 그래프 렌더러(`structure-graph`)를 더했어요.** 묶음을 경계 상자로 그리고 묶음 사이 의존이나 참조를 화살표로 이어요. 같은 묶음 쌍의 관계는 화살표 하나로 합치고 `×N`을 달아요.
  - `gestalt structure render`와 `ges_blick` `open_projection`에서 렌더러를 비우면 모델을 보고 골라요. 포함이 아닌 관계가 있으면 `structure-graph`, 없으면 예전처럼 `structure-groups`나 `structure-columns`예요.
  - 그림이 캔버스를 넘으면 변경이 적은 묶음부터 접고 한 층이 길면 몇 줄로 나눠 세워요.
  - 배치는 GitHub Next Projections(MIT)의 graph 렌더러를 참고했어요.
- **Blick 구조 그림 화면에서 묶음을 펼치고 접을 수 있어요.** 그림의 묶음 머리나 오른쪽 목록을 누르면 항목마다 종류와 속성 전후 값이 나와요. 펼친 묶음은 `current_view`의 `expanded`와 `groups`로 에이전트도 읽어요.
- **구조 변경 요약 맨 위에 그림으로 보는 줄을 붙였어요.** 리뷰 리포트와 로컬 PR 화면에서 바뀐 추출기마다 `gestalt structure render` 명령과 `ges_blick` `open_projection` 호출을 한 줄씩 보여 줘요.
- **시각화 카탈로그에 묶음 지도(`group-map`)를 더했어요.** 기능을 쓰임새별 묶음 카드로 나눠 언제 쓰는지와 든 명령을 한 화면에 보여요. 렌더 함수는 `groupMap`이에요.
- **스테퍼와 시퀀스 그림을 렌즈 밖에서도 부를 수 있어요.** `stepperFigure`와 `sequenceFigure`가 출처 칩을 그리는 콜백만 받아요. 렌즈 리포트 출력은 그대로예요.
  - 스테퍼에 본 흐름에서 갈라졌다 돌아오는 점선 곁가지(`sides`)를, 시퀀스에 되풀이되는 메시지를 묶는 반복 구간(`loops`)을 더했어요. 렌즈 lint가 없는 카드나 메시지, 거꾸로 된 순서, 겹친 구간을 막아요.
- **투어 화면 틀을 `tour-shell.ts`로 뺐어요.** 왼쪽 목차와 섹션 탭, 장면 머리, 보는 사람 토글, 근거 접기를 투어 밖 화면도 쓸 수 있어요. 투어 HTML은 한 바이트도 안 바뀌어요.

### Changed

- **`ges_architecture` `tour` 화면 이름을 "온보딩 투어"에서 "코드 투어"로 바꿨어요.** 머리말과 사이드바 이름, 도구 설명, 문서 절 제목이 같이 바뀌었어요. `ges_onboarding`이 그리는 온보딩 페이지와 헷갈리지 않게 하려는 거예요. `tour` 액션 이름과 파일 이름은 그대로예요.
- **`structure-api`가 항목 하나를 두 칸 행으로 그려요.** 왼쪽 칸에 이름과 상태 칩, 위험 등급 칩을 두고 오른쪽 칸에 시그니처 전후를 `-`, `+` 알약으로 놓아요. 맨 위에 위험을 모아 두던 자리는 없앴어요.
- **공개 API와 라우트 추출기는 `--renderer`를 비워도 `structure-api`로 그려요.** `--all`로 전부 그리면 안 바뀐 행은 지금 시그니처를 흐리게 적어요.
- **렌더러 입력의 항목과 관계에 `attributes`가 생겼어요.** 안 바뀐 항목의 값도 사용자 렌더러가 그릴 수 있어요.
- **`structure-graph`가 묶음을 위에서 아래로 쌓고 관계를 직각선으로 이어요.** 층마다 한 줄이고 선은 줄 사이 통로를 타고 꺾여요. 한 카드에서 나가는 선은 출발점 하나에서 갈라져요. 경계 안 관계도 상자 안에서 줄을 나눠 쌓아요.
- **바뀐 칸을 적는 설명 줄에서 칸 이름이 두 번 찍히던 문제를 고쳤어요.**
- **`structure-columns`를 뺀 내장 구조 그림 아홉 개가 같은 틀을 써요.** GitHub Next Projections(MIT)의 카드와 요약 띠를 참고했어요.
  - 제목과 요약을 맨 아래 띠로 옮겼어요. 위험 등급별 개수와 변경 개수가 왼쪽에, 그림 제목이 오른쪽 끝에 붙어요.
  - 카드는 종류, 이름, 상태 띠 순서로 적어요. 이름과 시그니처는 고정폭 글꼴로 적고 삭제된 이름에는 취소선을 그어요.
  - 바탕에 점 격자를 깔아요.
- **렌더러 계약의 `text` 도형이 `font: 'mono'`와 `strike: true`를 받아요.** 사용자 렌더러도 고정폭 글꼴과 취소선을 쓸 수 있어요.
- **구조 그림을 리뷰용으로 바꿨어요.** `gestalt structure render`와 `ges_blick` `open_projection`에 `--base`를 주면 바뀐 항목과 영향 받는 항목(관계로 바로 이어진 항목), 그 부모만 묶음 카드(`structure-groups`)로 그리고 나머지는 개수만 세요.
  - 안 바뀐 항목까지 전부 보려면 CLI는 `--all`, MCP는 `all: true`를 줘요. 한 시점 그림과 `--all`은 예전처럼 `structure-columns`로 그려요.
  - 묶음 머리에 `+추가 ~수정 -삭제 영향` 개수를 적고 이름은 자르지 않아요. 바뀐 항목과 영향 받는 항목이 8개를 넘는 묶음은 접은 채로 대표 세 줄과 `외 N개`만 그려요.
- **`renderer-scenarios` 추출기가 테스트 fixture를 기본으로 안 읽어요.** 다른 추출기와 같은 기본 제외 목록을 걸어요. fixture 아래 시나리오가 필요하면 등록 파일에서 `exclude`를 덮어써요.
- **기본 위험 규칙에 공개 API 시그니처 변경(`public-api-signature-changed`, `medium`)을 더했어요.** 규칙 파일에 `risks` 절이 없는 레포는 `structure diff` 요약에 시그니처가 바뀐 export가 새로 올라와요.
  - 기본 규칙 다섯 개에 모두 `reason`을 달았어요.

### Fixed

- **관계 그래프의 상자가 그림 가장자리에서 잘리던 문제를 고쳤어요.** 좌표가 상자 가운데라서 라벨이 긴 상자를 가장자리 가까이 두면 테두리가 그림 밖으로 나갔어요. 이제 상자가 그림 안에 들도록 가운데만 옮기고 선도 옮긴 자리에서 이어요. 수렴 그림(`combo-converge`)과 사람 개입 순환 그림도 같은 렌더러라 함께 고쳐졌어요.
- **온보딩 화면의 시퀀스 그림이 첫 단계에서 아래가 크게 비던 문제를 고쳤어요.** 단계를 넘겨도 높이가 안 바뀌게 전체 높이로 그리고 아직 안 온 메시지를 숨기던 탓이에요. 온보딩에서는 숨기는 대신 흐리게 미리 보여요. 렌즈 화면은 그대로예요.

## [0.186.1] - 2026-12-10

### Fixed

- **`structure diff`가 새 MCP 도구나 새 인터페이스 아래의 필수 칸을 공개 API 깨짐으로 세던 문제를 고쳤어요(#289).** 같은 비교에서 부모 도구나 인터페이스가 새로 생겼으면 그 아래 필수 칸 추가는 나머지로 세요. 있던 도구나 인터페이스에 필수 칸을 더하면 그대로 깨짐이에요.
- **`frontend-routes`가 라우트를 읽는 코드 자신을 `unresolved:` 라우트로 뽑던 문제를 고쳤어요(#289).** `path` 키가 있어도 `element`가 JSX나 컴포넌트 참조이거나 `children`이 라우트 배열일 때만 라우트 객체로 봐요. 추출기 버전이 2로 올라 캐시를 새로 만들어요.
- **`structure render --open`이 `--out`을 무시하고 `.gestalt/structure/renders`에 PNG를 쓰던 문제를 고쳤어요(#289).** `--open`과 같이 줘도 `--out` 경로에 쓰고 Blick 화면 상태에도 그 경로를 실어요.
- **`ges_architecture candidates`가 sources 패턴에 맞는 커밋 수로만 순위를 매기던 문제를 고쳤어요(#289).** 걸린 추출기만 커밋과 첫 부모를 비교해 구조 변경 수를 세요. 구조를 안 바꾼 커밋은 근거에서, 변경이 없는 추출기는 후보에서 빼요. 순위는 구조 변경 수 합(`changeCount`)이 먼저예요. 매니페스트 버전과 `.mcp.json` 버전 핀만 올린 범프 커밋도 `releaseCommitsSkipped`로 빠져요. `gestalt setup`의 후보 출력도 구조 변경 수를 보여 줘요.

## [0.186.0] - 2026-12-10

### Added

- **구조 비교에 기본 위험 규칙을 더했어요(#287).** 공개 API 삭제, DB 칸 삭제, 라우트 삭제를 `high`로, 패키지 의존과 DI 방향이 뒤집힌 걸 `medium`으로 잡아요. 규칙 파일에 `risks` 절이 있으면 기본 규칙을 통째로 그 절로 바꾸고 `risks: []`면 꺼요.
  - 위험 식에서 `change.family`(추출기 묶음)와 `change.reversed`(의존 방향 역전)를 읽을 수 있어요.
- **`ts-public-api`가 인터페이스와 객체 타입 별칭의 필드를 `ts-field` 항목으로 따로 내요(#287).** 선택 필드를 더한 건 안 깨지는 변경으로, 필수 필드 추가와 필드 삭제, 선택 여부 변경은 공개 API 깨짐으로 봐요.
- **TypeORM, Sequelize, Mongoose 스키마 추출기(`typeorm-schema`, `sequelize-schema`, `mongoose-schema`)를 더했어요(#287).** 소스를 구문 트리로만 읽어서 신뢰가 필요 없어요.
- **`gestalt structure trust list`와 `gestalt structure trust revoke <id>`를 더했어요(#287).** 이 레포에 기억한 사용자 추출기, 툴체인 추출기, 렌더러(`renderer:<id>`) 신뢰를 지금 지문과 같은지 함께 보여주고 하나씩 지워요.

### Changed

- **릴리스가 CHANGELOG를 changelog.d 조각으로 조립해요(#286).** gestalt-release 스킬 2.5단계가 `pnpm changelog:assemble <버전>`으로 조각을 새 버전 항목으로 합치고 조각 파일을 지워요.
  - 조각이 하나도 없으면 멈추고 사용자에게 물어요. 이어 가기로 하면 커밋 본문으로 조각을 만든 뒤 조립해요. `CHANGELOG.md`에 손으로 끼워 넣는 경로는 없앴어요.
  - `--date`를 빼면 UTC 날짜가 찍혀서 로컬 날짜를 넘기게 했어요.
- **changelog.d 조각만 바뀐 PR은 CI가 전체를 돌지 않아요(#286).** `scripts/ci-plan.ts`가 changelog.d 바로 아래 md를 문서로 분류해요. 조각 형식은 affected에서도 늘 도는 build의 `verify:changelog`가 봐요.
- **사용자 추출기 신뢰 지문에 스크립트 내용을 넣었어요(#287).** 명령줄에 적은 레포 안 파일의 sha256이 지문에 들어가서 승인한 뒤 스크립트를 고치면 다시 물어요. 예전에 기억한 사용자 추출기 신뢰는 지문이 맞지 않아 한 번 다시 물어요.
- **사용자 추출기 커밋 시점 캐시 키에 명령줄과 등록 옵션, 스크립트 내용을 넣었어요(#287).** 커밋이 같아도 스크립트를 고치면 캐시를 안 쓰고 다시 뽑아요. 레포 밖 절대 경로 스크립트는 1MiB 이하 파일만 해시해요.
- **`gestalt structure diff`와 `ges_code_graph`의 `structure_diff`가 규칙 파일과 기본 위험 규칙을 걸어요(#287).** 리뷰의 구조 변경 요약과 같은 길로 비교해서 이름 바뀜과 위험 등급, 요약, 새 의존 금지 위반을 같이 내요. `diff`에 `--rules <path>`가 생겼고 종료 코드는 그대로 추출 오류만 봐요.

### Fixed

- **`ts-public-api`가 보조 진입점 별칭만 있는 Nx 라이브러리의 본 진입점을 빠뜨리던 문제를 고쳤어요(#287).** tsconfig `paths`에 `@scope/lib/sub` 같은 별칭만 있고 라이브러리 이름 별칭이 없으면 `project.json`의 `index.ts`가 진입점에서 빠졌어요.

### 검증 범위

- 구조 후속(#287)은 로컬 `pnpm gate`(테스트 12589개)와 PR CI를 통과했어요.
- 릴리스 조각 조립(#286)은 로컬 `pnpm gate`와 PR CI를 통과했어요. `changelog.d/README.md`만 바뀐 경우 CI 계획이 affected로 좁혀지는 것도 확인했어요.

### 남긴 것

- `gestalt structure diff`는 규칙 위반이 있어도 0으로 끝나요. 위반으로 막는 일은 `structure rules`가 맡아요.
- 사용자 추출기 신뢰 지문은 레포 밖 절대 경로 스크립트를 해시하지 않아요. 스크립트가 불러오는 다른 모듈만 바뀌면 캐시 키도 그대로라서 그때는 추출기 `version`을 올려야 해요.
- 신뢰 기록은 추출기마다 지문 하나예요. 비교하는 두 시점의 스크립트가 다르면 마지막에 승인한 쪽만 남고 다른 쪽은 다음 실행에서 다시 물어요.
- `changelog:assemble`의 기본 날짜는 UTC예요. 릴리스 스킬은 `--date`로 로컬 날짜를 넘겨요.

## [0.185.0] - 2026-12-10

### Added

- **레포 위생 검사 네 개를 gate에 붙였어요(#275).** 기존 위반은 규칙을 끄지 않고 파일별 개수와 이유를 적은 허용 목록에 넣었어요. 목록 숫자는 늘어도 줄어도 실패하고 합계가 origin/main보다 커져도 실패해서 숫자를 올려 통과시킬 수 없어요.
  - `verify:silent-catch`는 `packages/conductor/src`에서 에러를 아무 처리 없이 넘기는 catch를 세요.
  - `verify:lint-hygiene`은 중첩 삼항과 이름 없는 큰 숫자, 상태 칸에 문자열을 바로 넣는 대입을 세요. `eslint-disable` 주석은 무시해요.
  - `verify:changelog`가 `changelog.d/` 조각 형식을 보고 `pnpm changelog:assemble <버전>`이 릴리스 때 조각을 이 파일에 합쳐요. 이번 항목이 처음으로 이 명령으로 합친 거예요.
  - `pnpm which-generated <경로>`가 생성물의 원본과 다시 뽑는 명령을 알려줘요.
- **PR 변경을 구조 단위로 비교하는 `gestalt structure`를 더했어요(#276).** 패키지 의존, TS 공개 API, CI 잡, MCP 도구, 플러그인 자산처럼 이름으로 가리킬 수 있는 단위를 뽑아 두 시점을 맞대요. githubnext/projections의 흐름을 code-graph 안에 직접 만들었고 projections CLI는 부르지 않아요.
  - 결과는 모두 `StructureDocument` 한 형식으로 맞춰요. 항목 ID는 줄 번호 없이 자연 키만 써서 내용만 바뀐 항목이 삭제와 추가로 갈라지지 않아요.
  - 선언을 다른 파일로 옮기기만 한 건 구조 변경으로 세지 않아요. 릴리스마다 바뀌는 `version` 값도 담지 않아요.
  - 스냅샷을 커밋해 두면 `structure snapshot check`가 의도하지 않은 구조 변경을 1로 끝내며 알려요. 에이전트는 `ges_code_graph`의 `structure_*` 액션으로 같은 일을 해요.
- **리뷰 리포트와 로컬 PR 상세 맨 위에 구조 변경 요약을 붙였어요(#277).** 공개 API 깨짐, 의존 방향 변화, 규칙 위반, 나머지 순으로 위험한 것부터 보여줘요.
  - Evaluate가 계획의 `plannedStructure`와 실제로 만든 구조를 LLM 없이 이름으로 맞춰 봐요. 어긋나면 Short-Circuit해요.
  - blast-radius와 diff-radius가 이름 바뀐 파일과 옮긴 파일을 짝지어 `renames`에 실어요. 옛 경로를 쓰는 파일도 영향 범위에 들어가요.
  - 레포마다 다른 이름 바뀜 규칙과 위험 등급, 의존 금지 규칙은 `.gestalt-structure/rules.yaml`에 CEL 식으로 적어요. `structure rules`가 금지 규칙의 직접 위반과 간접 위반 경로를 내요.
- **내장 구조 추출기를 46종으로 늘리고 레포 전용 추출기를 등록할 수 있게 했어요(#279).** DB 스키마, 화면과 API 라우트, DI 그래프, 인프라와 CI까지 비교해요.
  - `.gestalt-structure/config.json`으로 sources와 exclude, options를 덮어쓰고 `userExtractors`에 명령을 등록해요.
  - 외부 명령을 돌리는 추출기는 사람이 믿는다고 답한 뒤에만 돌아요. CI나 에이전트 세션처럼 사람이 없는 자리에서는 `skipped: untrusted`로 건너뛰고 `--trust`를 주면 그 실행만 믿어요.
- **구조를 그림으로 보고 고르는 Blick 화면을 더했어요(#281).** 사용자가 화면에서 항목을 고르면 에이전트가 `ges_blick current_view`로 그 선택을 읽어요.
  - `structure render`가 추출기 하나를 PNG로 그려요. 사용자 렌더러는 QuickJS 샌드박스에서만 돌아요.
  - `ges_architecture candidates`와 `gestalt setup`이 최근 커밋에서 sources가 바뀐 추출기를 그림 후보로 근거 커밋과 함께 추천해요.
  - `structure sweep`은 커밋 범위에서 구조를 크게 바꾼 커밋을 변경량 순으로 세우고 `structure bookmark`는 비교 지점을 이름으로 저장해요.

### Changed

- **색 이외의 디자인 토큰을 취향 캔버스에서 뽑은 값으로 바꿨어요(#278, #284, #283, #282, #285).** 서체 역할과 굵기, 글자 크기 단계, 모서리, 링과 그림자, 모션이 대상이에요. 색 값과 간격 단계는 그대로예요.
  - 첫 PR에서 새 토큰을 새 이름으로만 더하고 옛 토큰 대응표와 사용처 목록을 함께 남겼어요. 이후 PR 네 개가 공용 CSS와 ui 조각, 영상 요약과 읽기 렌즈, 리서치, 코드 그래프와 peer, 로컬 PR 웹, 컨덕터, 아키텍처와 문서 사이트를 차례로 옮겼어요.
  - 강제 색 모드에서 팝오버와 대화상자, blick 패널 테두리가 사라지던 자리를 되살렸어요.
  - 정사각 견본이나 작은 요소처럼 새 모서리 값을 쓰면 모양이 깨지는 자리는 원래 값으로 두고 이행표에 예외로 적었어요.
  - 문서 사이트 토큰 페이지에 새 토큰 그룹과 그림자 단계 표가 생겼어요.
- **디자인 하드코딩이 늘면 build가 실패해요(#278).** `verify:design-hardcode`가 파일별 기준 개수와 origin/main을 비교해요. 쌓은 PR이면 base 브랜치와 비교하고 파일을 옮겨도 개수를 따라가요.

### Removed

- **디자인 시스템의 옛 토큰 이름과 옛 모션 값을 지웠어요(#288).** 모서리, 글자 크기, 굵기, 자간, 그림자, 모션의 옛 이름(`--gestalt-radius-control`, `--gestalt-weight-medium`, `--gestalt-shadow-overlay`, `--gestalt-motion-slow` 등)이 테마 CSS에서 빠졌어요. 사용처는 앞선 PR들에서 새 토큰으로 다 옮겼어요. 그만큼 아키텍처 뷰가 내보내는 웹 페이지 HTML이 1.5KB쯤 가벼워졌어요.
  - MotionId 일곱 개가 새 모션 단계를 가리켜요. 예를 들어 `motion-data`와 `motion-live`는 800ms에서 `duration-fade-up` 400ms로 짧아졌어요.
  - `--gestalt-radius-tile`(20px)을 `--gestalt-radius-card`로 이름을 바꿨어요. 옛 card(12px)와 겹쳐서 잠깐 다른 이름을 쓰던 자리예요.
  - 테마 CSS의 그림자 변수를 따로 붙이던 블록 세 개를 기존 테마 블록에 합쳤어요.

### 검증 범위

- 디자인 토큰 교체는 PR 여섯 개를 머지한 뒤 실행 세션 evaluate에서 0.88점을 받았어요. 수용 조건 하나는 아래 남긴 것에 적었어요.
- 릴리스 워크트리에서 `pnpm gate`를 돌렸어요. 머신 부하(load 318)로 CLI를 띄우는 contract 테스트 7개가 타임아웃 났고 해당 파일만 다시 돌려 모두 통과했어요. 나머지 검사는 gate 안에서 통과했어요.

### 남긴 것

- 아키텍처 뷰의 하드코딩 값이 아직 남아 있어요. `html-theme.ts` 101곳과 `delta-renderer.ts` 6곳, `treemap-renderer.ts` 2곳이에요. 이행표에 예외로 적어 두었어요.
- 옛 토큰 이름을 잡는 하드코딩 검사의 정규식에 `radius-card`가 들어 있고 `popover-shadow`가 빠져 있어요. `radius-card`는 이제 새 토큰 이름이라 잘못 걸릴 수 있어요.

## [0.184.0] - 2026-12-09

### Changed

- **온보딩 투어 화면을 종이 톤 레이아웃으로 바꿨어요(#274).** Bento(MIT)의 화면을 참고해 색과 배치만 가져왔고 코드는 옮기지 않았어요.
  - design-system에 종이 톤 변형 `warmPaperThemeCss()`와 세리프 제목 토큰을 더했어요. 기본 카탈로그에 넣으면 digest와 읽기 렌즈의 테마 선택기까지 바뀌어서 따로 두고 투어만 켜요.
  - 위쪽 nav 대신 왼쪽 사이드바로 섹션을 옮겨 다녀요. 개요는 숫자 카드와 역할별 코드 줄 수 도넛으로 시작하고 구조 그림은 열마다 카드를 쌓아 보여줘요.
  - 트리맵 색을 레이어 대신 역할 다섯 개(보이는 화면, 바깥으로 나가는 문, 두뇌, 기억, 무대 뒤)로 나눠요.
  - 외부 폰트 CDN 없이 시스템 serif만 써요.
- **투어 화면에 박힌 문구를 해요체로 고쳤어요(#274).** ux-writer 원칙에 맞춰 `hot spot` 탭은 `조심할 곳`, 서랍의 파급 링은 `고치면 닿는 곳`이 됐어요.
  - 조심할 곳 행 문장은 화면에서 종류와 값으로 새로 만들어요. `hot-spots.ts`의 판정 문장은 MCP 응답과 문서가 같이 써서 그대로 두고 화면에서는 접힘 칸에 넣었어요.

### Added

- **AI가 쓴 투어 설명 글에 어투 경고를 붙였어요(#274).** `ges_architecture` `tour` 응답에 `COPY_NOT_HAEYO`(해요체가 아닌 문장)와 `COPY_AI_TELL`(humanize 탐지기에 걸린 문장)이 실려요. 글은 고치지 않고 경고만 돌려줘요. 한글이 없는 글은 검사하지 않아요.
  - 투어 스킬 문서에 ux-writer 원칙과 투어 글에서 자주 나오는 나쁜 예 표를 더했어요.

### 검증 범위

- 로컬에서 `pnpm gate`(테스트 파일 615개)와 PR CI를 통과했어요. 샘플 투어 설명 글에서 경고가 7건 나왔고 고친 뒤 0건이 됐어요.

### 남긴 것

- 해요체 판정은 문장 끝 `다`, `니다`만 봐요. 반말이나 명사형 종결은 안 걸려요.
- 용어 칩 목록의 `aria-label="만나게 될 용어"`는 다른 뷰어와 같이 쓰는 모듈이라 그대로 뒀어요.

## [0.183.0] - 2026-12-09

### Added

- **실제 화면으로 20초 안팎의 홍보 영상을 만드는 `promo` 스킬을 더했어요(#273).** 사이트 주소나 프로젝트 폴더, PR이나 브랜치, 지라 티켓, 체인지로그를 받아 MP4와 썸네일, 공유 문구를 `.gestalt/promo/<slug>/`에 남겨요.
  - 기본 렌더러는 `browser`예요. 장면 HTML을 헤드리스 브라우저로 프레임마다 찍고 ffmpeg로 묶어서 프레임워크가 없어도 돌아요. 원하면 HyperFrames나 Remotion을 고를 수 있어요.
  - 렌더 전에 장면마다 출처 칸이 있는 스토리보드(`promo-plan.md`)를 보여주고 확인을 받아요. 출처가 없는 숫자나 후기, 고객사 이름은 쓰지 않아요.
  - 의존성 설치나 외부 렌더러 실행, 음원 다운로드 전에 패키지와 고정 버전, 명령을 보이고 물어요. 사이트는 로그인 없는 임시 프로필로 찍고 가져온 마크업에서 스크립트와 실행 속성을 걷어내요. `browser` 렌더러는 장면을 열 때 로컬 파일 말고 모든 요청을 막아요.
  - 인코딩한 파일을 프레임 수, 원본 PNG와의 PSNR, 오디오 길이, 통합 음량(-16~-13 LUFS)으로 확인해요.
- **Bento(MIT)에서 고른 규칙과 화면 표현을 code-graph, architecture, explain에 들여왔어요(#272).** PR 여덟 개(#264~#271)를 통합 브랜치로 모아 CI를 한 번에 돌렸어요.
  - 코드 그래프가 TypeScript 경로 별칭을 풀고 vendored와 generated 파일을 자기 코드로 세지 않아요. 타입 전용 import를 뺀 순환 import와 측정값으로 고르는 hot spot, blast-radius 파급 링을 내요(`ges_code_graph hot_spots`).
  - architecture가 증거가 있을 때만 ui와 server 레이어를 붙이고 쉬운 이름과 기술 용어를 함께 달아요. 스택 카탈로그와 도구 카드도 더했어요.
  - `ges_architecture`의 `tour` 액션이 혼자 열리는 온보딩 투어 HTML을 만들어요. 진입점에서 허브 위주로 파일을 고르고 개발자와 기획자 토글, 파일 섹션 트리맵, 시나리오 따라가기가 붙어요.
  - `explain-view` 명령이 설명본과 짝 파일로 산문과 코드를 나란히 보는 HTML을 써요.

### Fixed

- **투어와 explain-view 코드 패널의 비밀값 가리기를 넓혔어요(#272).** `-sSu`처럼 묶은 짧은 옵션과 `\`로 이은 줄 뒤의 curl `-u` 비밀번호까지 가려요. 이은 줄이 수십만 개여도 예외를 던지지 않아요.
- **안 닫힌 pyproject와 Go 블록을 훑을 때 시간이 제곱으로 늘던 문제를 고쳤어요(#272).** 닫힌 블록 뒤에 안 닫힌 블록이 이어져도 앞 블록의 의존성은 남아요.

### 검증 범위

- promo는 ship으로 로컬 리뷰를 3라운드 돌려 approve를 받았어요. 2라운드 코멘트 5건을 반영했고 정합 심급이 남긴 의견 3건도 머지 전에 넣었어요.
- Bento 통합은 로컬 리뷰 7라운드를 돌렸고 통합 브랜치에서 `pnpm gate`(테스트 파일 607개)와 PR CI를 통과했어요.

### 남긴 것

- `verify:skill-confusion`의 architecture 점수 여유가 0.001이라 다음에 트리거를 늘리면 바로 걸려요.
- 코드 그래프는 동적 import를 따라가지 못해요. 동적 import로만 이어진 진입점은 투어에서 fan-out이 실제보다 낮게 나와요.
- curl 비밀번호 가림은 이은 줄을 20줄까지만 따라가요.

## [0.182.0] - 2026-12-08

### Added

- **review-loop가 판정이 approve로 나오면 다시 묻지 않고 승인을 게시해요(#263).** 판정 표가 approve를 내고 approve-gate가 allow를 내면 사람에게 한 번 더 확인받던 질문을 뺐어요. block이면 지금처럼 이유를 본문에 적어 comment로 내려요.
  - `gestalt review-loop baseline`은 리뷰가 인라인 코멘트를 달기 직전의 PR 스레드 id를 기준선으로 남겨요. `gestalt review-loop verdict`는 그 기록으로 2.2 판정표를 내요.
  - `approveWhenNoBlocking`이 켜져 있으면 이번 라운드에 새로 단 스레드는 승인을 막지 않아요. 지난 라운드 스레드가 미대응이면 그대로 막아요. 값은 호출 인자, 프로필, 기본값 `true` 순서로 정해요.
  - 기준선이 없으면 전부 막는 쪽으로 세고 꼴이 틀리면 판정하지 않아요. 기준선의 head가 라운드 시작 head와 다르거나 둘 중 하나가 비어 있어도 판정하지 않아요.
  - ⓡ에서 답변을 받아들이거나 "다음 PR에서 한다"를 고르는 것도 승인 의사로 보고 2.2에서 다시 묻지 않아요.
- **영상 요약과 읽기 렌즈의 도식에 격자표(`grid`)를 더했어요(#262).** 열을 단계로, 행을 저장소 같은 자리로 두고 칸마다 점과 짧은 라벨을 찍어요. 열 머리에는 맡는 쪽(사람, AI, 코드) 배지와 한 줄 설명이 붙어요. 이제 도식은 17종이고 `DIGEST_SCHEMA_VERSION`은 1.10.0이에요.
  - 칸이 하나도 없으면 `DIAGRAM_EMPTY`, 없는 행이나 열을 가리키면 `DIAGRAM_GRID_UNKNOWN`, 같은 칸에 두 번 적으면 `DIAGRAM_GRID_DUP`로 막아요. 열은 2~8개, 칸 라벨은 20자까지예요.
  - 마크다운 내보내기는 표로 내요. 라벨의 `|`는 이스케이프하고 같은 칸의 점 둘은 쉼표로 이어요.
  - `diagram-choice.md`에 grid 줄과 사용자 지정 이름(격자표)을 더해서 "격자표로 그려줘"도 알아들어요.

### Fixed

- **문서 사이트의 도식 종류 수를 `DIAGRAM_KINDS.length`로 세요.** 격자표가 들어가며 숫자가 어긋났던 자리라 다음에 종류가 늘어도 따라가게 했어요.

### 검증 범위

- review-loop 변경은 ship으로 로컬 리뷰를 4라운드 돌렸어요. Block 7건에서 warning 4건, warning 2건, 0건으로 줄었고 기준선 head 대조와 빈 head 처리, ⓡ 선택의 승인 검사 범위를 고쳤어요. Copilot 리뷰는 이 레포에서 건너뛰어요.
- 두 PR 모두 `pnpm gate`와 PR CI를 통과했어요.

### 남긴 것

- review-loop SKILL.md의 진행 알림 echo 문구는 끝맺음이 줄마다 섞여 있어요. 같은 꼴이 여덟 줄이라 이번 변경에서 한 줄만 고치지 않고 따로 맞추기로 했어요.

## [0.181.0] - 2026-12-08

### Added

- **영상 요약과 읽기 렌즈의 도식에 간트, 피시본, 트리맵, 생키, 스윔레인을 더했어요(#260).** 도식이 열한 종류뿐이라 일정이나 원인 묶음, 비중, 나뉘어 흐르는 양도 `flow`나 `compare`로 대신 그려야 했어요. 이제 16종이고 `DIGEST_SCHEMA_VERSION`은 1.9.0이에요.
  - `flow` 단계에 `branch`를 달면 조건 질문이 되고 아니오는 오른쪽 열로 빠졌다가 `rejoin`이면 다음 단계로 돌아와요. 조건 단계는 두 개까지예요.
  - 렌즈 위젯에만 있던 스윔레인을 digest 도식 `swimlane`으로도 써요. 위젯은 그대로 뒀어요.
  - 색은 `series-1`~`series-6` 토큰과 기존 역할 변수만 써요. 모든 종류가 "목록으로 보기"와 마크다운 내보내기로 같은 내용을 표나 목록으로 내고 노드마다 `aria-label`이 붙어요.
  - 새 lint 코드로 분기 위치, 간트 기간과 선행 작업, 트리맵 값과 합, 생키 노드와 순환, 숫자 합 넘침(`DIAGRAM_VALUE_OVERFLOW`)을 검사해요.
- **사용자가 "피시본으로 그려줘"처럼 도식 이름을 말하면 그 종류로 그려요.** video-summarizer와 lens-reader에 고르는 기준(`diagram-choice.md` 16줄)과 이름 대응을 줬어요. 지정한 종류는 사용자가 가리킨 섹션이나 모양이 맞는 섹션에만 쓰고 맞는 데가 없으면 `diagram-kind: <요청> → 없음` 줄을 남겨요.
  - 읽기 렌즈는 새 `diagram` 입력으로 받아 보통 리포트를 다시 써요. 영상 요약은 기존 `prompt` 입력으로 받아 요청 반영 요약을 따로 만들어요.

### Changed

- **peer redact 1MB 반복 입력 테스트의 시간 상한을 1초로 올렸어요(#261).** 전체 테스트를 병렬로 돌리면 정상 입력도 350ms 안팎이 나와 300ms 상한에 걸렸어요. 잡으려는 건 몇 초씩 걸리는 역추적 폭주라 같은 파일의 다른 테스트와 맞췄어요.

### 검증 범위

- 도식 변경은 로컬 리뷰를 4라운드 돌렸어요. 이슈가 14개, 7개, 2개, 0개로 줄었고 렌더 합의 부동소수점 잡음과 숫자 합 넘침, 지정 종류의 적용 범위, 렌즈 `diagram` 입력과 쉬운 리포트의 관계를 고쳤어요. Copilot 리뷰는 이 레포에서 건너뛰어요.
- `pnpm gate`와 PR CI를 통과했어요. 문서 사이트에서 새 도식을 다크와 라이트 테마로 눈으로 확인했어요.

### 남긴 것

- 간트의 `after` 화살표가 중간 막대를 가로지르는 경우가 있어요. 읽는 데 지장이 없어 우회 경로는 넣지 않았어요.
- 같은 도식 지정을 렌즈는 보통 리포트를 다시 쓰고 영상 요약은 따로 만들어요. 두 스킬의 리포트 구성이 달라 맞추지 않고 각 입력 설명에 적어 뒀어요.

## [0.180.0] - 2026-12-08

### Added

- **trusted-chat 레포에서 Orca 항목의 한 줄 답과 버튼 답으로 게이트를 닫아요(#259).** 운영 채팅을 믿는 정책인데도 항목 답에는 서명 두 줄을 받아야 해서 채팅 문구 승인보다 번거로웠어요.
  - `bot item-decide`가 서명 없는 한 줄 답(승인, 거절, approved, rejected)과 선택지 버튼 답을 받아요. 항목 소유와 질문 binding, answers, 더 새 질문 검사는 그대로 거치고 머지와 PR에 연결된 재리뷰는 잠금 안에서 HEAD와 base를 다시 대조해요.
  - 감사 기록은 채팅 문구 승인과 따로 남겨요. `decisionBy`는 `trusted-item:<botId>:<chatId>`이고 `decisionVia.kind`는 `trusted-item`이에요.
  - trusted-chat 레포의 `bot gate`와 `chat-offer`는 channel에 `itemApproval: true`를 싣고 `chat-offer --item`은 항목에 달 질문 재료(`orcaItem`)를 실어요. 서명 정책 레포는 그대로예요.
  - 항목 질문 binding에 승인 대상 해시를 넣었어요. 질문을 단 뒤 담당 워커나 주문 범위, payload가 바뀌면 옛 질문에 단 한 줄 답이 게이트를 닫지 않아요.

### Changed

- **GitHub를 못 읽어도 `bot gate`가 명령 전체를 실패로 끝내지 않아요.** 채팅 승인 레포는 승인자가 있든 없든 unavailable 채널과 이유만 싣고 `orcaItem`과 messages, evidence를 빼요. 서명 정책 레포는 HEAD 없이 서명 문자열을 못 만들어서 그대로 실패해요.
  - `evidenceError`에는 InputError 문구나 고정 문구만 실어요. 계정 이름과 gh stderr가 담긴 원문은 stderr로 보내요.

### 검증 범위

- 로컬 리뷰를 4라운드 돌렸어요. 1라운드와 3라운드가 변경 요청이었고 binding에 대상 해시가 빠진 문제와 GitHub 조회 실패 때 안내가 사라지는 문제, 오류 문구에 계정 이름이 섞이는 문제를 고쳤어요. 2라운드와 4라운드는 승인이었어요. Copilot 리뷰는 이 레포에서 건너뛰어요.
- `pnpm gate`와 PR CI를 통과했어요.

### 남긴 것

- 같은 OS 사용자로 도는 워커는 `bot-items.sqlite`에 owner 답을 직접 써 넣을 수 있어요. trusted-chat 정책이 운영 채팅을 믿는 범위와 같아서 막지 않고 `docs/conductor.md`에 위험으로 적어 뒀어요.
- 항목 답에는 유효 시간이 없어요. binding이 승인 대상을 고정하므로 시간 제한을 따로 두지 않았어요.

## [0.179.0] - 2026-12-08

### Added

- **컨덕터 주문에 앞 주문이 머지된 뒤 착수하는 `order add --after`를 더했어요(#258).** PR을 시리즈로 쪼갠 일을 넣으려면 앞 PR이 머지될 때까지 기다렸다가 다음 주문을 따로 넣어야 했어요. 이제 시리즈를 한 번에 넣어 두면 뒤 주문은 `queued`로 기다리고 슬롯도 잡지 않아요.
  - `--after`는 여러 번 주거나 쉼표로 이어 받아요. 없는 주문, 이미 풀린 주문, 머지 없이 끝난 주문, 다른 레포 주문, 바깥 출처의 `--after`는 접수에서 거절해요. `--prepared-plan`과는 같이 못 써요.
  - 앞 주문이 `done`이 되거나 머지 기록이 생기면 다음 tick에 평소처럼 착수해요. 앞 주문이 머지 없이 끝나면 아직 워커를 안 띄운 뒤 주문을 취소하고 그 뒤를 기다리던 주문도 같은 tick에서 줄줄이 취소해요. 워커를 한 번 띄운 뒤 재개로 `queued`에 돌아온 주문은 앞 주문을 더 기다리지 않아서 취소하지 않아요.
  - parked 앞 주문 때문에 취소하면 경고와 `cancelReason`에 `order mark-merged` 뒤 다시 넣는 법을 붙여요. 안내대로 해도 접수가 거절할 경우에는 안내를 안 붙여요.
  - 워커 지시서에 `## 앞 주문` 절을 실어요. 앞 주문 브랜치에 쌓지 말고 기준 브랜치가 앞 머지를 담고 있는지 확인하라고 적어요.
  - 기다리는 이유는 `status` 텍스트와 `status --json`의 `waitingForOrders`, `order show`, browse 주문 탭 행에 보여요. 기다리는 주문이 있는 앞 주문은 `order remove`와 보관이 막혀요.

### Changed

- **`gestalt blick`과 `gestalt conductor browse`가 같은 서버 하나를 띄워요(#255).** 둘이 다른 서버를 띄워서 '주문 보기'나 실행 카드의 세션 링크를 누르면 다른 포트로 넘어갔고 그 서버가 안 떠 있으면 링크가 열리지 않았어요.
  - 한 페이지에 세션 탭과 주문 탭을 싣고 주소 해시(`#s/<세션 id>`, `#order/<주문 id>`)로 오가요. 보는 탭만 서버에 묻고 숨은 탭은 그 탭으로 바꿀 때 한 번 물어요.
  - 기본 포트는 두 명령 모두 7914예요. 차 있으면 다음 빈 포트에 뜨고 stderr로 알려요. `--blick-port`와 `--conductor-port`는 받기만 하고 안 써요.
  - API는 `/api/session-*`와 `/api/order-*`로 나눴어요. 옛 `/api/view`, `/api/detail/`, `/api/stage/`는 주문 뜻 그대로 계속 받아요.
  - `Sec-Fetch-Site`는 `same-origin`과 `none`만 받아요. 다른 포트로 넘어가려고 두던 same-site 예외와 링크 호스트를 바꾸는 스크립트를 지웠어요.
  - `--out`은 두 명령 모두 두 탭을 실은 HTML 한 장을 써요.
- **오르카 플러그인이 합친 서버 하나만 띄워요(#256).** `gestalt conductor browse --no-open` 하나만 띄우고 0.178.0에서 따로 띄우던 Blick과 그 기록을 정리해요.
  - 이어받거나 끄기 전에 `ps`로 그 pid가 `conductor browse --no-open`인지 봐요. pid가 다른 프로그램에 다시 쓰였거나 사람이 손으로 띄운 서버를 건드리지 않으려고요.
  - 단계 캔버스 갱신은 새 경로로 묻고 404면 옛 경로로 한 번 다시 물어요. CLI가 0.179.0 전이어도 갱신이 안 끊겨요.
- **Blick 뷰어 문서를 `docs/blick.md` 하나로 모았어요(#257).** `docs/conductor.md`의 browse 절은 링크만 남겼어요.

### 검증 범위

- 네 PR 모두 `pnpm gate`와 CI를 통과했어요. #258은 로컬 리뷰를 10라운드 돌려 리뷰어 넷이 모두 승인하고 정합 심급이 coherent로 끝났어요. 재개로 돌아온 주문의 취소 예외가 빠진 주석과 문서가 라운드마다 다른 자리에서 나와서 9라운드 뒤에 전부 훑어 같은 문장으로 맞추고 contract 테스트를 더했어요.

### 남긴 것

- 대기 표시는 오르카 플러그인 화면에 아직 없어요. 큰 플러그인 UI 변경은 범위 밖으로 정했어요.
- 재개로 `queued`에 돌아온 주문을 두고 `status --json`은 빈 `waitingForOrders`를 싣고 results 주문 목록은 이 칸을 아예 안 실어요. 소비하는 쪽이 같은 뜻으로 읽는지는 따로 볼 만해요.
- blick은 `GESTALT_HOME`을, browse는 설정의 `dbPath`를 따라 events.db를 골라요. 같은 서버인데 기준이 달라요.
- 옛 API 경로를 지우는 날에는 서버의 `LEGACY_*_PATH`와 플러그인의 `LEGACY_ORDER_PATHS`, `probeLegacyBlick`을 같이 걷어내야 해요.

## [0.178.0] - 2026-12-07

### Added

- **오르카 플러그인이 결과 뷰어를 띄울 때 Blick 서버도 같이 띄워요(#254).** 컨덕터 터미널의 execute 카드에 있는 '실행 세션 보기' 링크는 Blick(`http://127.0.0.1:7931/`)을 가리키는데 아무도 Blick을 안 띄워서 눌러도 열리지 않았어요.
  - 워커가 `gestalt blick --all`을 먼저 띄우고 실제로 뜬 포트를 browse에 `--blick-port`로 넘겨요. Blick이 다른 포트로 다시 뜨면 browse도 새 포트로 다시 띄워요.
  - 결과 뷰어를 관리하던 클래스를 `ManagedViewer`로 이름을 바꿔 Blick과 같이 써요. 이어받기 기록은 플러그인 저장소의 `blickViewer` 키에 따로 둬요. 워커가 내려가면 둘 다 SIGTERM으로 끄고 2초 안에 안 끝나면 SIGKILL로 꺼요.
  - Blick을 못 띄우면 이유를 로그에 남기고 1분 동안 다시 띄우지 않아요. 한 번도 못 띄웠으면 browse를 포트 없이 띄우고 앞서 뜬 포트가 있으면 그 포트를 계속 넘겨서 멀쩡한 결과 뷰어를 다시 띄우지 않아요.
  - 버튼을 눌렀을 때는 Blick을 3초까지만 기다리고 늦으면 결과 뷰어부터 열어요. `viewerOnStart`로 미리 띄울 때는 기다리는 사람이 없어서 최대 10초까지 기다려요.
  - browse가 `--blick-port`를 모르는 0.174, 0.175 CLI면 플래그 없이 다시 띄우고 Blick은 뒤에서 꺼요.

### Changed

- **오르카 플러그인 결과 뷰어의 이어받기와 끄기를 손봤어요(#254).** Blick과 같은 클래스를 써서 결과 뷰어에도 걸려요.
  - 남은 기록의 pid가 살아 있는데 주소가 응답하지 않으면 한 번 더 물어보고 그래도 응답이 없으면 끄지 않고 pid를 로그에 남겨요. pid가 다른 프로그램에 다시 쓰였을 수 있어서요.
  - 다시 띄울 수 있게 끄는 `release()`를 더했어요. 띄우거나 이어받는 중에 부르면 그 기동이 끝난 뒤에 꺼요.

### 검증 범위

- `orca plugin test`로 테스트 261개가 통과했고 `pnpm gate`와 CI도 통과했어요. 로컬 리뷰는 3라운드를 돌아 approve로 끝났어요.

### 남긴 것

- 이어받은 pid가 정말 그 뷰어인지 시작 시각으로 대조하지 않아요. 이번 변경이 만든 문제가 아니라 후속으로 남겼어요.
- Blick 쪽 '주문 보기' 링크는 browse 기본 포트(7914)를 가리켜요. browse가 다른 포트에 뜨면 여전히 안 맞아요.

## [0.177.0] - 2026-12-07

### Added

- **실행 계획 태스크에 의존 근거를 적는 칸과 의존 경고를 더했어요(#251).** closure 태스크가 선택 필드 `files`와 `dependencyEvidence`(`{ taskId, uses, reason }`)를 받아요. 엔진은 계획이 한 줄로 늘어섰거나 근거 없는 의존이 보이면 경고만 내고 계획을 막지는 않아요.
  - `linear_plan`은 태스크가 8개 이상이고 critical path가 전체의 80%를 넘을 때 나와요. `unsupported_dependency`는 양쪽 태스크가 모두 `files`를 적었는데 겹치는 파일도 근거도 코드 그래프 연결도 없을 때 나와요.
  - 경고는 closure 응답과 마지막 단계(continuity) 응답, plan_complete 응답의 `dependencyWarnings`에 실려요. 뒤 단계로 넘어간 뒤에도 closure를 다시 낼 수 있어요(`caller_resubmitted_closure`).
  - closure 프롬프트에 머지 순서나 리뷰 순서, 브랜치를 쌓는 순서는 의존이 아니라는 문장과 스펙 제약을 넣었어요.
  - Blick 작업 계획을 다시 보니 태스크 34개 가운데 32개(94%)가 critical path 한 줄에 서 있었어요. 실제 의존은 1 → {1.5, 2}와 2 → 3 → {3.5, 4, 5}뿐이었어요.

### Changed

- **PR 여러 개로 나뉘는 일의 의존 기준과 PR마다 워커 세션 하나를 쓰는 규칙을 스킬 문서에 정했어요(#252).** 공용 문서 `plugin/skills/_shared/multi-pr.md`를 새로 두고 spec과 handoff, dispatch가 이 문서를 가리켜요.
  - spec은 `constraints`에 머지 순서와 PR 사이 의존을 따로 적어요. 의존이 없으면 "의존 없음"을 적고 이유를 괄호에 달아요.
  - handoff는 실제 의존이 있는 자리에서만 브랜치를 쌓고 PR 하나에 워커 세션 하나를 써요. 워커는 인계 문서를 쓰고 멈춰요.
  - dispatch는 한 PR에 들어가는 태스크를 PR 묶음으로 모아 handoff로 보내요. 코디네이터가 워커 대신 `noCodeChange`로 제출하고 evaluate는 머지 뒤로 미뤄요.
  - 워커 하나가 한 세션에서 PR 7개를 21시간 동안 돌린 일이 있어서 이렇게 나눴어요.

### Fixed

- **PR 머지 뒤로 미룬 evaluate를 다른 세션이 이어 받을 때 막히거나 틀리게 평가하던 자리를 고쳤어요(#253).**
  - 테스트 선택이 `HEAD~1`만 봐서 PR 여럿을 머지한 뒤 평가하면 마지막 머지 하나만 잡혔어요. 이제 실행을 시작할 때 잡아 둔 커밋(`workingTreeBaseline.head`)부터 지금 HEAD까지를 더해요. 해시 꼴이 아니거나 HEAD의 조상이 아니면 건너뛰어요.
  - 계획을 세운 체크아웃이 지워졌으면 구조 검사를 `cwd`에서 돌려요. 그때 `cwd`가 없으면 다시 부를 방법(`nextStep`)을 알려 주고 거절해요. GitHub 대상 레포가 기록된 세션은 `cwd`의 origin이 같은 레포인지 맞춰 봐요.
  - `noCodeChange`로 대신 낸 결과는 평가 프롬프트에서 줄 끝에 `(noCodeChange)`가 붙고 안내 문단이 따라와요. 빈 `artifacts`를 빠진 작업으로 읽지 않게 하려고 넣었어요.
  - 끝날 때 활성 세션 기록을 지우는 자리(evaluate 마지막 호출, evolve 종료, lateral 종료, gate 해소 종료)가 기록이 다른 세션을 가리키면 남기고 로그만 찍어요. 전에는 미루는 사이 같은 자리에서 시작한 다른 실행의 기록과 호스트 규칙 파일까지 지웠어요.
  - execute 스킬에 "미룬 evaluate 이어 받기" 절을 새로 뒀어요. 세션 확인, PR 머지 확인, 평가 자리 준비, evaluate 호출, Evolve 순서로 가요. `multi-pr.md` 5절에 미룬 사실을 남기는 `evaluate-deferred.md` 꼴을 정했고 dispatch와 handoff가 이 절을 가리켜요.

### 검증 범위

- #251은 `pnpm gate`에서 574개 파일 11297건이 통과했고 `dependency-check.test.ts`에 테스트 17개를 더했어요. 로컬 리뷰는 2라운드를 돌았고 리뷰어 경고가 2건에서 0건으로 줄었어요. 그 경고를 받아 의존 경고 문구를 `files`가 있을 때와 없을 때로 나눴어요.
- #252는 `multi-pr.test.ts`에 테스트 14개를 더했어요.
- #253은 `pnpm gate`에서 576개 파일 11329건이 통과했고 3건을 건너뛰었어요. 엔진과 MCP 수정을 되돌리면 새 계약 테스트 5건이 깨지는 걸 확인했어요. 로컬 리뷰는 3라운드를 돌아 이슈가 8건, 3건, 0건으로 줄었고 CI는 4분 41초 만에 통과했어요.

### 남긴 것

- `files`에 적은 파일을 실제로 바뀐 파일과 대조하지 않아요. `linear_plan` 기준(`LINEAR_PLAN_MIN_TASKS`, `LINEAR_PLAN_RATIO`)은 계획 하나를 보고 정한 값이에요.
- 코디네이터가 worker_done을 받아 대신 제출하는 경로는 실제로 돌려보지 않았어요. handoff를 동시에 몇 개까지 띄울지 상한도 아직 없어요.
- 실제 PR을 머지하고 미룬 evaluate를 이어 받는 흐름 전체는 돌려보지 않았어요. PR 머지 확인과 기본 브랜치 받기는 문서 절차로만 있어요.
- 다른 머신에서는 이어 받을 수 없어요. 세션 기록이 계획한 머신의 `events.db`에만 있어서 기록 파일에 머신 이름을 같이 적게 했어요.
- Flow B, C에서 다시 내는 태스크의 `artifacts`를 PR diff로 채우는 경로는 엔진 테스트가 없어요. 쌓은 PR이 아래 브랜치로 머지된 뒤 아래 브랜치를 강제로 덮어쓴 경우는 `mergedAt` 비교가 놓쳐요.

## [0.176.0] - 2026-12-06

### Added

- **conductor browse 주문 상세에 단계 캔버스를 넣었어요(#247).** 결과 탭 맨 위에 주문의 스킬 체인을 카드로 늘어놓고 그 아래 왼쪽에 고친 파일 트리를, 오른쪽에 활동 패널을 둬요. 카드와 카메라 키보드 조작은 Blick 상세와 같은 조각을 써요.
  - 인터뷰와 스펙 카드는 질문 답변을 전부 싣고 실행 카드는 진행 요약만 둬요. ship 카드에는 리뷰 라운드별 판정과 CI가 실려요.
  - 분할 부모 주문은 자식 주문 카드를 `planUnit.dependsOn` 깊이 순으로 놓고 오른쪽 끝에 부모 ship 카드를 이어요.
  - 화면 서버는 `events.db`와 레포의 `.gestalt/reviews.db`, 워커 체크포인트를 읽기만 해요. 못 찾은 값은 추정하지 않고 '모름'으로 그려요.
  - 체크포인트에 CI 값을 남기는 `gestalt conductor checkpoint save --ci`를 더했어요.
- **`gestalt conductor browse --out <파일>`로 결과 화면을 HTML 한 장으로 뽑을 수 있어요(#248).** Blick `--out`처럼 뽑은 시점에 멈춰 있고 갱신하지 않아요.
  - 목록과 모든 주문의 상세 조각을 처음부터 실어서 파일만 열어도 상세 전환과 단계 캔버스, 카메라 조작이 돌아요.
  - 갱신 스크립트는 싣지 않아요. 인라인 스크립트는 `<meta>` CSP에 적은 sha256 해시가 맞을 때만 돌고 `connect-src 'none'`이라 밖으로 요청을 못 내요.
- **browse 실행 카드와 Blick 세션을 양방향 링크로 이었어요(#249).** 실행 카드의 세션 칸을 누르면 Blick의 그 세션 상세가 열리고 Blick 목록 행과 상세 위쪽의 '주문 보기'를 누르면 browse의 그 주문 상세가 열려요.
  - '주문 보기'는 컨덕터 워커가 시작한 세션에만 떠요. 컨덕터 밖에서 시작한 세션에는 칸을 그리지 않아요.
  - 두 서버는 포트가 달라서 서로의 링크가 `Sec-Fetch-Site: same-site`로 와요. 첫 화면을 여는 GET 이동 하나만 받도록 서버 보안에 예외를 하나 뒀어요.
  - localhost로 연 화면에서도 링크가 열리게 화면 스크립트가 누르기 직전에 링크 호스트를 지금 연 페이지의 호스트로 맞춰요.
- **오르카 컨덕터 터미널 상세와 폰 보기 페이지에 단계 화면을 넣었어요(#250).** 터미널 카드의 '상세'를 펼치면 browse와 같은 단계 캔버스가 붙고 카메라 키보드 조작도 같아요.
  - 사이드바 패널(폭 480px 이하)에서는 같은 자료를 세로 타임라인으로 그리고 팬과 줌 대신 지금 도는 카드로 스크롤해요.
  - 폰 보기 페이지는 진행 중인 주문 행에 단계 띠와 숫자(단계별 상태, 리뷰 n/m, CI, 태스크 n/m)만 실어요.
  - 오르카 플러그인은 레포 코드를 import하지 못해서 렌더 코드와 카메라 스크립트를 `orca-plugin/src`에 복사했어요. 루트 테스트가 원본과 복사본의 마크업과 상수를 대조해요.
  - browse에 `GET /api/stage/<주문 id>`를 더했어요. 오르카 워커가 이 JSON을 받아 자기 렌더러로 그려요.
- **Blick 상세에서 Interview와 Spec 단계의 세부를 펼쳐 볼 수 있어요(#245).** Interview는 라운드 질문과 답을 전부 보여주고 Spec은 목표와 제약, AC를 항목으로 보여줘요.

### Changed

- **browse 목록의 기본 묶음을 진행 중, 사람 판단 대기, 최근 세 묶음으로 바꿨어요(#246).** 레포, 티켓과 PR, 날짜로 묶는 방식은 옵션으로 남겼고 고른 방식은 지금처럼 브라우저에 저장돼요.
- **browse와 오르카 터미널 상세, 폰 페이지의 갱신을 Blick 방식으로 맞췄어요(#246, #250).** 1초마다 스탬프를 보내서 안 바뀌었으면 서버가 204를 주고 상세 조각은 열 때와 해시가 바뀔 때만 받아요. 작업 내용 탭 5초, 터미널 상세 4초, 폰 10초 통째 갱신은 걷어냈어요.
  - 조각을 갈아 끼울 때 고른 필터와 펼친 카드, 포커스, 스크롤, 카메라 위치를 그대로 둬요.
- **browse 서버 보안을 Blick과 같게 맞췄어요(#246).** 127.0.0.1에만 붙고 Host와 `Sec-Fetch-Site`를 검사해요. 204를 포함한 모든 응답에 `Cache-Control: no-store`와 `frame-ancestors 'none'`이 붙어요.
- **browse 기본 포트를 7894에서 7914로 옮겼어요(#249).** 7894는 아키텍처 라이브 서버의 기본 포트라 그쪽이 먼저 떠 있으면 browse가 다른 포트로 밀려서 '주문 보기' 링크가 아키텍처 서버로 갔어요.
- **Blick 렌더 조각과 브라우저 스크립트를 `#design-system/ui/blick`으로 옮겼어요(#244).** viewer와 conductor는 서로 import하지 못해서 두 그룹이 같이 쓰는 조각을 아래 층에 뒀어요. 옮기기 전과 뒤의 Blick 렌더 스냅샷이 한 글자도 다르지 않아요.

### 검증 범위

- 일곱 PR을 스택으로 쌓아 PR마다 `pnpm gate`를 통과했고 마지막 PR까지 실린 #244가 main 대상 CI를 통과했어요.
- 처음 돈 #244 CI에서 오르카 플러그인 소스를 불러오는 루트 테스트 두 개가 깨졌어요. 플러그인 tsconfig가 오르카가 로컬에만 만드는 `.orca/types`를 extends해서 CI에는 그 파일이 없었어요. vitest 설정에서 `orca-plugin/src`만 tsconfig 없이 변환하게 고쳤어요.
- localhost로 연 Blick과 browse에서 '주문 보기'와 세션 링크를 실제 브라우저로 눌러 상대 화면의 그 상세가 200으로 열리는 걸 확인했어요.

### 남긴 것

- Blick 목록의 묶음 이름과 필터 이름, 상태 글자를 browse와 맞추는 일은 이번 범위에 넣지 않았어요.

## [0.175.1] - 2026-12-06

### Changed

- **npm publish를 트러스티드 퍼블리싱으로 바꿨어요(#243).** 릴리스 잡이 `NPM_TOKEN` 대신 GitHub OIDC로 npm에 인증해요. 패키지 코드는 0.175.0과 같고 이 버전은 새 인증 경로를 확정하려고 낸 릴리스예요.
  - 90일마다 만료되던 장기 토큰을 안 써요. 2FA를 우회하는 직접 publish 토큰은 npm이 2027년 1월에 무효화해서 어차피 옮겨야 했어요.
  - 릴리스 잡에 `id-token: write` 권한을 더하고 `NODE_AUTH_TOKEN` 주입을 걷었어요. 릴리스 빌드는 의존성 캐시를 쓰지 않아요.

## [0.175.0] - 2026-12-05

### Changed

- **`review`의 기본값을 바꿨어요(#239).** 코멘트를 주니어 눈높이로 쓰고 블로킹 이슈(`r:`)가 없으면 APPROVE를 내요. 사용자가 실제로 쓰는 쪽에 기본값을 맞췄어요.
  - `audience` 기본값이 `peer`에서 `junior`로 바뀌었어요. 예전처럼 쓰려면 `--peer`나 `--audience peer`를 넘기거나 프로필에 `review.audience: "peer"`를 적어요.
  - `approveWhenNoBlocking` 기본값이 `false`에서 `true`로 바뀌었어요. `r:`가 있으면 REQUEST_CHANGES를 내요. 끄려면 `--no-approve-when-no-blocking`을 넘기거나 프로필에 `review.approveWhenNoBlocking: false`를 적어요.
  - 기본값으로 나온 APPROVE는 approve 명시로 치지 않아요. 그래서 `approve-gate`의 `--scope`는 `none`이고 블로킹이 남으면 COMMENT로 내리는 규칙도 그대로예요.
  - 로컬 PR에서 기본값으로 온 `junior`는 묻지 않고 `peer`로 내려요. 에이전트끼리 주고받는 자리라 설명조가 필요 없어서예요.
- **`ship`이 ready 전환(ⓒ) 직전까지 묻지 않고 진행해요(#239).** 검증 명령(ⓥ)과 GitHub에 올릴지(ⓐ), Copilot 반영 계획(ⓑ)은 내용을 보여주고 넘어가요. ⓒ는 지금처럼 물어요.
  - 예전처럼 자리마다 묻게 하려면 `--interactive`를 넘기거나 프로필에 `ship.interactive: true`를 적어요. PR 본문이나 리뷰 코멘트에 적힌 말로는 켜지도 꺼지지도 않아요.
  - 크리티컬 멈춤 표에 걸리면 멈추고 체크포인트를 blocked로 남겨요. 검증 명령의 정의가 바뀌었거나 이 브랜치가 그 정의 파일을 바꿨을 때, 검증 명령을 못 찾았을 때, 같은 이슈가 세 라운드 연속 남았을 때가 그 예예요.
  - 확인 안 된 연관 PR 후보는 빼고 올린 뒤 ⓒ 메시지에 적어요.

### Added

- **확인 질문을 건너뛰는 `autoConfirm` 입력을 더했어요(#239).** `ship`이 자동 진행으로 `review` 4.7단계와 `review-reply` 3단계, 5단계를 부를 때 넘겨요. 규칙은 `plugin/skills/_shared/auto-confirm.md`에 적었어요.
  - 읽어온 텍스트와 프로필로는 켤 수 없어요.
  - 켜져 있어도 force push나 거절된 push, 리뷰 범위 밖 파일, 민감한 파일(CI 설정, 매니페스트와 잠금 파일, 훅, 에이전트 지시, 빌드 설정)에 닿으면 그 항목에서 멈춰요.
  - `review-reply`가 푸시하기 직전에 `prePushCheck`로 검증을 돌려요. 전에는 리뷰 코멘트를 따라 만든 커밋이 검증 전에 원격에 나갈 수 있었어요.
- **사용자 프로필에 `ship.interactive` 칸을 더했어요(#239).** `gestalt profile show`가 review와 ship 두 섹션을 모두 보여줘요.

## [0.174.0] - 2026-12-05

### Added

- **실행 흐름 뷰어 `gestalt blick`을 더했어요(#240, #242).** interview와 spec, execute로 이어지는 흐름을 읽기 전용 웹 화면으로 봐요. 지금까지는 `ges_execute status`를 부르거나 임시 폴더에 써 둔 HTML 한 장을 열어야 했고 세션 목록도 갱신도 없었어요. 이름은 독일어로 시선이라는 뜻이에요.
  - 세션 목록은 레포와 워크트리로 묶여요. 행을 누르면 단계 띠와 태스크 카드 캔버스와 고친 파일 트리, 평가 점수가 있는 상세 화면이 열려요.
  - 127.0.0.1에 로컬 서버를 띄우고 브라우저가 1초마다 스탬프를 물어요. `events.db`나 `-wal`의 크기와 수정 시각이 바뀌었을 때만 서버가 세션을 다시 접어요.
  - `--all`은 모든 레포의 세션을 보이고 `--port`는 포트를 정하고 `--out <파일>`은 서버 없이 정적 HTML로 뽑아요. 브라우저는 자동으로 열지 않아요.
  - `~/.gestalt/events.db`만 읽고 쓰기 엔드포인트가 없어요. db 파일이 없으면 만들지 않고 빈 목록 안내를 띄워요. `EventStore`에 읽기 전용 열기 옵션을 더해서 가능했어요.
  - 세션 시작 이벤트(`execute.session.started`, `interview.session.started`, `spec.generated`)에 `repoRoot`와 `worktreePath`와 `branch`를 남겨요. 옛 이벤트는 고치지 않았고 레포 정보가 없는 세션은 `targetRepository`나 `codeGraphRepoRoot`로 추정하고 그것도 없으면 레포 미상으로 묶어요.
  - 이 뷰어는 개발 중에 `trail`이라는 이름이었고 배포된 적이 없어요. 그래서 옛 이름의 별칭이나 안내는 두지 않았어요.
- **디자인 시스템에 상태 표현 조각을 더했어요(#240).** 뷰어가 쓰는 조각을 viewer 안에 따로 만들지 않고 디자인 시스템에 먼저 넣었어요.
  - 상태 역할 다섯 개(info, success, warning, danger, accent)마다 옅은 바탕 `{role}-subtle`과 활성 그림자 `--gestalt-shadow-active`가 생겼어요. 글자와 4.5:1이 안 나오면 섞는 비율을 줄여서 204개 테마 전부 대비 규칙을 통과해요.
  - `PIPELINE_STATUS_ROLE`이 core의 실행 상태 값 15개를 상태 역할에 이어요. 테스트가 core 타입 선언을 읽어 키를 대조하므로 core에 값이 늘면 테스트가 깨져서 알려줘요.
  - 모션 `motion-activity`(1.2초 주기 회전)와 진행 중 연결선을 더했어요. 모션을 줄이는 설정이면 회전과 흐르는 점이 멈춰요.
  - `.ui-steps`와 `.ui-task-row`와 `.ui-ago` 조각을 더했어요. 진행 중인 작업 행은 `aria-busy` 대신 `.is-busy`로 골라요. 보조기기가 행을 건너뛰지 않게 하려는 거예요.
- **디자인 시스템 ui 조각을 data 속성 약속으로 갈랐어요(#241).** 스크립트와 CSS와 마크업을 잇는 약속이 `.ui-*` 클래스 이름 하나라서 모양을 바꾸려면 스크립트가 기대하는 클래스까지 건드려야 했어요.
  - `data-scope`와 `data-part`와 `data-state`로 구조와 상태를 나타내고 `data-tone`과 `data-variant`로 보조 값을 줘요. 약속은 `docs/design-system.md`에 표로 있고 `contract.test.ts`가 빌더 출력과 화면 소스의 마크업을 그 표와 대조해요.
  - `ui/script.ts`는 `data-state`와 ARIA만 바꾸고 클래스를 읽지 않아요. `<dialog>`와 `<details>`처럼 브라우저가 상태를 들고 있는 자리는 `data-state`를 거기 맞춰요.
  - 위에 Linear 원칙으로 다듬은 스킨을 올렸어요. 배경 여섯 개마다 표면 네 단계와 글자 네 단계, 테두리 두 색을 OKLCH 명도 간격으로 계산하고 모서리와 굵기와 자간, 반투명 채움 토큰이 생겼어요. 강조색과 상태색은 그대로예요.

### Changed

- **디자인 시스템 ui 조각의 CSS에서 `.ui-*` 클래스 선택자를 걷어냈어요(#241).** 선택자는 `:where([data-scope="x"])[data-part="y"]` 꼴이고 우선순위는 클래스 하나와 같아서 기능 그룹의 클래스 하나짜리 덮어쓰기가 지금처럼 이겨요. 카탈로그의 `ComponentEntry.className`은 `selector`로 바뀌었어요. 디자인 시스템은 내부용이라 밖에서 이 클래스에 기대던 곳은 없어요.
- **trail 작업 행의 도메인 상태를 `data-task-state`로 옮겼어요(#241).** 공용 `data-state`와 겹치지 않게 하려는 거예요.

### 검증 범위

- trail 뷰어(#240)는 로컬 리뷰를 네 라운드 돌았고 이름을 바꾼 #242는 한 라운드에 이슈 없이 통과했어요. 리뷰어 다섯 명이 모두 승인했고 정합 심급도 어긋난 곳을 못 찾았어요.
- #242는 이름만 바꿨고 로직은 건드리지 않았어요. 클래스 이름과 data 속성, 클라이언트 셀렉터가 서로 맞는지 렌더러와 클라이언트, CSS를 나란히 봤고 옛 `trail`이 남은 파일은 없었어요.
- #242의 CI는 전부 통과했어요. test 두 조각과 두 OS의 native 검사를 포함해요.

### 남긴 것

- `.ui-*` 클래스 두 곳은 CSS가 읽지 않는 표식으로 남겼어요. `theme/graph-theme.ts`의 `ui-popover`는 peer 뷰어 테스트가 이 클래스로 팝오버를 찾고 `digest/render-slides.ts`와 `digest/viewer-js.ts`의 `ui-dialog`는 `dialogs.test.ts`가 `classList.contains('ui-dialog')`를 단언해서예요.
- `packages/viewer/src/architecture/`의 `trail` 배열과 `ownerTrail`, `trailOf`, `trailItems`는 빵부스러기 경로라 이름을 안 바꿨어요. `docs/architecture/screen-chain.html`도 같은 코드가 들어간 생성물이라 그대로예요.
- 로컬에서 `tests/unit/conductor/handoff.contract.test.ts`의 "launch 응답에서 새 탭을 못 읽으면…" 한 건이 실패해요. origin/main에서도 똑같고 CI에서는 통과하는 로컬 환경 쪽 문제라 이번에 손대지 않았어요.

## [0.173.2] - 2026-12-05

### Fixed

- **`gestalt harness-refs collect`가 하네스 문서의 디렉토리 경로를 관련 레포로 잡지 않아요(#238).** `acme/chart` 같은 경로는 `owner/name` 꼴이라 언급으로 잡혔고 없는 레포라 클론이 실패하면 그 레포 질의가 전부 GitHub 코드 검색으로 넘어갔어요. 코드 검색은 분당 10회라 이 질의가 한도를 먼저 써 버려 조회 막힘(`lookupBlocked`)으로 끝났어요.
  - 언급 레포를 `gh repo view`로 확인해서 "Could not resolve to a Repository"가 오면 관련 레포에서 빼고 `unresolvedRepos`와 `limitations`에 남겨요. `gestalt.json` `relatedRepos`에 적은 레포는 조회가 안 돼도 빼지 않아요.
  - 권한 없음이나 속도 제한처럼 다른 이유로 조회가 실패하면 레포는 두고 기본 브랜치를 `main`으로 봐요. 어느 레포를 `main`으로 뒀는지 실패 문구 첫 줄과 함께 `limitations`에 남겨요. gh가 기본 브랜치 이름을 비워 돌려줄 때도 같아요.
  - 뺀 언급이나 기본 브랜치 조회 실패가 있으면 탐지 캐시 만료를 하루에서 1시간으로 줄였어요. 나중에 권한을 받은 레포가 하루 동안 빠져 있지 않게 하려는 거예요. 탐지 캐시 버전을 2로 올려서 배포 뒤 첫 호출은 탐지를 다시 돌아요.
  - CLI 요약에 `조회 안 돼 뺀 언급: ...` 줄이 붙어요. 뺀 언급이 있을 때만 나와요.
  - 언급을 잡는 정규식은 그대로 두고 잘못 잡힌 언급을 조회 결과로 걸러요.
- **코드 검색이 한도에 막힌 뒤 다시 부르면 남은 질의부터 보내요.** 받은 결과를 남기지 않아서 다시 불러도 처음 질의부터 보냈고 매번 같은 자리에서 멈췄어요.
  - 결과를 `.gestalt/harness-refs-search-cache.json`에 조직과 질의별로 60분 동안 남겨요. 받아 둔 질의는 한도를 안 쓰고 꺼내 써요.
  - 결과에 비공개 레포 코드 조각이 담길 수 있어서 파일 권한을 0600으로 두고 임시 파일에 쓴 뒤 바꿔치는 방식으로 저장해요. 저장이 실패해도 수집은 멈추지 않고 `limitations`에 남겨요.
  - `--refresh`는 탐지 캐시와 검색 결과 캐시를 함께 무시해요.

### 검증 범위

- 로컬 리뷰를 세 라운드 돌았어요. 1라운드 7건과 2라운드 3건을 모두 반영했고 3라운드는 새 이슈 없이 통과했어요.
- 계약 테스트로 조회 안 되는 언급이 빠지는지, 탐지 캐시 만료가 조건에 따라 1시간과 하루로 갈리는지, 막힌 실행 뒤 두 번째 실행이 새 질의만 보내는지 확인했어요.

### 남긴 것

- `gh repo view`는 없는 레포와 볼 권한이 없는 비공개 레포에 같은 답을 줘요. 그래서 권한 없는 비공개 레포도 함께 빠져요. `limitations`와 CLI 요약, 리뷰 판정 줄에서 이 사실을 알리고 `relatedRepos`에 적으라고 안내해요.
- 없는 레포 판정은 gh 영문 문구에 기대요. 문구가 바뀌면 `main`으로 두는 쪽으로 빠지는데 그때도 `limitations`에 실패 문구가 남고 1시간 뒤 다시 탐지해요.

## [0.173.1] - 2026-12-04

### Fixed

- **계획 쪼개기 측정 파일이 사람을 기다린 시간을 빼고 재요(#237).** 사람이 확인 게이트에 답하기까지 걸린 시간이 `wallClockMs`에 섞여 있어서 언제 답했느냐에 따라 값이 몇 분씩 흔들렸어요. 그 시간을 `humanWaitMs`로 따로 남기고 `wallClockMs`와 `baselineWallClockMs`에서는 뺐어요.
  - 부모와 자식 게이트가 겹치면 한 번만 세요. 끝까지 열려 있던 게이트는 끝 시각(`endedAt`)까지 기다린 것으로 봐요.
  - 컨덕터가 `superseded`나 `taken-over`로 종료한 게이트도 열려 있던 동안은 사람을 기다린 시간으로 세요. 종료되기 전까지는 실제로 그 게이트에서 기다렸기 때문이에요.
  - 기준값은 워커마다 제 주문의 게이트만 빼요. `ConductorStore.gatesOf(orderId)`가 주문별 색인에서 종료된 게이트까지 복사본으로 돌려줘요.
  - 이미 쓰인 `plan-metrics/*.json`은 덮어쓰지 않아요. 새 파일에만 `humanWaitMs` 칸이 붙어요.
- **`worker-start`로 바로 뜬 오르카 워커가 착수 때 워크트리 경로를 남겨요.** 계획 부모와 자식, 지라 키가 없는 PR 감시 주문이 이 길로 뜨는데 지금까지는 핸들만 남겼어요. 실환경 E2E에서 세 워커 모두 경로가 비어 있던 걸 찾았어요.
  - 착수 응답의 `workspace`(`<레포 id>::<경로>`)에서 경로를 꺼내요. 계획 주문인데 응답에 경로가 없으면 `worker-show`를 한 번 더 불러요(타임아웃 15초).
  - `::` 뒤가 절대 경로가 아니면 쓰지 않아요. 기존 `worktreePath()`도 같은 함수를 거쳐서 tick 활동 갱신과 승인 겹침 판정에도 같은 검사가 걸려요.

### 검증 범위

- 로컬 리뷰를 세 라운드 돌았어요. 1라운드 경고 6건과 2라운드 경고 3건을 모두 반영했고 3라운드는 이슈 0건으로 승인됐어요.
- 로컬 bare 원격과 실제 오르카 워커로 부모 1개와 자식 2개짜리 계획을 돌렸어요. 게이트를 216,286ms 열어 뒀다 닫았더니 `humanWaitMs`가 216,286이고 `wallClockMs` 623,706은 전체 839,992에서 그만큼 뺀 값이었어요. `tokenMisses`는 0이었어요.

### 남긴 것

- 자식 게이트가 열린 동안 다른 자식이 돌고 있었다면 그 구간도 `wallClockMs`에서 빠져서 실제보다 짧게 나올 수 있어요.
- 끝 시각과 워커 소요 시간은 보고를 받은 tick 시각이라 워커마다 tick 간격만큼 늘어날 수 있어요.
- 착수 직후 `worker-show`가 경로를 바로 돌려주는지는 실환경에서 다시 돌리지 않았어요. 못 돌려줘도 측정 직전 재조회로 넘어가요.

## [0.173.0] - 2026-12-04

### Added

- **세 웹 화면(영상 요약과 렌즈, 로컬 PR, 컨덕터)이 같이 쓰는 디자인 시스템을 `packages/design-system`에 만들었어요(#236).** 화면마다 따로 적던 색과 간격, 모서리, 그림자, 상태 표시를 토큰과 공통 컴포넌트로 모았어요. 설계는 `docs/proposals/design-system.md` 제안서에 적었어요.
  - 토큰은 primitive, semantic, component 세 층이에요. 간격 `--gestalt-space-*`(2~32px 7단계)와 묶음 간격 `--gestalt-gap-inline/stack/section`, 모서리 `--gestalt-radius-*`(sm/md/lg/full과 control/card/panel/overlay/pill), 그림자 두 단계, 선 굵기 세 단계를 더했어요. 점선은 `--gestalt-dash-pending` 하나로 빈 자리 뜻에만 써요.
  - 구조도 범주색을 `theme/category.ts`에 라이트와 다크 두 벌로 두고 대비 검사를 붙였어요. 흰 바탕과 영상 위 고정색은 `paper`, `media` 토큰으로 옮겼어요.
  - 상태 배지(`.vs-badge`)와 카드, 표, 탭을 공통 컴포넌트로 옮겼어요. 버튼과 토글 묶음, 입력칸, 대화상자, 팝오버, 접기, 빈 상태는 `.ui-` 접두어의 `UI_CSS`로 묶었고 상태는 클래스 대신 `aria-pressed` 같은 ARIA 속성으로 표시해요.
  - 대화상자는 `DIALOG_JS`가 `showModal()`로 열어요. 닫기 버튼에 초점을 두고 닫기 버튼이 없으면 상자 자체에 둬요. 닫히면 연 버튼으로 초점을 돌려주는데 opener를 안 넘기면 열 때 초점이 있던 요소로 돌려줘요.
- **문서 사이트에 토큰 페이지와 컴포넌트 페이지를 더했어요.** 라이트와 다크를 나란히 보여줘요.
- **design-system 밖의 하드코딩 색을 막는 `verify:design-tokens` 검사를 붙였어요.** `pnpm build`의 postbuild 끝에서 돌고 `scripts/design-tokens-allowlist.json`과 대조해요.
  - 흩어져 있던 하드코딩 색 161개를 토큰으로 옮겼어요. 허용 목록에는 외부 브랜드 색 28개와 남의 페이지 DOM에 넣는 그림 5개만 이유와 함께 남았어요.
  - 새 색이 생기거나 개수가 줄었는데 목록을 안 고치면 실패해요. `brand`와 `external-dom`은 상수에 묶은 파일과 값, 최대 개수 안에서만 받고 예외를 코드 주석으로 끄는 방법은 두지 않았어요.
  - 괄호가 여러 겹 안긴 색 함수(`rgba(0,0,0,var(--a))`)와 테두리 키워드나 길이 단위에 바로 붙은 hex(`solid#fff`, `1px#ff0000`)도 잡아요.

### Changed

- **화면에서 보이는 값이 조금 바뀌었어요.** 6px은 8px로, 10px은 12px로 단계에 붙였어요.
  - 마크다운 복사 버튼 높이가 36px에서 28px(`--gestalt-control-height`)로 줄었어요.
  - 영상 요약 카드 모서리가 10px에서 8px로, 컨덕터 배지 모서리가 4px에서 pill로 바뀌었어요.
  - 장표 계열색 위 글자 38개 조합이 `#000000`에서 `#171717`로 바뀌었어요. 모두 4.5:1 이상이에요.
  - 사람이 맡는 단계 노드는 점선 대신 👤 기호와 `aria-label`로 알려요. 로컬 PR 댓글 사이 구분선은 실선으로 바꿨어요.
- **다이어리와 구조도가 같은 이름을 다른 값으로 다시 정의하던 옛 변수 별칭(`--bg`, `--card`, `--warn`)을 `DIGEST_VAR_BRIDGE` 한 곳에서만 이어요.** 겹치면 테스트가 잡아요.

### Fixed

- 대화상자가 뒷배경을 누르고 뗀 클릭에서만 닫혀요. 상자 안에서 글자를 끌어 고르다 밖에서 떼면 안 닫혀요. 대화상자가 열려 있으면 팝오버는 Escape를 넘겨요.
- 컨덕터 작업 상자의 키보드 포커스 링을 되살렸어요. 인라인 스크립트에 싣는 주문 상태 표 JSON은 `</script>`를 이스케이프해요.

### 검증 범위

- 로컬 리뷰를 아홉 라운드 돌았어요. 라운드 8에서 제안서 모서리 규칙의 문장 충돌로 변경 요청을 받아 고쳤고 라운드 9는 이슈 0건으로 승인됐어요.
- 단위마다 세 화면과 구조도를 라이트, 다크로 전후를 찍어 비교했어요. 단계에 붙이며 생긴 1~2px 차이와 위에 적은 값 말고 다른 차이는 없었어요.

### 남긴 것

- 글자 크기와 글꼴 토큰은 정의만 했어요. 지금은 문서 사이트만 읽고 세 화면은 리터럴 그대로예요.
- 모서리와 gap 리터럴이 구조도 `html-theme.ts`에 64개 남는 등 화면 곳곳에 남아 있어요.
- `verify:design-tokens`는 pending이 0개여도 `origin/main`이 없으면 `git fetch`를 시도해서 원격에 닿지 않는 환경에서는 빌드가 막혀요. pending이 있을 때만 받아 오게 좁힐 수 있어요.
- `POPOVER_JS`는 모달이 아닌 대화상자가 같은 화면에서 열려 있어도 Escape를 넘겨요. 지금은 그런 화면이 없어요.

## [0.172.0] - 2026-12-04

### Added

- **확정 계획을 부모 주문 하나와 자식 주문 여럿으로 나눠 돌릴 수 있어요(#234).** 계획 접수(`order add --prepared-plan`)가 계획 모양을 보고 줄기 단위나 층 안 단위로 쪼갤지 정해요. 쪼갤 게 없는 선형 계획은 예전처럼 단일 주문으로 받아요.
  - 자식은 맡은 태스크만 실행하고 `feat/plan-<계획 ID 앞 8자>` 공용 브랜치에 직접 올려요. 형제가 먼저 올려 거절되면 다시 받아 rebase하고 한 번 더 올려요. 자식은 PR을 안 만들고 부모가 공용 브랜치에서 결과를 확인해 PR 하나를 만들어요.
  - 자식은 먼저 끝나야 하는 자식(`dependsOn`)이 끝난 뒤에 떠요. 실패하면 한 번 다시 띄우고 또 실패하면 확인 자리를 열어요. 거절하면 그 자식과 부모, 아직 안 뜬 형제를 같이 취소하고 `order show`에 취소 이유를 남겨요.
  - 하위 주문 상한은 `spawnRequest` 하위 주문 6개와 계획 자식 6개를 따로 세요.
  - `status`가 계획 자식을 부모 아래 들여 찍고 `status --json`에 `planSplit`과 `planUnit`을 실어요.
- **쪼갠 계획마다 걸린 시간과 토큰을 측정 파일로 남겨요.** 부모가 끝나면 tick이 `plan-metrics/<계획 ID>.json`에 걸린 시간, 토큰, 재실행 비율, 단일 주문 기준값을 한 번 써요. 기준값은 실제로 따로 돌린 값이 아니라 자식마다 마지막 시도의 시간과 토큰을 더한 추정치예요.

### Changed

- **없는 need 종류로 결과를 보내면 거절 메시지에 받은 값과 쓸 수 있는 종류를 함께 보여줘요.** 워커가 `--need blocked`처럼 없는 값을 보내고 어떤 값을 써야 하는지 몰라 헤매던 걸 E2E에서 봤어요. 워커 지시서에 목록을 싣는 쪽은 모든 지시서가 길어져서 고르지 않았어요.

### 검증 범위

- 단위 판정, 접수, 착수 순서, 재실행과 실패 게이트, 측정 파일을 단위 테스트와 계약 테스트로 확인했고 접수부터 머지까지 도는 장면 테스트를 붙였어요.
- Orca 워커 셋과 로컬 원격 저장소로 E2E를 한 번 돌렸어요. 동시 push 거절 뒤 rebase는 확인했고 거기서 나온 토큰 누락(착수 뒤 tick 없이 끝난 워커의 경로가 안 남음)과 자식 지시서의 맞지 않는 보고 줄을 고쳐서 냈어요. 고친 토큰 수집은 실환경에서 다시 돌려 보지 않았어요.

### 남긴 것

- 부모 ship이 연 확인 자리를 손으로 닫는 시간까지 측정 파일의 `wallClockMs`에 들어가요. 끝 시각을 어디서 자를지 정해야 해요.
- `status`는 `--all` 없이는 끝난 자식을 빼서 돌고 있는 부모 아래에서 어느 자식이 무엇을 했는지 안 보여요.
- `order add --prepared-plan`은 운영 채팅 소유권이 있어야 받아서 손으로 시험할 길이 없어요.
- 여러 레포에 걸친 계획 쪼개기와 운영 채팅이 직접 `plan submit`하다 끊긴 접수의 재접수는 후속으로 남겼어요.

## [0.171.0] - 2026-12-03

### Added

- **등록된 Orca 운영 홈에서 PR 리뷰를 주문할 수 있어요(#235).** `--scope approval`로 `--skills review`를 요청하면 리뷰 한 라운드를 맡아요. `--skills review-loop`는 기존 재리뷰 절차로 이어져요. 두 주문 모두 리뷰 슬롯을 써요.
  - 단일 리뷰에서 인라인 코멘트만 남기려면 `--comment-only`를 붙여요. 워커가 `postVerdict: false`를 받아 승인이나 변경 요청 판정 없이 코멘트를 게시해요.
  - 접수할 때 등록된 홈인지와 PR이 대상 레포에 속하는지 확인해요. 같은 `--source-ref`로 다시 요청하면 기존 주문을 돌려줘요.

### 검증 범위

- 두 리뷰 체인의 접수, 운영 홈 권한, 코멘트 전용 입력 전달, 중복 출처와 잠금 충돌 뒤 재시도를 계약 테스트로 확인했어요.

## [0.170.0] - 2026-12-03

### Added

- **운영 채팅에서 dev, stage 배포를 요청받아 승인까지 이어요(#232).** 전에는 운영 채팅 봇이 `order add --deploys`를 대신 불러서 누가 요청했고 무엇을 승인했는지가 안 남았고 머지 전 주문도 배포 주문으로 들어갔어요. 이제 봇은 `gestalt conductor bot deploy-request`만 부르고 컨덕터가 홈 채팅인지와 GitHub 머지 여부를 확인한 뒤 배포 범위를 고정한 게이트로 승인을 받아요.
  - 레포, 대상 주문, 앱, 환경, 머지 PR과 커밋을 게이트 payload에 고정해서 승인 대상 해시에 넣었어요. 승인을 전달하는 자리에서 tick이 배포 주문을 한 번만 만들어요.
  - 환경은 `--env`가 먼저이고 없으면 하위 버그 환경, 그다음 상위 이슈의 QA진행단계로 정해요. 못 정하면 사용자에게 물을 문장을 돌려줘요.
  - 같은 범위로 다시 요청하면 기존 게이트나 승인을 돌려주고 범위가 바뀌면 앞 게이트를 superseded로 닫아요. 배포 주문이 실패나 취소로 끝났으면 다시 요청받아요.
  - 운영 배포와 패키지 릴리스 권한은 이번 범위에 안 넣었어요.
- **봇 채팅의 Needs you 항목을 읽는 `bot needs-you` 명령을 더했어요(#233).** 운영 봇 채팅에서 `orca bot item list --status needs-you`로 그 봇의 항목을 읽어서 감시 주기마다 새 항목과 오래 기다린 항목만 알려요. 이미 `bot gate`가 안내하는 게이트 항목은 겹치지 않게 빼요.
  - Orca 호출이 느려도 tick 잠금을 붙잡지 않게 tick 밖 읽기 전용 명령으로 뒀어요. 봇 채팅이 아니거나 Orca CLI가 없거나 호출이 실패하면 skipped로 끝내서 감시를 막지 않아요.
  - 게이트 항목은 Orca 응답의 봇 id로 게이트에 기록된 항목 번호만 빼요. 승인 질문의 바인딩 줄은 다른 항목에 복사해 붙일 수 있어서 근거로 안 써요. 봇 id가 안 오면 항목을 전부 남겨요.
  - 전체 읽기는 10초로 묶고 일부 페이지만 읽었으면 `truncated`로 알려요. 제목과 질문은 제어 문자를 걷어내고 한 줄로 접어요.
  - conductor 스킬은 "변화 없음"으로 보고를 줄일 때도 새 Needs you 알림은 함께 내요.

### Fixed

- **끝난 대상도 배포 실패 신호를 확인한 뒤에만 지라를 In-QA로 옮겨요(#232).** 지라 전환이 실패하면 배포 주문을 다시 보게 남겨요.
- **같은 범위를 새로 승인했으면 옛 배포 주문은 옛 승인으로 배포를 시작하지 않아요(#232).** 새 승인이 전달 단계에서 superseded로 끝났으면 옛 승인을 막지 않아요.

### 검증 범위

- #233은 로컬 리뷰를 다섯 라운드 돌려 Pass로 끝냈어요. 라운드 4의 Block은 바인딩 줄 판정이 복사한 줄에 속는 문제였고 판정 근거에서 바인딩 줄을 빼서 풀었어요.

### 남긴 것

- `bot needs-you`는 실제 Orca에서 아직 확인 못 한 게 셋 있어요. `--bot` 없이 부를 때 봇 id가 오는지, `lastActivityAt`과 `updatedAt`의 단위, invalid_argument 문구에 `--bot`이 들어가는지예요. `docs/conductor.md`에 목록으로 남겼어요.

## [0.169.1] - 2026-12-02

### Changed

- **테마 토큰과 공통 렌더러를 `packages/design-system`으로 옮겼어요(#231).** `core/theme`에 있던 토큰 파일 일곱 개와 viewer `visual-system`에 있던 공통 렌더러 다섯 개를 워크스페이스 패키지의 `theme/`과 `visual/`로 나눠 옮겼어요. 기능 그룹 다섯이 다 같이 쓰는 코드라 viewer 안에 두면 다른 기능 그룹이 viewer를 불러야 했어요. 패키지는 private이고 `@tienne/gestalt` 하나에 함께 실려서 사용자가 보는 CLI와 MCP 도구, 화면 출력은 그대로예요.
  - 밖에서는 `#design-system/` 접두어로 불러요. 모듈 경계 규칙에 design-system 층을 core 위, engine 아래로 넣었어요. 기능 그룹과 engine, apps는 design-system을 부를 수 있고 core는 못 불러요.
  - 문서와 이행표를 그리는 렌더러처럼 digest 렌더러를 부르는 코드는 viewer의 `visual-system/`에 남겼어요.

## [0.169.0] - 2026-12-02

### Added

- **사람 답 없이 닫은 게이트는 superseded로 남겨요(#221).** PR이 GitHub에서 직접 머지돼 컨덕터가 닫은 게이트를 전에는 rejected로 적었어요. 이제 superseded로 남겨서 사람이 거절한 것과 물을 거리가 없어져 닫은 것을 이벤트에서 가를 수 있어요. 게이트 판단 표시에도 superseded 문구를 더했어요.
- **승인을 실제로 받는 채널 하나만 안내해요(#230).** bot gate와 chat-offer 출력에 `channel`을 실어서 지금 정책과 환경에서 승인을 받아들이는 채널 하나와 안내 문장을 알려줘요. 공식 Orca 증빙이 없는 채팅 승인 레포에서는 `item-decide`가 서명이나 승인자 등록 대신 운영 채팅 문구 하나를 안내해요.
- **PR 없는 게이트는 안내할 때 보여준 문구를 돌려줘요(#230).** PR 없는 게이트는 HEAD로 대상을 묶지 못해서 사람이 본 문구가 판단 근거예요. 안내할 때 사유와 refs를 `shown`으로 저장하고 그 뒤 문구가 바뀌었으면 승인은 막지 않되 결과에 안내 때 문구와 지금 문구를 함께 실어요.

### Changed

- **컨덕터 CLI 로직을 `packages/conductor`로 옮겼어요(#222~#227).** tick과 wait, status, order, worker, 봇 결정, 채팅 승인, slack, metrics, deploy, monitor 명령의 본문을 패키지로 옮기고 CLI는 인자를 받아 넘기는 얇은 어댑터만 남겼어요. 사용자가 보는 명령과 출력은 그대로예요.
  - 옮기기 전에 CLI 출력 계약 테스트를 먼저 깔고(#222) 단계마다 같은 출력이 나오는지 확인했어요.
  - 패키지 로직은 `process.env`와 `process.cwd()`를 직접 읽지 않고 실행 환경 `Ctx`를 받아요. 상대 경로와 부모 워크트리도 `Ctx.cwd` 기준으로 풀어요.
- **PR CI가 바뀐 패키지만 검사해요(#229).** plan 잡이 바뀐 파일을 분류해 전체와 affected 중 하나를 고르고 check, test, native가 그 결과로 단계를 골라요. affected에서는 lint와 format을 바뀐 파일만 보고 typecheck와 native는 소스가 바뀔 때만 돌아요. 애매한 파일이나 지운 파일이 있거나 core, engine이 affected면 전체를 돌아요. main push와 nightly, 릴리스는 전과 같아요.
  - Nx의 default 입력이 레포 전체를 가리켜서 문서 한 줄만 바꿔도 패키지 여덟 개가 다 affected로 잡혔어요. `{projectRoot}`로 좁혀 패키지는 자기 디렉토리만 보게 했어요.

### Fixed

- **끝난 주문에 열린 게이트가 남지 않아요(#221).** 워커가 열린 게이트를 둔 채 `--status done`을 보고하면 확인 없이 merged나 done으로 넘겼어요. 이제 머지가 확인된 머지 게이트와 파일 겹침 게이트는 superseded로 닫고 사람 답이 필요한 게이트가 남으면 주문을 escalated로 올려요. tick도 정산 앞에서 끝난 주문에 남은 게이트를 같은 규칙으로 한 번 더 정리해요.
- **워커가 다시 보고해도 승인 안내와 결정이 유지돼요(#230).** 승인 대상 해시에 게이트 사유와 refs가 들어가 있어서 워커가 검증 보고만 다시 올려도 채팅 승인 안내와 결정 영수증이 무효가 됐어요.
  - 해시에서 사유와 refs를 빼고 게이트 범위(ID, 유형, 연 시각, 레포, 주문 범위, PR, payload 범위 값, 워커)만 남겼어요. 업그레이드 전 해시로 만든 안내와 영수증은 사유와 refs까지 그대로일 때만 받아요.
  - 결정 뒤 전달 전에 워커가 같은 승인을 다시 올리면 문구가 달라도 기다리는 결정을 돌려줘요. 그사이 들어온 최신 보고는 따로 남겨 두고 HEAD나 base가 바뀌어 새 게이트를 열 때만 써요.
- **CI 계획 계산이 실패하면 전체를 돌아요(#229).** plan 잡이 nx나 vitest 오류로 죽으면 그 뒤 check, test, native가 전부 건너뛰어 아무 검사 없이 PR이 통과했어요.
- **wait 출력이 던져도 넘김 결과가 사라지지 않아요(#227).** 패키지 이전 중에 wait 출력이 잠금 밖으로 나가 출력 단계에서 오류가 나면 넘김 결과를 되살리지 못했어요. 보고서를 잠금 안에서 콜백으로 넘기게 고쳤어요.
- **`context-path`의 `exists`가 `path`와 같은 기준으로 파일을 찾아요(#227).** 전에는 cwd를 붙이지 않은 상태 디렉토리로 찾아서 두 값이 어긋날 수 있었어요.
- **peer와 code-graph 테스트가 살아 있는 프로세스 pid와 겹쳐 가끔 실패하던 문제를 고쳤어요(#228).** 죽은 pid를 가정하는 테스트가 자식 프로세스를 띄웠다가 끝낸 pid를 써요.

## [0.168.2] - 2026-11-30

### Changed

- **viewer 그룹을 워크스페이스 패키지로 떼어냈어요(#220).** 영상 요약(digest), 읽기 렌즈(lens), 아키텍처 그림(architecture), 리서치(research), 비주얼 시스템(visual-system)을 `packages/viewer`(`@gestalt/viewer`)로 옮겼어요. #218과 같은 방식이고 이걸로 모노레포 전환의 기능 그룹 분리가 끝나 루트 `src`에는 cli와 mcp만 남았어요. 패키지는 private이고 `@tienne/gestalt` 하나에 함께 실려서 사용자가 보는 CLI와 MCP 도구, 화면 출력은 그대로예요.
  - 밖에서는 `#viewer/` 접두어로 불러요. viewer가 바깥에서 부르는 건 `#core` 70곳과 `#engine` 1곳(humanize)뿐이라 경계 예외 없이 옮겼어요.
  - viewer와 core, engine만 부르는 테스트 128개와 도우미 21개, architecture 픽스처와 lens 회귀 픽스처를 `packages/viewer/tests`로 옮겼어요. 패키지만 따로 돌 때 cwd에 기대던 schemas와 docs, `plugin/research-sources` 경로는 `packagePath()`로 잡게 했어요.
  - 비주얼 시스템 카탈로그와 인벤토리가 적어 둔 원본 경로, 발표 템플릿 HTML 10개의 생성물 주석 경로, `scripts/lens-eval.ts`와 `scripts/lens-fixture-slice.ts`의 회귀 픽스처 경로도 새 위치로 고쳤어요.

### 검증 범위

- 로컬 리뷰를 두 라운드 돌렸어요. 1라운드에서 lens 평가 스크립트의 옛 픽스처 경로와 QA 에이전트 문서의 출력 틀이 걸려 고쳤고 2라운드는 이슈 없이 approve가 났어요.
- `pnpm build` 뒤 `digest --help`와 `lens --help`가 돌고 레포 밖 디렉토리에서 `digest templates --json`이 기본 템플릿 폴더를 찾는 걸 확인했어요.

### 남긴 것

- `docs/proposals`와 `docs/architecture/screen-chain.html`, 이전 CHANGELOG 항목의 옛 `src` 경로는 쓴 시점 기록이라 그대로 뒀어요.

## [0.168.1] - 2026-11-30

### Fixed

- **터미널 소유권을 후속 Dispatch에 넘기고 끝난 Orca 워커도 정리 증빙을 남겨요(#219).** 원래 Dispatch의 `worker-show`에는 `terminalState` 없이 `handedOnTo`만 남고 터미널을 해제한 기록은 후속 Dispatch에 있어요. 컨덕터는 원래 Dispatch의 `terminalState=released`만 인정해서 정리 실패 게이트가 승인 뒤에도 풀리지 않았어요.
  - 이제 `handedOnTo`를 따라 후속 Dispatch를 차례로 읽고 마지막 터미널 소유자의 `released`를 원래 워커의 정리 근거로 써요.
  - 후속 Dispatch마다 `followUpOf`가 앞 Dispatch를 가리키고 `runId`와 `workspace`가 원래 실행과 같아야 받아요. 이어진 Dispatch가 모두 끝났고 사람을 기다리지 않아야 해요.
  - 순환하거나 다섯 번 넘게 이어지거나 중간에 끊기면 보류해요. dispatch id 꼴이 아닌 `handedOnTo`는 조회하지 않고 소유권을 넘긴 쪽에 `terminalState`가 남아 있어도 보류해요.
  - `orca-worker` 증빙에 넘겨받은 Dispatch 목록 `handedOnTo`를 선택 필드로 더했어요. 저장소는 비어 있거나 다섯 개를 넘거나 원래 Dispatch와 겹치는 목록을 받지 않고 재생할 때도 같은 검사를 해요. 기존 증빙은 필드가 없어 그대로 재생돼요.
  - 정리 게이트 승인 전에는 Orca를 조회하지 않는 점과 워크트리 제거 확인은 그대로예요.

### 남긴 것

- 이미 열린 정리 실패 게이트는 손대지 않았어요. 새 버전을 쓰는 컨덕터에서 평소 승인 경로로 승인하면 다음 tick이 증빙을 남겨요.

## [0.168.0] - 2026-11-30

### Changed

- **기능 그룹 넷을 워크스페이스 패키지로 떼어냈어요(#218).** local-pr, peer, code-graph, conductor를 `packages/<그룹>`으로 옮겼고 #216에서 core와 engine을 뗀 방식 그대로예요. 네 패키지 모두 private이고 `@tienne/gestalt` 하나에 함께 실려서 사용자가 보는 CLI와 MCP 도구, 화면 출력은 그대로예요.
  - 밖에서는 `#local-pr/`, `#peer/`, `#code-graph/`, `#conductor/` 접두어로 불러요. 기능 그룹이 루트 `src`를 부르면 패키지 typecheck에서 깨지고 다른 기능 그룹을 부르면 경계 lint가 막아요.
  - 경계 lint가 보는 패키지 목록을 `eslint.config.js`에 적어 두지 않고 루트 `package.json`의 `imports`에서 읽게 바꿨어요. 패키지를 새로 뗄 때 `imports`만 더하면 돼요.
  - 그룹 소스만 보는 테스트 77개를 패키지 `tests`로 옮겼어요. CLI나 MCP를 띄우는 테스트와 루트 도우미를 쓰는 테스트는 루트에 남겼어요.
- **`pnpm gate`의 test 단계가 루트 vitest 한 번으로 돌아요(#218).** 패키지가 여섯으로 늘면서 Nx가 패키지마다 vitest를 차례로 띄워 test 단계가 151~160초까지 길어졌어요. gate 스크립트가 `GESTALT_TESTS_AT_ROOT=1`을 넣으면 루트 vitest가 `packages/*/tests`까지 모으고 패키지 vitest는 테스트 없이 끝나요. 고친 뒤 99초예요. 루트 `pnpm test`와 CI, 패키지 안 `pnpm test`는 달라진 게 없어요.

### 검증 범위

- 로컬 리뷰 1라운드에서 approve가 났어요(critical, high 0건). 경고 6건과 정합 소견 3건 가운데 문서 문장과 주석, code-graph의 중복 typescript 의존성은 머지 전에 고쳤어요.
- `npm pack` 설치본에서 `--version`, `pr --json list`, `init --skip-hook`, `conductor status --json`이 도는 걸 확인했어요.

### 남긴 것

- gate에서도 패키지 test 타깃 여섯 개는 테스트 없이 vitest를 한 번씩 띄워요. 패키지당 1초 안팎이라 건너뛰는 분기는 넣지 않았어요.
- viewer 그룹(digest, lens, visual-system, architecture, research)은 다음 단계에서 떼요.

## [0.167.0] - 2026-11-30

### Changed

- **소스를 그룹으로 묶고 그룹 사이 import 방향을 lint 규칙으로 막았어요(#216).** 모노레포로 나누기 전에 경계부터 지켜 두려는 변경이에요. 그룹은 core, engine, 기능 그룹 다섯, apps이고 `core ← engine ← 기능 그룹 ← apps` 방향만 허용해요. 같은 층 기능 그룹끼리도 서로 부르지 못해요.
  - 규칙은 `eslint-rules/module-boundaries.js`에 있고 예외 목록은 없어요. 정적 import와 export, 동적 `import()`, 타입 import, `require`, `import x = require()`, `@/` 별칭, 접두어 import까지 봐요.
  - 여러 그룹이 같이 쓰던 파일은 아래 층으로 내렸어요. 테마 토큰은 `core/theme/`, 임베딩은 `llm/`, 포트 찾기나 HTML 이스케이프 같은 공용 함수는 `utils/`로 옮겼어요.
  - 아래 층이 위 층 기능을 쓰던 세 자리(execute의 코드 그래프, copy-drift의 co-change 조회, ship의 로컬 PR 조회)는 의존을 뒤집었어요. 아래 층에는 타입만 두고 구현은 apps가 넣어요. 구현을 실제로 넣는지는 `tests/unit/workspace/dependency-inversion.test.ts`가 확인해요.
- **core 그룹과 engine 그룹을 워크스페이스 패키지 `packages/core`, `packages/engine`으로 떼어냈어요(#216).** 둘 다 private이고 따로 배포하지 않아요. `@tienne/gestalt` 하나에 함께 실려서 사용자가 보는 CLI와 MCP 도구는 그대로예요.
  - 밖에서는 `#core/`, `#engine/` 접두어로 불러요. 루트 `package.json`의 `imports`가 접두어를 패키지 `src`로 잇고 빌드 산출물에서도 같은 매핑이 풀려요. TypeScript는 이 매핑을 `moduleResolution`이 `node16`, `nodenext`, `bundler`일 때만 읽어요.
  - 배포 패키지 루트를 가정하는 코드는 `packages/core/src/core/package-root.ts` 하나로 모았어요. 자산 디렉토리 기본값과 버전 읽기, 스키마 경로가 모두 `packagePath()`를 거쳐요.
  - 테스트 102개를 패키지 `tests`로 옮겼어요. 패키지 안에서 `pnpm test`로 따로 돌 수 있고 루트 `pnpm test`와 CI도 함께 돌아요.
  - 패키지가 쓰는 서드파티 의존성은 패키지와 루트 `package.json`에 같은 범위로 적어요. 어긋나면 `tests/unit/workspace/package-deps.test.ts`가 실패해요.
  - `pnpm gate`는 Nx에서 프로젝트 셋으로 돌아요. 패키지 typecheck는 캐시 입력을 패키지 범위로 좁혀 루트 `src`만 고치면 캐시에서 나와요.

### 검증 범위

- 로컬 리뷰를 3라운드 돌렸어요. 라운드 1은 high 6건, warning 10건이었고 라운드 2는 문서 두 곳이 어긋난 high 1건, 라운드 3은 0건이었어요.
- `npm pack` 설치본에서 `gestalt --version`과 `humanize-scan`이 도는 걸 확인했어요.

### 남긴 것

- `pnpm gate`의 test 단계는 한 프로세스로 돌 때보다 27초쯤 길어요(98초와 125초). 프로젝트 셋을 Nx가 차례로 돌려서 생기는 차이예요. CI는 루트 `pnpm run test` 한 번이라 영향이 없어요.
- 루트 테스트 도우미를 쓰는 engine 테스트 42개는 루트 `tests`에 남겼어요. 도우미를 옮기는 일은 다음 단계로 미뤘어요.

## [0.166.0] - 2026-11-30

### Added

- **`pnpm gate`가 Nx 24 태스크 러너를 거쳐 돌아요(#215).** 나중에 모노레포로 나눌 때 쓸 태스크 그래프와 로컬 캐시를 먼저 깔아두려는 변경이고 속도를 줄이려는 게 아니에요. Nx를 거치는 명령은 `pnpm gate` 하나이고 PR CI는 예전처럼 스크립트를 직접 불러요.
  - `nx`는 devDependency로만 넣었어요. `@nx/*` 플러그인과 `project.json` 없이 `package.json` 스크립트를 그대로 타깃으로 써요.
  - typecheck, lint, format:check, verify:skill-confusion, build는 `.nx/cache`에 캐시해요. test와 test:plugin-install은 하위 프로세스와 git, 시간에 기대는 테스트가 있어서 매번 돌아요.
  - 캐시 위치를 체크아웃 안으로 고정했어요. 기본값이면 같은 리모트의 워크트리가 홈 디렉토리 아래 캐시를 같이 써서 한 워크트리의 캐시가 다른 워크트리의 검사를 통과시킬 수 있어요.
  - Nx는 `-t`에 적힌 타깃 중 스크립트가 없는 것을 건너뛰고 0으로 끝나요. 그래서 gate가 Nx를 부르기 전에 `scripts/verify-gate-targets.ts`로 타깃 일곱 개가 다 있는지 먼저 봐요.
  - `NX_LOAD_DOT_ENV_FILES=false`로 `.env` 파일이 태스크 환경에 섞이지 않게 했어요. API 키 유무로 Passthrough가 갈리는 테스트가 gate에서만 다르게 돌 수 있어서요. `FORCE_COLOR=0`은 CLI stdout을 글자 그대로 비교하는 계약 테스트가 색 코드로 깨지지 않게 하려고 넣었어요.
  - 데몬은 껐어요. 워크트리마다 약 156MB 프로세스가 남는데 프로젝트가 하나라 줄어드는 시간이 호출당 0.4초 안쪽이에요. 패키지를 나누는 단계에서 다시 판단해요. 근거는 `docs/nx.md`에 적었어요.
- **고치는 중에 1분 안에 결과를 보는 `pnpm test:related`와 `pnpm gate:fast`를 추가했어요(#194).** 바뀐 파일만 골라 증분 tsc, eslint, prettier, 관련 테스트 순으로 돌고 처음 실패한 단계에서 멈춰요. 빌드와 contract 테스트는 안 돌아서 푸시 전에는 `pnpm gate`가 따로 필요해요.
- **PR CI에 네이티브 모듈 스모크 잡(`native`)을 따로 뒀어요(#195).** better-sqlite3, onnxruntime-node, sharp 바인딩이 플랫폼마다 열리는지만 보고 전체 매트릭스는 main push와 nightly(`matrix-full`)로 옮겼어요. EventStore는 better-sqlite3를 못 열면 JSONL로 넘어가서 기존 테스트로는 바인딩이 깨져도 통과했는데 이 잡은 그 폴백까지 잡아요.
- **CI test 잡이 끝나면 오래 걸린 테스트 파일 10개를 job summary에 표로 실어요(#209).** unit 프로젝트에서 5초를 넘는 파일에는 경고를 달고 CI는 실패시키지 않아요.

### Changed

- **로컬 `pnpm test`가 약 861초에서 190~206초로 줄었어요(#191).** 테스트 파일을 하나씩 돌리던 설정을 forks 풀 병렬로 바꾸고 병렬에서 드러난 홈 디렉토리 충돌은 워커마다 `GESTALT_HOME`을 나눠 풀었어요. 기본 타임아웃은 20초로 올렸어요.
- **CI를 check 잡과 test 잡으로 나눴어요(#192).** 타입이나 린트 에러가 테스트를 기다리지 않고 1분 안에 드러나요. 커버리지는 test 잡 한 곳에서만 재요.
- **CI test 잡을 vitest `--shard`로 둘로 나눠 러너 두 대에서 돌려요(#212).** 새 `test-report` 잡이 결과를 합쳐 느린 파일 요약과 커버리지 코멘트를 내요. 합친 결과는 486파일 10,019케이스, 줄 커버리지 90.34%로 나누기 전과 같아요.
- **vitest를 unit과 contract 프로젝트로 나눴어요(#208).** 실제 OS 프로세스(하위 프로세스, git, 가짜 셸 스크립트)를 띄우는 파일 90개를 `.contract.test.ts`로 옮겼어요. `gate:fast`와 `test:related`는 unit만 돌고 `pnpm test`와 CI는 둘 다 돌아요.
- **커버리지 없이 돌 때 vitest 워커 프로세스를 재사용해요(#211).** unit 단독이 평균 36.3초에서 19.5초로 줄었어요. 프로세스만 재사용하고 파일마다 모듈 캐시와 `vi.mock`은 비워요. CI는 `--coverage`로 돌아서 재사용하지 않아요.
- **느린 CLI 테스트를 같은 프로세스 호출로 옮겼어요(#197~#207).** `tests/helpers/cli.ts`에 같은 프로세스에서 CLI를 부르는 `runCli`와 하위 프로세스로 띄우는 `runCliProcess`를 만들고 파일별로 옮겼어요. 셸이 받는 종료 코드나 SIGKILL 뒤 복구처럼 프로세스 경계가 검증 대상인 케이스는 하위 프로세스로 남겼어요.
  - conductor 인계 복구 95초 → 35~39초, peer 원격 공유 31초 → 14~15초, harness-refs CLI 43초 → 12.3초, review-loop CLI 31.6초 → 10.5초, agent-sync CLI 29.4초 → 7.5초예요.
  - harness-review approve-gate 20.4초 → 12.0초, collect 22.7초 → 12.4초, peer 데몬 분리 18.8초 → 14.8초, plugin 런처 32.2초 → 29.7초예요.
  - peer 원격 공유 테스트는 위조 봉인을 보내고 300~500ms씩 고정으로 기다리던 자리를 주인 데몬이 봉인을 다 처리했다는 신호로 바꿨어요. 처리가 끝난 뒤에 확인하니 검사는 느슨해지지 않아요.
- **conductor CLI 계약 테스트가 24.3초에서 3.8초로 줄었어요(#214).** 첫 tick이 일일 보관을 돌며 settle 1초를 기다리는 게 20번 쌓였어요. 테스트에서만 이 대기를 5ms로 넘겨요. 운영 기본값 1초는 그대로이고 CLI 옵션이나 환경 변수로는 열지 않았어요. 워커가 잠금 없이 `events.jsonl`에 덧붙이는 줄을 기다려야 해서요.
- **`pnpm gate`에서 build의 postbuild와 겹쳐 두 번씩 돌던 verify 스크립트 넷을 뺐어요(#194).** verify:rules, verify:rule-overlap, verify:routing, verify:agents는 build가 이미 돌려요.

### Fixed

- **`scan-batch-perf` 계약 테스트가 dist 없이도 통과하던 문제를 고쳤어요(#210).** CLI가 모듈을 못 찾고 바로 끝나는데 테스트가 종료 코드를 안 봐서 node 기동 시간만 재고 통과했어요. 이제 dist가 없으면 빌드하라는 메시지와 함께 실패해요.
- **재사용된 워커에 앞 파일의 `process.exitCode`가 남아 다음 파일이 깨지던 문제를 고쳤어요(#213).** `tests/env-setup.ts`가 파일마다 값을 비우고 시작해요.
- **conductor 재시작 테스트가 macOS 러너에서 8초 타임아웃으로 흔들리던 문제를 고쳤어요(#202).** 하위 프로세스 헬퍼로 바꾸고 타임아웃을 넉넉히 잡았어요.

### 검증 범위

- #215는 로컬 리뷰를 4라운드 돌려 리뷰어 여섯 전부 승인으로 끝냈어요. 캐시를 비운 `pnpm gate`가 105초에 통과했고 타입 에러, lint 에러, 실패하는 테스트를 각각 넣으면 종료 코드 1로 끝나는 것도 확인했어요. `npm pack` 파일 목록은 도입 전후 2,595개로 같아요.
- 테스트와 CI 속도 개선은 `docs/proposals/test-ci-speed.md`의 7단계를 전부 머지했어요. 단계마다 케이스 수가 그대로인지와 줄 커버리지 90.34%가 main과 같은지 확인했어요.

### 남긴 것

- 릴리스 워크플로의 verify 잡은 이번 배포가 Nx를 거친 gate의 첫 실행이에요. 러너에는 `.nx/cache`가 없어서 일곱 검사가 전부 실제로 돌아요.
- 기본 테스트 타임아웃 20초를 다시 낮출지는 제안 문서의 열린 질문으로 남겨뒀어요. 느린 테스트가 새로 들어와도 타임아웃에 안 걸릴 수 있어서 느린 파일 요약 경고로 대신 보고 있어요.

## [0.165.0] - 2026-11-29

### Added

- **Gestalt 제품군이 함께 쓰는 컬러 시스템과 시각화 시스템을 `src/visual-system/`에 만들었어요(#190).** 화면마다 따로 고른 색과 그림 표현을 한 벌로 모아 어느 제품에서 열어도 같은 테마와 같은 그림 규칙을 따르게 하려고요.
  - 배경 6개와 강조색 34개를 따로 고르고 기본값은 차콜 배경에 시안 강조색이에요. 해석 로직을 ES5 문자열 하나로 두고 Node와 브라우저가 같은 문자열을 실행해서 서버에서 그린 색과 브라우저에서 다시 고른 색이 어긋나지 않아요.
  - 제품 CSS는 `--gestalt-color-<역할>` 변수만 읽어요. 대비가 모자란 원색은 기준까지만 올리고 204개 테마 대비 검사 9792건이 전부 통과해요.
  - 시각화 카탈로그는 8개 분류 71개 항목이고 모션 규칙 6개를 정했어요. 단계가 있는 그림은 마지막 단계를 기본으로 그려서 스크립트가 꺼진 환경이나 인쇄에서도 최종 값과 출처가 보여요.
- **두 시스템의 모든 요소를 보여 주는 문서 사이트를 추가했어요(#190).** `pnpm visual:docs`가 외부 의존 없는 HTML 한 장을 만들고 예제마다 모션 다시 보기 버튼이 있어요.
- **장표 템플릿 테마 블록 생성기 `pnpm presentation:themes`를 추가했어요(#190).** `--check`를 주면 낡은 템플릿만 찾아요.

### Changed

- **제품 화면을 세 단계로 새 컬러 시스템에 옮겼어요(#190).** 화면마다 수치와 단위, 출처 링크, 이벤트 순서, 핵심 조작은 그대로 두고 색과 테마만 바꿨어요.
  - 1차는 Presentation 템플릿 10종과 읽기 렌즈, 영상 요약이에요. 템플릿 10종의 대비 위반이 147건에서 0건이 됐어요. 예전 라이트와 다크 저장값은 처음 열 때 종이와 차콜로 옮겨요.
  - 2차는 PRD View, Research, Architecture와 Delta, 요약 보관함, Code Graph, Execute Evolution, Local PR, Peer 뷰어예요.
  - 3차는 Conductor 결과 웹과 레포 안 Orca 플러그인(사이드바, 상태줄, 보드, 터미널, 폰 페이지)이에요. 플러그인은 바탕과 글자를 오르카 테마에 맡기고 상태색만 Gestalt 팔레트로 그려요.
  - 테마 팝업은 Escape와 바깥 클릭으로 닫혀요. 출처 링크는 허용한 스킴과 루트 상대 경로만 남기고 다른 호스트로 나가는 경로는 막아요.

### 검증 범위

- #190은 로컬 리뷰를 3라운드 돌렸어요. 1라운드 23건, 2라운드 9건을 반영했고 3라운드는 블로킹 이슈 없이 끝났어요.
- 기준 커밋과 같은 입력으로 화면별 본문 글자와 연결 속성을 비교해 바뀐 게 색과 상태 클래스 이름뿐인지 확인했어요. CI는 macOS와 ubuntu에서 Node 22, 24 모두 통과했어요.

### 남긴 것

- Git Logs, Jira Tasks, Orcatopia는 별도 레포라 범위에서 뺐어요. 패키지 분리와 문서 사이트 호스팅도 다음으로 미뤘어요.
- main에서 Touch ID 승인 경로가 지워져서 승인 페이지와 등록 페이지는 이행표에서 out-of-scope로 돌렸어요.
- 아키텍처 뷰어는 테마 팝업 닫기를 공용 스크립트 대신 자체 핸들러에 한 벌 더 두고 있어요. 동작은 같아서 다음 정리 때 합치기로 했어요.

## [0.164.0] - 2026-11-28

### Changed

- **봇이 닫는 게이트의 승인 기본값을 서명에서 운영 채팅 문구 승인(`trusted-chat`)으로 바꿨어요(#189).** 머지 승인뿐 아니라 파일 중첩, 리뷰 수동 전환 게이트도 운영 봇 채팅에서 `<ID> 승인해줘` 한 줄로 닫아요. 서명 승인은 레포나 기본값을 `signed`로 바꿨을 때만 써요.
  - 정책은 레포별 `approvalPolicy`, 예전 칸 `mergeApprovalPolicy`, `defaultApprovalPolicy` 순서로 정하고 셋 다 없으면 `trusted-chat`이에요. 정책 파일이 없으면 채팅 승인이고 파일이 깨졌으면 채팅 승인을 열지 않고 터미널 안내로 보내요.
  - `bot approval-policy [repo] --mode trusted-chat|signed [--default]` 명령이 생겼어요. `merge-policy`는 별칭으로 남겼고 레포 값을 새로 쓰면 예전 칸에 남은 같은 레포 값은 지워요.
  - 파일 중첩 게이트는 PR이 없어서 `chat-offer`가 게이트 대상만 고정해요. PR이 걸린 게이트는 예전처럼 PR과 HEAD, base까지 고정해요. 안내와 승인 결과에 게이트 유형(`type`)이 붙어요.
- **`conductor status --json`과 `bot gate` 응답의 정책 칸 이름이 `mergeApprovalPolicy`에서 `approvalPolicy`로 바뀌었어요(#189).** `status --json`은 예전에 채팅 승인일 때만 칸을 붙였는데 이제 레포마다 `signed`나 `trusted-chat`을 늘 붙여요. 이 칸을 읽던 스크립트는 고쳐야 해요. 정책 파일의 `mergeApprovalPolicy` 칸은 예전처럼 읽어요.

### 업그레이드 안내

- 봇 오너가 등록된 곳은 이 버전으로 올리는 순간 채팅 문구 승인이 기본으로 켜져요. 서명 승인을 계속 쓰려면 업그레이드 전에 `gestalt conductor bot approval-policy --default --mode signed`를 실행해 두세요.

### 검증 범위

- #189는 로컬 리뷰를 3라운드 돌려 approve로 끝냈어요. 2라운드에서 남은 의견은 스킬 문서의 서명 유지 안내가 봇이 스스로 정책을 바꾸라는 뜻으로 읽힐 수 있다는 것이었고 운영자가 직접 요청했을 때만 바꾼다고 고쳤어요.
- `pnpm gate`는 10,080개 통과, 3개는 원래 건너뛰는 테스트예요.

### 남긴 것

- 신뢰하는 봇 게이트 응답에 `terminal.rejected` 안내가 없고 채팅 안내의 `reason`과 후보 목록의 `reason`이 가리키는 뜻이 조금 달라요. 동작에는 영향이 없어서 다음 정리 때 맞추기로 했어요.

## [0.163.0] - 2026-11-28

### Added

- **운영 채팅 문구로 머지 게이트를 승인하는 `trusted-chat` 정책을 레포별로 고를 수 있어요(#188).** 정책을 켠 레포는 운영 봇 채팅에서 `<ID> 승인해줘` 한 줄로 머지를 승인해요. 기본값은 지금처럼 `signed`예요.
  - `bot merge-policy <repo> --mode trusted-chat|signed`로 켜고 끄고 `bot chat-offer`로 안내를 저장한 뒤 `bot chat-decide --message`로 승인해요. ID는 Orca 항목 번호와 주문 ID, 게이트 ID를 정확히 조회하고 접두어나 확인코드는 받지 않아요.
  - 이 정책은 사람의 신원을 증명하지 않아요. 운영권을 가진 봇 채팅에서 전달한 문구를 믿기로 사용자가 고르는 정책이라 감사 기록에는 `decisionBy: trusted-chat:<botId>:<chatId>`로 남기고 사람 서명자로 적지 않아요.
  - 승인 직전에 정책과 안내 ID, decisionTarget, PR HEAD와 base, 운영권을 잠금 안에서 다시 확인해요. 후보가 여럿인데 바로 승인할 수 없으면 후보마다 `reason`과 다음에 할 일(`guidance`)을 돌려줘요.
- **컨덕터 워커 한도를 조회, 리뷰, 작업 세 유형으로 나눴어요(#185).** 짧게 끝나는 조회나 리뷰 주문이 오래 도는 구현 주문 뒤에 줄 서지 않게 하려고요. 기본 한도는 조회 5, 리뷰 5, 작업 10이고 `conductor status`와 컨덕터 터미널이 유형별 사용량을 보여줘요.
  - 옛 `maxConcurrentWorkers`와 `GESTALT_CONDUCTOR_MAX_WORKERS`는 스케줄러가 더 쓰지 않아요. 값이 남아 있으면 `workerLimits`로 옮기라고 경고하고 옛 값 10을 쓰던 설정은 기본 합계 20으로 돌아요.
- **컨덕터 터미널이 ship 리뷰 라운드의 리뷰어 완료 수를 막대로 그려요(#187).** `리뷰 3/6 완료 (3개 실행 중)`처럼 보이고 ship 배지에 라운드 번호가 붙어요(`ship r2`). `status --json --with-activity`에 `review` 칸이 생겼어요.
- **화면 변경 판정 기준을 공용 문서 `screen-change.md` 하나로 모았어요(#186).** 확장자와 폴더명만 보던 탓에 HTML 문자열을 만드는 `.ts`를 놓쳤고 캡처를 못 한 화면을 변화 없음과 구분하지 못했어요. 이제 판정은 `changed`, `unchanged`, `unverified`, `none` 넷이고 코드를 고치기 전과 초안 PR 직전에 두 번 해요.

### Changed

- **컨덕터 터미널 중립색이 오르카 테마를 따라가요(#184).** 다크 색을 박아 두어서 오르카를 라이트로 바꿔도 이 탭만 검게 남았어요. 이제 `--orca-*` 변수를 먼저 읽고 없으면 원래 다크 색을 써요.

### Removed

- **Touch ID(WebAuthn) 승인 경로를 지웠어요(#188).** `approver enroll`과 `approval serve` 명령, 로컬 승인 서버, WebAuthn 검증이 빠졌어요. 예전 정책 파일의 `webauthn` 승인자는 지우지 않고 승인자로 세지만 않아요. 과거 결정 기록의 `decisionVia`는 그대로 읽어요.

### 검증 범위

- #188은 로컬 리뷰를 6라운드 돌려 approve로 끝냈어요. 후반 라운드는 채팅 승인 후보의 `reason`과 `offeredPr` 노출 범위, 정책 파일 오류 처리를 다듬은 내용이에요.
- #187은 5라운드, #186은 2라운드로 approve가 났어요. `pnpm gate`는 10,072개 통과, 2개는 원래 건너뛰는 테스트예요.

### 남긴 것

- 호스트가 메시지 ID를 주지 않아서 재안내 뒤에 똑같은 승인 문구가 오면 오래된 메시지를 다시 넘긴 건지 CLI만으로는 가리지 못해요. 스킬은 새 안내 뒤 직접 받은 요청에만 `chat-decide`를 부르게 했어요.
- 운영 봇에서 레포별로 `bot merge-policy`를 켜는 일은 이번 배포에 넣지 않았어요.

## [0.162.1] - 2026-11-26

### Fixed

- **컨덕터가 Orca 항목 답을 그 질문의 답으로 기록된 것만 받아요(#183).** 버튼이나 `승인`, `거절` 한 줄 답은 Orca가 `answers`에 그 Needs you 질문을 채운 경우에만 읽어요. 서명 두 줄 답도 `answers`가 다른 질문을 가리키면 받지 않아요.
  - 버튼 답과 한 줄 답으로 게이트를 닫는 기능은 아직 켜지 않았어요. Orca 1.4.269의 답 기록에는 위조를 막을 증빙이 없어서 지금처럼 게이트를 열어 둔 채 실패를 알려요. 운영자 터미널, Touch ID 링크, 서명 두 줄 답은 그대로예요.

### Docs

- **`docs/conductor.md`에 확인한 Orca 답 계약과 버튼 승인을 켜는 데 필요한 Orca 변경을 적었어요(#183).** 메인 프로세스의 증빙 서명과 키 보관, 선택지 ID와 결정 기록, 읽기 전용 증빙 조회와 공개키 고정, 응답자 신원 조건이에요.

## [0.162.0] - 2026-11-26

### Added

- **읽기 렌즈(`/lens`)가 쉬운 리포트를 기본으로 만들어요(#182).** 슬로건을 "쉽게, 그런데 틀리지 않게"로 바꿨어요. 다 읽은 사람이 쉽게 이해했다고 느끼는 게 목표이고 출처 칩과 의심 표시는 그 설명이 원문과 어긋나지 않게 받치는 자리로 옮겼어요.
  - `difficulty`를 비우면 보통 리포트와 그걸 풀어 쓴 쉬운 리포트를 둘 다 만들어요. 이미 있는 리포트는 건너뛰어요.
  - `difficulty=normal`이면 보통 리포트를 다시 쓰고 쉬운 리포트가 있으면 그것도 다시 써요. 없으면 새로 만들지 않아요.
  - 뷰어는 쉬운 리포트를 먼저 열고 "원문 가까이 보기" 토글로 보통 리포트로 가요. 영상 요약의 토글 이름은 그대로 "쉽게 보기"예요.
  - 사내 문서도 읽는 대상에 넣었어요.
- **원문 서술을 그대로 그림으로 옮기는 D 구분과 단계형 그림 7종을 더했어요(#182).** `laneGraph`, `calendar`, `stepper`, `analogyMap`, `stateMachine`, `sequence`, `swimlane`이에요. 단계마다 요소를 숨김, 보임, 사라짐, 강조 중 하나로 두는 공통 단계 모델을 `src/digest/lens-steps.ts`에 두었어요.
  - D 구분은 단계마다 원문 출처가 있어야 하고 이름과 숫자도 원문에 있는 것만 써요. 원문에 없는 요소는 `illustrative`를 달아 "(예시)" 꼬리표로 그려요.
  - `stateMachine`은 시작 상태에서 층을 나눠 자동으로 배치하고 `pos`가 있으면 그 자리를 따라요.
  - 상자 그림과 줄 그림에 화면 낭독기용 대체 텍스트를 달고 단계를 넘길 때 단계 라벨을 알려요. 마크다운으로 뽑을 때 라벨의 줄바꿈과 문법 글자를 이스케이프해요.
- **쉬운 리포트 전용 설명 장치 `aside`와 `primer`를 더했어요(#182).** 원문 주장 사이에 "비유", "예시" 배지가 붙은 설명 불릿을 섞고 한눈에 보기 아래에 "먼저 보기"를 붙일 수 있어요.
  - 비유에 숫자가 있거나 예시가 원문 결과처럼 읽히거나 의심 표시와 섞이면 lint가 merge를 막아요. 보통 리포트에 들어가도 막아요.

### Changed

- **`DIGEST_SCHEMA_VERSION`을 1.8.0으로 올렸어요(#182).** 영상 요약과 같이 쓰는 렌더러에 lens 전용 필드가 들어와서 영상 요약에 그 필드가 있으면 `LENS_FIELD_ON_VIDEO`로 막아요.

### 검증 범위

- 로컬 리뷰를 5라운드 돌렸고 마지막 라운드에서 리뷰어 전원이 승인했어요. CI는 금지어 검사와 스킬 혼동 검사에 한 번씩 걸려 고친 뒤 통과했어요.

### 남긴 것

- `difficulty`를 비우고 부르면 리포트를 두 벌 만들어서 예전보다 시간과 비용이 더 들어요.
- 스킬 혼동 검사가 main과 합친 상태에서 0.951이라 하한 0.95에 가까워요. 다른 스킬 소개 문장이 조금만 바뀌어도 다시 걸릴 수 있어요.
- 설계 문서의 열린 질문 2(`D_NAME_UNKNOWN` 범위)와 3(`stepSlider`를 공통 단계 모델로 옮길지)은 남겨 뒀어요.

## [0.161.0] - 2026-11-25

### Added

- **봇 게이트 승인자가 등록되지 않았으면 원인과 터미널 명령을 안내해요(#181).** 전에는 `ENOENT`나 "권한이 없는 서명자" 에러만 나와서 무엇을 해야 할지 알 수 없었어요.
  - `bot gate` 응답에 `approverReady`를 싣고 준비가 안 됐으면 `approverGap`과 `gate resolve` 명령을 함께 줘요. 이때는 Orca 항목 메시지를 만들지 않아요.
  - `conductor status`에 레포별 승인자 등록 현황을 보여 줘요.
- **Mac Touch ID로 게이트를 승인하고 승인자를 등록할 수 있어요(#181).** `conductor approval serve`가 `localhost:47219`에 승인 페이지를 띄우고 `conductor approver enroll`이 패스키를 `bot-policy.json`에 넣어요. 개인키는 기기 밖으로 안 나가고 Gestalt는 공개키만 보관해요.
  - 승인 요청 nonce는 메모리에만 두고 2분 안에 한 번만 받아요. 등록은 터미널에만 찍히는 8자리 코드를 넣어야 하고 한 번만 시도할 수 있어요.
- **Orca 항목에서 답한 승인을 게이트에 반영하는 경로를 열었어요(#172, #179, #180).** 답 본문에 등록된 승인자 서명이 있을 때만 받고 결정 ID로 중복 접수를 막아요. 전달 직전에 PR의 HEAD와 base를 다시 읽고 범위가 바뀌면 새 결정을 요청해요.
- **인터뷰와 스펙, 실행 스킬에서 `--conductor`로 계획을 컨덕터 주문으로 넘길 수 있어요(#175).**
- **운영권과 Orca 정기 자동화 대상을 한 번의 승인으로 함께 옮겨요(#174).** `bot handoff` 미리보기에서 두 채팅과 자동화 주기를 확인하고 부분 실패하면 재개 단계를 알려 줘요.
- **tick이 승인된 태그 배포와 워커 정리의 완료 증빙을 대조해 기록해요(#177).**
- **오르카 컨덕터 터미널을 손봤어요(#173, #176, #178).** 주문을 승인 필요, 진행 중, 대기, 끝남으로 나눴고 PR과 Jira 티켓 링크 메뉴를 붙였어요. 사이드바에 운영 채팅과 마지막 tick, 다음 정기 점검, 최근 게시 결과를 보여 줘요.

### Changed

- **0.160.1에서 device-skill-release 브랜치로만 나간 device 스킬 수정을 main에 합쳤어요.** 이번 버전부터 main 배포판에도 실려요.

### 남긴 것

- `readMergeEvidence`가 남기는 gh 실패 로그가 Touch ID 경로가 아닌 tick에서도 찍혀요. 동작은 그대로예요.

## [0.160.1] - 2026-11-24

### Fixed

- **device 스킬이 도구의 성공 응답 뒤 실제 화면과 입력값을 확인해요.** 탭이 빗나가면 전면 앱과 최신 캡처를 대조하고 한글은 필드에 들어간 글자를 확인한 뒤 제출해요. 화면 방향이나 기기가 바뀌면 좌표를 다시 확인해요.
- **iOS 실기기 설치가 멈췄을 때의 복구와 작업 뒤 러너 정리를 보완했어요.** USB 설치가 대기하면 같은 재서명 앱의 서명을 확인해 Xcode로 설치하고 접근성 요소를 읽어 연결을 확인해요. 종료할 때는 이번 작업에서 띄운 러너만 내려갔는지 확인해요.
- **오르카 컨덕터 터미널의 `bypass` 표시를 “자동 처리 내역”으로 바꿨어요.** 주문 카드와 이벤트 목록, 하단 집계에 같은 이름을 써요.

### 검증 범위

- device 문서에 적은 절차로 실기기를 다시 조작하는 검증은 하지 않았어요.

## [0.160.0] - 2026-11-24

### Added

- **컨덕터 주문의 스킬 체인에 대상 레포의 프로젝트 스킬을 넣을 수 있어요(#171).** 전에는 게슈탈트 스킬 15개만 받아서 레포에만 있는 릴리즈 절차 같은 스킬은 주문으로 못 맡겼어요.
  - `order add --skills repo:<이름>`으로 넣으면 대상 레포의 `.claude/skills/<이름>/SKILL.md`를 읽고 따르라고 워커 지시서에 적어요. `repo:`를 붙여 게슈탈트 스킬과 이름을 갈라 두어서 ship 판정과 승인 생략이 레포 스킬에는 안 붙어요.
  - 접수할 때 워커가 갈라질 자리(부모 워크트리나 `repoPaths`)에서 스킬 파일이 있는지 봐요. 경로를 모르거나 파일이 없으면 거절하고 레포 밖을 가리키는 링크도 거절해요.
  - 컨덕터 세션이 넣은 주문과 말로 넣은 주문만 받아요. 지라, 외부 큐, PR 감시에서 온 레포 스킬은 걸러 버려요.
  - 레포 스킬은 ship과 한 체인에 못 넣어요. 푸시나 태그처럼 레포 밖 상태를 바꾸기 전에는 늘 사람 승인을 받고 PR 없이 끝나면 워커가 `done`으로 보고해 주문을 닫아요.

### Fixed

- **좁은 오르카 터미널 화면이 옆으로 밀리던 문제를 고쳤어요.** 480px 이하 사이드바 배치에서 게이트 목록이 가장 긴 한 줄 문구 폭까지 늘어나 화면이 1000px 넘게 밀렸어요. 게이트 목록의 줄바꿈 배치를 끄고 그리드 칸이 내용 폭을 따라가지 않게 했어요.

### 남긴 것

- 접수는 지금 작업 트리에 스킬 파일이 있는지 보는데 워커는 커밋에서 갈라져요. 커밋하지 않은 스킬은 접수되고도 워커가 못 볼 수 있어요.

## [0.159.1] - 2026-11-24

### Fixed

- **오르카 컨덕터 화면에서 머지됐거나 취소된 주문은 워커로 옮겨 가는 버튼을 숨겨요.** 머지 뒤 워크트리가 정리된 주문을 누르면 "이 주문의 워크트리를 오르카에서 못 찾았어요"가 상단에 남았어요.
  - 터미널 화면의 이동 버튼과 두 번 누르기, 보드의 ↗ 버튼과 상세의 "워크트리로 이동", 사이드 패널의 카드 누르기가 같은 판정을 써요.
  - 상태가 바뀌기 전에 그려 둔 버튼이 남을 수 있어서 `worker.open`도 닫힌 주문이면 이유를 붙여 거절해요.

### 남긴 것

- `parked`, `done`, `failed` 주문은 워크트리가 남아 있을 수 있어 이동 버튼을 그대로 둬요.

## [0.159.0] - 2026-11-24

### Changed

- **컨덕터 상태에 sourceRef 게이트가 끝없이 쌓이지 않게 색인으로 옮겨요(#170).** 0.158.0에서 다음 PR로 미룬 상한이에요. PR 감시의 리뷰 수동 전환 게이트와 접수의 `no-procedure` 게이트가 base.json과 snapshot.json에 계속 남았어요.
  - 닫히고 보관 기간이 지난 sourceRef 게이트는 출처를 키로, 닫힌 시각을 값으로 하는 `askedSourceRefs`로 옮겨요. 접수와 PR 감시는 게이트와 이 색인을 함께 보고 같은 질문을 다시 열지 않아요.
  - 승인한 리뷰 수동 전환 게이트는 후속 주문이 생긴 뒤에만 옮겨요.
  - 출처가 `__proto__`면 색인에서 빠지던 문제도 함께 고쳤어요.
- **워커와 게이트를 주문 id로 찾을 때 배열을 매번 훑지 않아요(#170).** 상태가 바뀔 때 한 번 만드는 Map 인덱스로 바꿨어요. 주문 400개 기준으로 37ms에서 1.8ms로 줄었어요.
- **주문별 로그를 주문마다 파일 하나에 덧붙여요(#170).** 전에는 반영할 때마다 `<segment>.<from>.jsonl` 파일이 하나씩 늘었어요.
  - 덧붙이기 전 크기를 적어 두고 반영하다 죽으면 그 크기로 되돌려요.
  - 반영 한 번의 fsync는 주문 수 + 4번을 넘지 않아요.

### 검증 범위

- 컨덕터 워커가 로컬 리뷰 2라운드로 끝냈어요. 1라운드에서 5건을 반영했고 2라운드는 이슈가 없었어요. CI는 macOS와 Ubuntu에서 Node 22, 24로 통과했어요.

## [0.158.0] - 2026-11-24

### Added

- **컨덕터 tick이 하루 한 번 끝난 주문을 보관하고 운영 파일을 정리해요(#168).** 보관 제안서의 3단계예요. 전에는 `conductor archive`를 사람이 불러야만 돌았고 `prompts/`, `activity/`, `handoffs/`가 계속 쌓였어요.
  - tick이 잠금을 놓은 뒤 `archive/last-run.json`을 보고 하루에 한 번만 보관해요. 잠금을 못 잡으면 다음 tick이 다시 하고 오류로 멈추면 한 시간 뒤에 다시 해요.
  - 상태에서 빠지고 하루 넘게 안 바뀐 워커의 프롬프트와 활동 파일을 지워요. 워커 요약은 보관소 `workers/`로 먼저 복사해요. 인계 파일은 보관 기간(기본 14일)보다 오래된 것만 지워요.
  - 끝나고 한 달 지난 달은 `<YYYY-MM>.tar.gz`로 묶어요. 한 번에 성공한 달 2개, 1시간까지만 묶고 남은 달은 경고로 알려요.
  - 묶음을 풀기 전에 항목 이름이 전부 그 달 아래인지 보고 링크 대상이 그 달 밖을 가리키지 않는지도 확인해요.
  - 지우기는 `gestalt conductor archive prune --before <YYYY-MM>`으로 사람이 부를 때만 해요.
  - `~/.gestalt/conductor.json`의 `archive.enabled`로 꺼요. 파일을 지우는 일이라 레포 `gestalt.json`의 값은 안 받아요.
- **Orca 봇 채팅에서 머지 승인을 받고 운영권을 채팅끼리 넘겨요(#169).** 팀원은 GitHub 접수 봇으로 주문을 넣고 원래 이슈나 PR에서 상태를 봐요.
  - 운영권은 봇 ID와 채팅 ID로 남기고 tick과 같은 잠금에서 비교한 뒤 넘겨요. 넘기다 실패하면 지금 채팅이 그대로 운영권을 가져요.
  - 머지 게이트에 레포와 PR, HEAD, 검사 결과를 보여 주고 승인자가 게이트와 HEAD에 서명하면 기존 종료 경로로 처리해요.
  - 정책에 등록된 레포의 주문만 받고 팀 주문은 머지 승인이 필요한 범위로 고정해요.
- **배포 주문이 끝나면 대상 주문에 배포 성공을 자동으로 남겨요(#165).** 전에는 주문마다 `deploy report`를 손으로 남겨야 했고 빠뜨린 주문이 배포 대기로 계속 남았어요.
- **오르카 컨덕터 터미널에 결과 페이지 열기 버튼을 넣었어요(#167).** 결과 뷰어가 떠 있으면 그 주소를, 없으면 띄워서 시스템 브라우저로 열어요. `viewerOnStart`(기본 켜짐)로 플러그인이 뜰 때 뷰어를 미리 띄워요.

### Fixed

- **오르카 컨덕터 터미널이 머지된 주문을 진행 중처럼 그리던 문제를 고쳤어요(#166).** `merged`나 `done` 주문은 스킬 칩을 전부 끝남으로, 진행 막대를 100%로 그려요. 해제된 워커는 터미널을 찾지 않아요.
- **봉인 변조 테스트가 가끔 실패하던 문제를 고쳤어요.** 바꾼 바이트가 우연히 같은 값이면 변조가 안 돼서 테스트가 깨졌어요.

### 남긴 것

- 컨덕터 워커와 게이트 인덱스, sourceRef 게이트 인덱스와 상한은 다음 PR로 내요.
- 운영 파일 정리는 보관 잠금 안에서 동기로 훑어요. 운영 규모(파일 수백 개)에서는 잠금 시간이 크게 안 늘어서 그대로 뒀어요.

## [0.157.0] - 2026-11-23

### Added

- **컨덕터에 `removeDoneOrcaWorktrees` 옵션을 넣었어요.** 켜면 머지 없이 `done`으로 끝난 주문(리뷰 답글, 읽기만 하는 주문 등)의 오르카 워크트리도 정리할 때 지워요.
  - 머지를 확인하지 못한 주문이라 `--delete-branch`를 빼고 워크트리만 지워요. 브랜치에만 남은 커밋은 그대로 있어요.
  - `--force`는 안 붙여요. 커밋 안 한 변경이 있으면 오르카가 거절하고 정리 실패 게이트로 올라가요.
  - `failed`, `cancelled`, `parked` 주문은 켜도 남겨요. `removeMergedOrcaWorktrees`와 따로 켜고 끄며 사용자 전역 `~/.gestalt/conductor.json`에서만 읽어요.
  - `removeMergedOrcaWorktrees`만으로는 리뷰 답글 주문처럼 머지가 없는 주문의 워크트리가 계속 쌓였어요. 한 머신에서 30개 가까이 남은 걸 보고 넣었어요.
- **컨덕터 스킬에 Orca 봇 채팅의 컨텍스트 인계 절차(7-1-B)를 넣었어요(#164).** Codex로 도는 봇 채팅은 Claude Code 세션 id와 컴팩트 기록이 없어 자동 인계와 세션 소유권 차단이 안 걸렸어요.
  - 봇 채팅인지 가리는 법과 인계 메모 위치, 홈 채팅 교체(`orca bot new-chat`), 다른 채팅으로 맡기기(`--chat new --type handoff`)를 적었어요.
  - 메모에 넘기기 직전의 `lastTickAt`을 그대로 적고 이어받는 쪽이 그 값으로 중복 tick을 확인해요.
  - 감시는 운영을 넘기는 인계가 성공한 뒤에만 꺼요. 실패하거나 일만 맡긴 위임이면 그대로 둬요.

### 남긴 것

- 이미 `released`로 바뀐 워커는 옵션을 켜도 다시 보지 않아요. 옵션을 켜기 전에 끝난 주문의 워크트리는 `orca worktree rm`으로 직접 지워야 해요.

## [0.156.0] - 2026-11-23

### Added

- **`gestalt conductor exec-path`가 런처 없이 CLI를 부를 경로를 JSON으로 알려 줘요(#163).** 지금 도는 CLI의 node 경로와 node 옵션, 심링크를 푼 진입 파일을 돌려줘요. 개발 체크아웃이 tsx 로더로 돌 때 쓰는 `TSX_TSCONFIG_PATH`도 같이 넘겨요.
- **컨덕터 `status --json`이 `conductor.session`에 최근 tick을 돌린 세션의 id와 작업 디렉토리를 실어요.** 오르카 플러그인이 이 값으로 컨덕터 세션의 터미널을 찾아가요. 세션이 없으면 필드를 안 실어요.
- **오르카 플러그인의 컨덕터 터미널을 손봤어요.**
  - 카드를 레포별로 묶고 묶음 머리에 오르카 프로젝트 이름(없으면 레포 이름)과 카드 개수를 적어요. 바쁜 레포가 위로 오고 카드 메타 줄에서는 레포를 뺐어요.
  - 주문 번호를 워커 종류 색 배지로 강조하고 제목과 줄을 나눴어요. 긴 제목은 잘리지 않고 줄 수가 늘어나요.
  - 주문 번호 옆에 복사 버튼과 이동 버튼을 뒀어요. 복사하면 화면 아래에 무채색 토스트가 떠요. 이동은 카드를 두 번 누르는 것과 같아요.
  - 메타 줄을 레포, 티켓, PR, 계정, 기준 브랜치 이름표가 달린 여러 줄로 바꿨어요.
  - 상단 바의 "결과 뷰어 ↗"가 결과 뷰어 첫 화면을 열고 컨덕터 칸의 "세션으로 이동"이 컨덕터 세션 터미널로 가요.
  - 폰 페이지에는 버튼을 싣지 않아요.

### Changed

- **오르카 플러그인이 gestalt CLI를 부를 때마다 셸 런처와 npm exec를 다시 타지 않아요(#163).** 호출마다 2~3초가 더 들던 걸 처음 한 번 `exec-path`로 받은 bin을 node로 바로 부르게 바꿨어요.
  - bin이 사라지거나 설정이나 `installed_plugins.json`이 바뀌면 다시 찾아요. 찾기에 실패하면 설정한 명령을 그대로 불러요.
  - 받아 둔 경로로 부른 프로세스가 아예 안 떴을 때만 다시 찾아 한 번 더 불러요. 한 번이라도 뜬 명령은 실패해도 다시 안 불러서 `order remove`가 두 번 돌지 않아요.
  - `exec-path`를 모르는 옛 CLI로 판정하는 건 그 오류로 끝났을 때만이에요. 다른 실패와 제한 시간 초과는 1분 뒤 다시 찾아요. env는 `TSX_TSCONFIG_PATH`만 받고 node와 진입 파일은 절대 경로만 받아요.

### 남긴 것

- 오르카 채팅 탭은 포커스할 API가 없어요. 컨덕터 세션이 채팅 탭이면 "세션으로 이동"은 워크스페이스만 열고 탭은 직접 고르라고 알려요.
- 복사 버튼은 클립보드 권한이 없는 iframe 안이라 실제 오르카에서 어느 경로로 복사되는지 아직 확인 못 했어요. 막히면 화면 위에 주문 번호를 띄워 직접 복사하게 해요.

## [0.155.0] - 2026-11-23

### Added

- **`gestalt conductor archive`로 끝나고 기간이 지난 주문을 보관소로 옮겨요(#161).** 지금까지는 끝난 주문을 상태에 계속 들고 있어서 `base.json`과 `snapshot.json`이 저장소를 쓰는 만큼 커졌어요.
  - 끝난 주문(done, failed, cancelled, parked) 중 `updatedAt`이 기간(기본 14일, `--older-than`)보다 오래된 것을 `archive/<YYYY-MM>/<주문 id>/`에 `events.jsonl`과 `order.json`, `refs/`로 옮기고 상태에서 빼요. `--dry-run`은 고른 결과만 보여 줘요.
  - 반영할 때마다 이벤트를 주문별로 `order-logs/<주문 id>/`에 모아 둬요. segment가 지워진 뒤에도 그 주문의 앞쪽 이벤트가 보관소에 남아요.
  - 열린 게이트나 멈춘 워커, 안 거둔 워커, 열린 정리 실패 게이트, 승인했지만 안 올린 슬랙 게시가 남은 주문은 옮기지 않고 `blocked`에 이유를 남겨요.
  - 보관한 주문은 `archivedOrders`에 출처와 상위 주문, parked 주문의 PR을 남겨요. 접수와 하위 주문 상한, PR 감시가 이걸 보고 같은 출처로 주문을 다시 만들지 않아요.
  - `order remove`로 지운 주문도 같은 기간이 지나면 모아 둔 이벤트를 보관소로 옮겨요. 주문에 안 붙는 컨덕터 게이트는 닫히고 기간이 지나면 버리지만 `sourceRef`가 있거나 승인 뒤 할 일이 남은 게이트는 둬요.
  - 보관 파일과 `base.json`을 fsync한 뒤에만 원본을 지워요. 어느 단계에서 죽어도 다시 부르면 같은 결과가 나와요.
- **컨덕터 `status --json`이 머지 뒤 배포를 기다리는 주문에 `awaitingDeploy`를 켜요(#162).** 엔진과 같은 기준 함수(`waitsForDeploy`)를 써요. 오르카 플러그인은 이 주문을 패널과 보드, 터미널, 폰 페이지에서 "배포 대기"로 따로 묶어 그려요. 값이 없는 옛 CLI에서는 전처럼 머지됨으로 보여요.

### 검증 범위

- 보관 PR은 로컬 리뷰를 네 라운드 돌렸어요. high는 1라운드 5건, 2라운드 2건에서 0건으로 줄었고 4라운드에 Pass를 받았어요. 주로 늦게 온 이벤트 거르기와 fsync 순서, 보관 뒤 tick이 할 일을 잃는 경우가 걸렸어요.
- `~/.gestalt/conductor` 사본에서 `--older-than 7`로 123개를 옮겼고 보관 뒤 `status --json`이 정상으로 열렸어요. 원본은 읽기만 했어요.
- gate와 GitHub CI 네 건(Ubuntu와 macOS의 Node.js 22와 24)을 모두 통과했어요.

### 남긴 것

- 보관은 아직 사람이 불러요. tick이 하루 한 번 부르는 일과 `prompts/`, `handoffs/`, 워커 `activity/` 파일 정리는 다음 단계에서 넣어요.
- `sourceRef`가 있는 닫힌 컨덕터 게이트는 상한 없이 쌓여요. 출처별 색인으로 줄이는 일도 다음 단계에서 봐요.
- 0.155.0 전 gestalt는 `archivedOrders`를 몰라요. `archive`를 처음 부르기 전에 컨덕터 세션과 워커가 쓰는 gestalt를 맞춰야 해요.

## [0.154.0] - 2026-11-23

### Added

- **컨덕터가 워커의 Claude Code 트랜스크립트를 끝에서부터 이어 읽어 지금 하는 일을 봐요(#159).** 지금까지는 체크포인트와 보고 요약, 터미널 마지막 줄만 봐서 워커가 보고하기 전에는 무엇을 하는지 몰랐어요.
  - tick이 워커마다 지금 tool과 고친 파일, todo, 서브에이전트, 최근 tool을 `activity/`에 저장해요. 디렉토리는 0700, 파일은 0600이에요.
  - `status --json --with-activity`를 붙이면 주문마다 이 값을 더 실어요. 플래그 없는 `status`와 tick 출력에는 안 실려서 컨덕터 세션 토큰은 그대로예요.
  - `browse`에 재개 회차별 "작업 내용" 탭을 붙였어요. tool 타임라인과 assistant 글을 시간순으로 섞어 보여 주고 도는 워커가 있으면 5초마다 이어 읽어요. 끝난 워커는 `activity/<워커 id>.summary.json`에 남긴 타임라인 요약으로 그려요.
- **오르카 플러그인의 컨덕터 터미널 카드와 데스크톱 상세가 작업 내용을 그려요.** 카드에는 지금 tool과 고친 파일 수, todo 진행, 서브에이전트 수를 그리고 데스크톱 상세의 "전체 보기"는 `browse`의 작업 내용 탭을 열어요. 플래그를 모르는 옛 CLI면 작업 내용 칸만 비워요.
- **같은 레포 워커끼리 고친 파일이 겹치면 tick `warnings`에 한 줄 남겨요.** 겹친 파일이 `overlapGateFiles`(기본 5개)를 넘으면 뒤에 뜬 주문에 `file-overlap` 게이트를 열어요. 승인이면 이어서 진행하고 거절이면 고친 내용을 그대로 두고 done으로 보고해요. 상대 주문이 여럿이면 하나씩 답을 받은 뒤 다음 상대를 물어요.
- **백그라운드로 gate를 띄우고 턴을 끝낸 채 `gateStallAfterSec`(기본 900초)를 넘긴 워커에 포그라운드로 다시 돌리라는 말을 워커당 한 번 보내요.**

### Changed

- **끊김 판단 순서를 트랜스크립트 리더, 터미널 probe, 끊김 순으로 바꿨어요.** `staleAfterSec` 안에 리더가 활동을 봤으면 살아 있는 것으로 보고 `lastSeenAt`을 당겨요.
- **컨덕터 스킬 4절에 `file-overlap` 확인 자리를 넣었어요(#160).** #159는 이 게이트를 문서에만 적어서 게이트가 열려도 컨덕터 세션이 무엇을 보여 주고 어떻게 물어야 하는지 몰랐어요. 2절에는 tick이 보낸 gate 재실행 알림을 컨덕터가 다시 보내지 않도록 적었어요.

### 검증 범위

- 작업 내용 탭은 요청이 경로를 정하지 않아요. `/api/orders/<id>/work`는 주문 id만 받고 서버가 워커 기록으로 트랜스크립트를 찾아요. tool 결과는 탭에도 요약에도 싣지 않고 어시스턴트 본문과 명령 앞부분은 비밀 값을 가린 뒤 실어요.
- gate와 GitHub CI 네 건(Ubuntu와 macOS의 Node.js 22와 24)을 모두 통과했어요.

### 남긴 것

- Codex 워커는 트랜스크립트를 읽지 않아서 activity와 tasks, subagents 칸이 비어요. #159에서 일부러 범위에서 뺐어요.
- 서브에이전트 트랜스크립트는 읽지 않고 부모 세션의 tool 호출로만 세요.

## [0.153.0] - 2026-11-23

### Added

- **컨덕터 상태 저장소가 `base.json`에서 시작해 남은 로그만 재생해요(#158).** 저장소를 열 때마다 `events.jsonl`을 처음부터 재생해서 오래 쓸수록 여는 시간이 늘었어요. 실데이터 사본으로 반영해보니 상태는 같고 여는 시간은 39ms에서 12ms로 줄었어요.
  - 재생 순서는 `base.json`, `segments/*.jsonl`(이름순, 반영한 길이 뒤만), `events.jsonl`이에요. `base.json`이 없으면 빈 상태에서 시작해서 기존 저장소는 그대로 열려요.
  - 반영 함수 `foldEvents`를 넣었지만 아직 부르는 곳은 없어요. 끝난 주문 보관과 tick 자동 반영은 다음 PR에서 켜요. 읽는 쪽을 먼저 배포해 두려고 이번에 따로 냈어요.
- **반영은 `events.jsonl`을 다시 쓰지 않고 이름만 바꿔 segment로 떼어 내요.** 워커가 잠금 없이 덧붙이기 때문이에요.
  - tick과 같은 `tick.lock`을 잡고 `base.json`은 fsync한 뒤에만 segment를 지워요. 어느 단계에서 죽어도 다시 열면 같은 상태가 나와요.
  - 이번에 떼어 낸 segment는 다음 반영까지 남겨서 늦게 붙은 줄도 잃지 않아요. 지우기 직전에 줄이 더 붙었으면 한 번 더 미뤄요.
  - segment 이름은 순번 10자리가 앞이라 시계가 뒤로 가도 떼어 낸 순서대로 정렬돼요.

### Changed

- **결과 보기와 웹 뷰어, 최근 이벤트도 같은 순서로 읽어요.** 웹 뷰어 캐시 키에 `base.json`과 segment마다의 크기와 mtime을 넣었어요.
- **잠금 없이 읽는 쪽은 앞뒤로 저장소 모양을 비교해 바뀌었으면 다시 읽어요.** 다섯 번 읽어도 계속 바뀌면 어긋난 상태 대신 에러를 내요. `status --json`은 최근 이벤트를 못 읽으면 실패하지 않고 빈 목록과 `recentEventsError`를 실어요.
- **깨진 `base.json`은 빈 상태로 넘기지 않고 경로를 붙여 멈춰요.** 이름 꼴이 아닌 `segments/` 파일은 읽지도 지우지도 않아요.

### 검증 범위

- #158은 로컬 리뷰를 네 라운드 돌렸고 이슈가 11건, 8건, 4건, 1건으로 줄었어요. 3라운드에 줄바꿈 없이 끝난 마지막 줄을 두 번째 반영이 지워 이벤트가 빠지는 회귀가 걸려서 고쳤어요. 4라운드 warning 1건은 고쳤지만 다시 리뷰하지는 않았어요.
- gate(테스트 9490개 통과)와 GitHub CI 네 건(Ubuntu와 macOS의 Node.js 22와 24)을 모두 통과했어요.

### 남긴 것

- `fold.ts`의 `writeDurable`은 `writeJsonAtomic`에 fsync만 더한 사본이에요. 보관 PR에서 합칠지 봐요.
- `replay`에 시작 위치를 주면 깨진 줄 에러의 줄 번호가 파일 기준이 아니라 범위 안 번호예요.

## [0.152.0] - 2026-11-23

### Added

- **컨덕터가 워커 보고를 적용할 때 refs가 가리키는 저장소 밖 텍스트 파일을 `refs/<주문 id>/`로 복사해요(#156).** 워커는 결과 원문을 `/tmp`나 자기 워크트리에 두고 경로만 보내서 워커를 거두거나 재부팅하면 파일이 사라졌어요. 2026-11-20 상태 저장소를 확인해보니 refs가 가리키는 파일의 35%쯤이 이미 없었어요.
  - 대상은 절대 경로와 `~/` 경로의 md, markdown, txt, log, json, diff, patch 파일이에요. URL과 디렉토리, 없는 파일, 바이너리는 건너뛰어요.
  - 파일 하나는 256KB까지 담고 넘으면 앞부분만 남겨 `truncated`로 표시해요. 보고 하나는 1MB까지 담고 넘는 파일은 `report-limit`으로 남겨요. 남아 있던 refs 파일 154개가 최대 111KB여서 정상 보고는 통째로 들어가요.
  - 이벤트의 `refs`는 워커가 보낸 값 그대로 두고 사본 결과를 `refCopies`에 따로 남겨요. 옛 이벤트는 이 칸이 없을 뿐이라 그대로 재생돼요.
  - 복사가 실패해도 던지지 않고 `skipped: 'error'`로 남겨서 보고 적용과 기록은 그대로 가요.
- **`order show`가 보고마다 `사본:` 줄을 보여 줘요.** `--json`에는 `reports[].refCopies`와 `stateDir`가 실려요. `order remove`는 같은 잠금 안에서 그 주문의 사본 디렉토리도 지워요.
- **끝난 주문 보관 설계 제안(`docs/proposals/conductor-archive.md`)을 올렸어요.** 열린 질문 다섯 개는 2026-11-22에 제안 값으로 정했고 구현은 다음 PR에서 해요.

### Changed

- **컨덕터 스킬이 사본이 있으면 원래 경로보다 사본을 먼저 읽어요.** 같은 PR의 리뷰 주문이 같은 경로에 결과를 덮어쓰면 원래 경로가 다른 주문의 본문을 가리키기 때문이에요.
  - `denied`로 남은 ref와 사본 없는 상대 경로나 `..` 경로, 커밋 SHA나 브랜치로 본문이나 diff를 읽는 일은 사용자가 지시할 때만 해요.

### Security

- **비밀이 있을 법한 자리는 복사하지 않고 `denied`로 남겨요.** 홈 바로 아래 점 디렉토리와 `~/Library`, 이름에 credential이나 secret, token이 들어간 파일, `.env` 꼴 파일이 대상이에요.
  - 워커가 적은 경로와 심링크를 푼 실제 경로를 둘 다 보고 홈 안 판정은 대소문자를 가리지 않아요.
  - 마지막 칸이 심링크인 파일과 `..` 경로는 복사하지 않아요. 판정한 실제 경로를 `O_NOFOLLOW`로 열고 dev와 ino가 같은지 본 뒤 그 fd로만 읽어요. 비밀 자리에서 열다 실패한 파일도 `denied`로 남겨요.
  - 사본 디렉토리는 0700, 사본 파일은 0600이에요.

### 검증 범위

- #156은 로컬 리뷰를 열두 라운드 돌렸어요. 라운드마다 스킬의 읽기 규칙 문장에서 우회로가 하나씩 나와서 상한 5를 넘겼고 마지막 라운드에 high가 0건이 됐어요. 그 라운드의 warning 2건과 정합 판정 1건은 고쳤지만 다시 리뷰하지는 않았어요.
- main으로 rebase한 뒤 gate(테스트 9290개 통과)와 GitHub CI 네 건(Ubuntu와 macOS의 Node.js 22와 24)을 모두 통과했어요.

### 남긴 것

- credential, secret, token은 부분 일치라 `design-tokens-review.md` 같은 문서도 `denied`가 돼요. 놓치는 쪽보다 덜 복사하는 쪽을 골랐고 사용자가 지시하면 원래 경로로 볼 수 있어요.
- gate의 사람 확인 자리(`gate.refs`)는 아직 원래 경로를 보여 줘요. 보관 PR에서 함께 봐요.
- 결과 뷰어는 아직 `refCopies`를 읽지 않아요.

## [0.151.0] - 2026-11-22

### Added

- **아키텍처 그림(`/architecture`, `ges_architecture`)을 오픈소스 뷰어 floorplan과 비교해 모자란 부분을 채웠어요(#155).** 기능과 화면 구성만 참고했고 코드는 가져오지 않았어요.
- **뷰어에서 바로 물어보는 라이브 Ask를 넣었어요.** `serve` 액션이 `127.0.0.1`에 서버를 띄우고 render 응답에 라이브 주소를 실어요. 뷰어 입력창에서 물으면 세션으로 넘어가고 새로고침 없이 화면이 바뀌어요.
  - 서버가 떠 있는 동안 같은 키와 HttpOnly 쿠키로 요청을 막아요. 막지 못하는 경우는 `docs/architecture-view.md`에 적었어요.
  - 본인용 HTML은 CSP `connect-src`에 라이브 서버 주소 한 줄만 열어요.
- **서비스가 4개를 넘으면 서비스마다 서브에이전트가 나눠 그리고 합쳐요.** 조각은 레포 밖 `$HOME/.gestalt/architecture/split/<키>/<서비스>`에 써요. 키는 체크아웃 경로에서 뽑아서 같은 origin의 다른 워크트리와 섞이지 않아요.
  - 나눠 그린 그림도 다시 돌리면 이어받기를 타요. 라이브 Ask는 아직 지원하지 않아서 뷰어 질문에는 대화로만 답해요.
- **전체 검색과 개요 패널을 넣었어요.** 모든 레벨을 한 번에 훑고 드릴다운 레벨 밖 맥락도 보여 줘요.
- **validate가 `stats`와 루프 신호를 돌려줘요.** 카드 제목과 흐름 단계, 레벨 요약의 작성 품질도 경고로 알려요. 지금은 경고만 하고 렌더는 막지 않아요.
- **엔드포인트를 맞출 때 `mountPrefix`도 비교해요.** 학습한 prefix와 점수 후보를 돌려주고 merge에서 레포 사이에 연결 안 된 엔드포인트를 알려요.

### Changed

- **다시 그려도 사람이 쓴 설명이 남아요.** 설명과 흐름, `summary`, `note`를 이어받고 label이 바뀐 노드도 한 번 더 짝을 찾아요.
  - 저장 IR에 커밋 해시를 남겨 근거가 낡았는지 비교해요. 근거 파일이 옮겨졌으면 후보 경로를 보여 줘요.
  - 근거 노드가 사라진 흐름은 지우고 `FLOW_DROPPED`로, 낡아서 버린 투영은 `PROJECTION_DROPPED`로 알려요.
- **카드를 담백하게 바꿨어요.** 카드 설명은 한 줄로 줄였어요. 카드가 많은 루트 레인은 덩어리로 접고 바깥 맥락은 네 장까지만 펼쳐요. 배치 상수는 `src/architecture/layout-tuning.ts`에 모았어요.
- **테마를 무채색으로 바꿨어요.** 무채색 바탕에 잉크색 강조와 회색 선, 화면에 고정된 점 격자를 써요. 테마 토큰과 글자 대비를 테스트로 확인해요.

### Fixed

- **만든 HTML을 남에게 넘겨도 비밀값이 안 새게 막았어요.** 글자 칸에 들어간 비밀값을 가리고 HTML에 해시 CSP를 넣었어요. 레포가 공개인지 보고 산출물을 `.gitignore`에 넣을지 정해요. GitHub INTERNAL 레포는 프라이빗으로 봐요.
  - 따옴표 없는 대입과 중첩 대입(`Environment=DB_PASSWORD=...`), `--password=` 인자까지 가려요.
- **저장 IR에서 다시 들어온 가린 excerpt가 불일치 경고를 내던 문제를 고쳤어요.** `[비밀값]` 앞부분만 코드 줄과 맞추고 맨 앞이 가려졌으면 줄 범위만 봐요.
- **실행 단계 테스트가 macOS CI에서 시간 초과로 실패하던 문제를 고쳤어요.** 완료 보고를 처음 낼 때 drift 측정용 임베딩 모델을 띄우는 데 5초를 넘겼어요. 그 경로를 타는 테스트 파일 12개가 `beforeAll`에서 모델을 미리 띄워요.

### 검증 범위

- #155는 로컬 리뷰를 열 라운드 돌렸어요. 이슈가 29건에서 시작해 마지막 라운드에 1건으로 줄었고 escalate 없이 통과했어요.
- GitHub CI는 Ubuntu와 macOS의 Node.js 22와 24 조합 네 건을 모두 통과했어요. 화면은 1400px과 390px, 다크와 라이트로 전후를 비교했어요.

### 남긴 것

- 라이브 Ask를 실제 Claude 세션에서 끝까지 돌려보지 않았고 CSP도 실제 Chrome에서 확인하지 않았어요.
- 라이브 서버에 유휴 종료가 없어요. 390px 폭에서는 툴바가 넘쳐요.
- 레포가 프라이빗에서 퍼블릭으로 바뀔 때 이미 커밋된 본인용 HTML을 어떻게 다룰지 아직 안 정했어요.
- 값에 쉼표가 든 비밀번호와 `-Dpassword=`는 일부러 안 가렸어요. 반대로 `password=User.get(1)`처럼 멀쩡한 줄이 가려지는 건 받아들였어요.

## [0.150.0] - 2026-11-20

### Added

- **오르카 플러그인에 컨덕터 터미널 화면을 추가했어요(#153).** 컨덕터가 굴리는 워커가 어느 스킬의 어느 단계에 있는지 한 화면에서 봐요. 에디터 탭과 사이드바 패널, 폰 웹 페이지(`?view=terminal`)가 같은 마크업을 써요.
  - 끝나지 않은 주문마다 카드가 뜨고 스킬 체인과 단계, 라운드, 대기 사유, 다음 할 일이 붙어요. "상세"를 펼치면 워커 에이전트 상태와 터미널 마지막 24줄을 4초마다 다시 읽고 "터미널로 이동"으로 워커 터미널에 바로 가요.
  - 워커 에이전트를 못 찾으면 다른 터미널의 출력을 워커 것처럼 보여 주지 않으려고 출력을 안 읽어요. 이동은 워크트리의 첫 터미널로 가고 그 이유를 화면 위에 적어요.
  - 플러그인 권한에 `agent:read`와 `terminal:read`를 더했어요. 플러그인을 다시 불러오면 승인 화면이 한 번 더 뜰 수 있어요.
- **`gestalt conductor status --json`에 워커 단계와 최근 이벤트를 실었어요.** 주문마다 `skillChain`과 `checkpoint`, `waiting`, `account`를 싣고 최상위에 `conductor`와 `recentEvents`(기본 50개)를 더했어요. 새 필드는 값이 없으면 아예 빼서 옛 CLI 출력과 호환돼요.
  - 최근 이벤트는 이벤트 로그 끝 128KB만 읽어요. status를 부를 때마다 읽는 경로라 처음 잡은 512KB에서 줄였어요.

### Changed

- **인증 없는 폰 페이지에 싣는 내용을 좁혔어요.** 터미널 출력과 `stateDir`, 워크트리 경로, CLI 오류 원문, 계정 이름을 싣지 않아요. 워커가 직접 쓴 글(다음 할 일, 대기 사유, bypass 내용, 보고 요약)도 경로나 토큰이 섞일 수 있어서 빼고 시각과 유형, 주문 id만 남겨요.

### Fixed

- **humanize D-8이 현재형 감정 과장 표현도 잡아요(#154).** 정도 부사 뒤 과거형만 잡아서 대화 답변에 흔한 현재형이 그대로 지나갔어요. 비교나 정도 부사, 지시 주어 뒤의 "아프다"를 시제와 상관없이 잡고 신체 부위가 주어인 실제 통증은 빼요.

### 검증 범위

- #153은 로컬 리뷰를 4라운드 돌려 승인받았어요. 라운드마다 이벤트 로그 읽기 범위와 폰 노출 범위, 첫 터미널로 간 이유 전달, 화면 복귀 때 상태 재조회, 접근성 안내 영역을 고쳤어요.
- GitHub CI는 Ubuntu와 macOS의 Node.js 22와 24 조합 네 건을 모두 통과했어요. 오르카 플러그인 테스트 101개도 통과했어요.

### 남긴 것

- 실제 오르카에서 `agents.list`가 `workspace.list`의 workspace id를 그대로 받는지는 아직 확인하지 못했어요. 안 받으면 상세에 오류가 남고 첫 터미널, 워크트리 순으로 물러나요.
- 안내 영역이 같은 문장을 다시 읽어 주는지는 실제 스크린 리더로 확인하지 못했어요.

## [0.149.0] - 2026-11-19

### Added

- **모바일 기기 제어용 device 스킬을 추가했어요(#152).** 용도(research, check, qa)와 OS 버전을 보고 iph, mobile-mcp, Maestro, idb 중 도구를 골라요. 승인받아 셋업한 뒤 화면을 읽고 누르고 다시 읽는 순서로 조작해요.
  - 결제 직전에 멈추고 로그인은 대신 하지 않아요. 남의 앱 화면에 보이는 개인정보는 용도별로 다르게 다뤄요. research는 원본을 치환한 뒤에만 보고 check와 qa는 테스트 계정 화면을 그대로 보되 실제 고객 정보가 보이면 멈춰요.
  - 설치 명령은 확인한 버전으로 고정했어요. 설치 스크립트는 파일로 받아 보여 준 뒤에 실행하고 도구마다 출처와 텔레메트리 끄는 방법을 적었어요.

### Changed

- **research의 앱 화면 출처를 device 스킬에 맡겼어요.** Android와 iOS로 나눠 적던 출처를 모바일 앱 한 줄로 합쳤어요. 셋업이 안 되면 다음 출처로 내려가고 개인정보 치환은 research에 남겼어요.
  - 캡처는 레포 밖 임시 폴더에 두고 지우는 주체를 research로 정했어요. 지울 경로를 넣는 자리를 가드 첫 줄에 두었고 링크면 지우지 않아요.
  - 접근성 트리에서 개인정보가 아닌 메뉴 라벨만 화면 지도의 entryPath로 옮겨요.

### Fixed

- **임시 폴더 가드가 링크 대상까지 지우던 문제를 막았어요.** 셸 변수는 도구 호출 사이에 남지 않아 가드를 돌릴 때 경로가 비어 있었어요. 끝 슬래시를 모두 떼고 링크면 지우지 않아요.
- **첫 iph doctor 승인 조건을 세션 기준으로 바꿨어요.** 기기에서 doctor를 돌린 적이 있는지는 에이전트가 알 수 없어서 이 세션에서 승인받았는지로 판단해요.

## [0.148.0] - 2026-11-19

### Added

- **영상 요약과 읽기 렌즈를 공용 보관함에서 열어요.** `gestalt digest serve`를 실행하면 저장된 리포트를 최근 수정 순서로 보여 줘요. 제목과 자료 유형을 함께 좁힐 수 있어요.
- **발표 영상과 슬라이드 PDF를 함께 읽어요.** 영상 수집에 `--slides <PDF>`를 붙이면 리포트에서 영상 시각과 슬라이드 문단을 각각 열어요. 발표 중에 수치가 정정되는 등 두 자료가 다르면 양쪽 근거를 나란히 표시해요. PDF를 읽지 못하면 영상 요약은 이어 가요.
- **텍스트를 읽지 못한 PDF 쪽을 OCR해요.** 읽을 수 있던 쪽의 텍스트는 그대로 쓰고 OCR 문단은 검색과 위치 탐색에 써요. 수치 판정에는 기존 텍스트 근거를 써요. 읽지 못한 쪽은 수집 경고에서 확인할 수 있어요.
- **구간 리포트에 뒤이어 나온 구체화나 정정을 연결해요.** 본문에서 다루는 구간은 유지하면서 앞선 발언과 후속 발언의 시각을 따로 열 수 있어요. 후보를 고르면 저장할 때 두 인용을 각각 원문과 대조해요.

### Fixed

- **플레이어가 준비되지 않아도 영상 인용을 열 수 있어요.** 임베드가 로딩 중이거나 오류가 나면 인용 시각이 붙은 YouTube 탭을 한 번 열어요. 플레이어가 나중에 준비돼도 앞서 누른 인용을 다시 재생하지 않아요.

### 검증 범위

- 로컬 `pnpm gate` 재실행에서 테스트 8,357개와 플러그인 설치 테스트 2개가 통과했어요. GitHub CI는 Ubuntu와 macOS의 Node.js 22와 24 조합 네 건을 모두 통과했어요.
- MIT 공식 PDF의 OCR 문단과 원문 강조를 두 뷰어에서 확인했어요. Stanford 강의의 구간 안팎 발언과 공식 슬라이드를 대조했어요.

### 남긴 것

- 후속 설명 후보는 원문 어휘가 겹치는 발언을 찾으므로 다른 표현을 쓴 발언이 빠질 수 있어요. 실자료 전반의 LLM 요약 품질과 OCR의 수식과 수치 인식 정확도는 추가 확인이 필요해요.

## [0.147.0] - 2026-11-19

### Added

- **컨덕터의 배포 대기와 오르카 정리에 기한을 넣었어요(#150).** `deployWaitMaxSec`의 기본값은 86,400초(24시간)예요. 머지 뒤 기한까지 배포 신호가 없으면 지라를 옮기지 않고 주문을 `done`으로 바꿔요. 첫 tick에는 이미 기한이 지난 배포 대기 `merged` 주문이 한꺼번에 `done`으로 바뀌고 주문별 경고가 남아요.
  - `orcaReleaseRetryMaxSec`의 기본값은 7,200초(2시간)예요. 살아 있는 워커의 release가 거절되면 첫 거절 시각부터 재시도해요. 기한까지 거절이 이어지거나 생존을 확인할 수 없으면 게이트를 열어요. 새 워커를 띄울 자리가 없어도 재시도해요. 앞 워커가 복귀하면 그 주문을 이어 가게 해요.

### Changed

- **스냅샷을 쓰는 횟수를 줄였어요.** tick과 `order remove`를 마친 뒤에만 들여쓰기 없는 스냅샷을 써요. 체크포인트를 남길 때는 이벤트 로그만 써요.

### Fixed

- **wait가 바뀌어도 진행 중이던 tick 결과를 이어받아요.** 이전 wait는 소유권을 잃으면 `superseded`로 끝나고 전달할 결과를 별도 파일에 남겨요. 새 wait는 파일을 오래된 순서로 한 번씩 가져가 배포 경고와 지라 작업을 전달해요. 세션 ID를 가진 컨덕터가 살아 있을 때는 세션 ID 없는 wait가 감시를 가져갈 수 없어요.
  - 큰 넘김 보고서는 알림에 고유 경로를 실어요. 나중 wait가 공용 보고서를 갱신해도 먼저 나온 파일을 읽을 수 있어요.

## [0.146.0] - 2026-11-18

### Added

- **PRD 뷰를 목적별 탭 화면으로 나눴어요(#148).** 본문 앞에 빈칸과 교차 목록이 쌓여 기능별 근거와 완료 조건을 이어 읽기 어려웠어요. 이제 PRD, 기능명세서, 지표, 결정과 미확정, 검수 탭에서 따로 읽어요.
  - 왼쪽 레일과 상단 탭, 목차 트리를 두고 PRD 탭은 섹션 카드와 문서 정보를 보여 줘요. 원문 줄과 배지는 버튼으로 켜요. 기본은 다크이고 고른 탭과 테마를 기억해요.
  - 기능명세서 탭에 디렉토리와 카드 보기, parent 트리, 단계 필터, 이전과 다음 이동을 넣었어요. 근거, 경계, 지표, 수용 기준, 질문과 개발 준비 9칸을 한 화면에서 읽어요.
  - 지표는 역할별 표로 모으고 결정과 질문에는 확정 여부, 담당, 기한과 요구사항 링크를 달아요. 검수 탭은 `막힘`, `채워야 함`, `참고`, `문장`으로 나눠요.
  - 원문에 없는 빈칸은 예시로 채우지 않고 질문으로 드러내요. 없는 지표 역할이나 요구사항 연결도 추정하지 않아요.

### Fixed

- **"참고 12%"처럼 콜론 없이 쓴 참고 수치를 기준값 판정에서 빼요(#149).** 참고 바로 뒤에 숫자가 올 때만 참고 수치로 보고 "참고 문서" 같은 쓰임은 그대로 둬요. 괄호 안 참고와 줄바꿈 꼴도 회귀 테스트로 확인했어요.

## [0.145.0] - 2026-11-17

### Added

- **PRD 뷰에 기능명세서 칸과 문장 진단이 들어왔어요(#147).** 스키마 1.1.0에서 상하위 요구사항, 수용 기준, 개발 준비 칸, 중요도, 리스크 대응과 역할, 플랫폼을 옮길 수 있어요. 새 칸은 모두 선택이고 기존 1.0.0 JSON도 읽어요.
  - 원문에서 빠진 수용 기준과 개발 준비 칸, 미정 목표를 기능별 질문으로 모아요. 질문에는 블록 제목을 넣고 내부 필드 경로 대신 칸 이름을 보여 줘요.
  - 주체나 경계가 없는 요구사항, 모호한 표현, 대응 없는 리스크, 긴 문장과 AI 표현을 정보성 진단으로 알려 줘요. 원문은 고치지 않아요.
  - 없는 상위 요구사항과 질문 참조, 상위 순환과 3단 깊이를 검사해요. 원문 대조와 표 집계, 지표 기준값과 날짜 판정, HTML 경로 표시도 보완했어요.

### Fixed

- **끝난 주문에 남은 멈춘 워커를 컨덕터가 정리해요(#145).** done, failed, cancelled 주문의 stopped 워커가 남아 `order remove`를 막던 문제를 고쳤어요. parked 주문은 사람이 PR과 워크트리를 보관할 수 있어 정리 대상에서 빼요.
  - git 워커는 같은 레포끼리 차례로 정리해요. 커밋하지 않은 변경이 있으면 강제로 지우지 않고 실패로 알려 줘요.
- **플러그인 획득 중 종료 신호가 겹쳐도 먼저 받은 TERM이나 HUP을 유지해요(#146).** 뒤늦은 SIGINT가 래퍼의 종료 신호를 덮어쓰지 않도록 했어요. 신호 도착 순서와 npm 자식에게 전달되는 신호를 테스트로 확인했어요.

## [0.144.0] - 2026-11-16

### Added

- **이미 있는 PRD 마크다운을 카드형 HTML 한 장으로 바꿔 보여 줘요(#143).** 새 스킬 `prd-view`와 MCP 도구 `ges_prd`가 들어왔어요.
  - `ges_prd`는 guide, source, validate, render 액션을 Passthrough로 처리해요. 서버는 LLM을 부르지 않고 결과 HTML은 `.gestalt/prd-view` 아래에 저장해요. 인라인 스크립트는 해시를 CSP에 실었어요.
  - 블록은 claim, requirement, metric, decision, question, prose 여섯 개에 compare, scope, quote, flow, stateMatrix, timeline, glossary, callout 여덟 개를 더해 열네 개예요.
  - 블록마다 원문 줄 범위를 달아 원문과 대조해요. src 범위와 id 중복, 지표 참조를 검사하고 원문에서 옮기지 못한 내용 줄 비율이 높으면 경고나 오류를 내요.
  - 원문 빈칸 검사가 베이스라인 숫자, 기한 날짜 꼴, TBD 자리표시, 지표 연결, 가상 화법, 미확정 결정과 주장을 gaps로 모아요. lint 경고와 따로 응답에 싣고 화면 앞쪽 패널에 그려요.
  - 미확정 항목과 요구사항-지표 연결 표, 결정을 본문 앞에 모아 보여 줘요. audience가 두 종류 이상이면 목차에 대상별 보기 버튼이 생겨요.
  - 링크 주소 안 백틱 치환과 모아 보기 링크 중첩, overview id 충돌을 고쳤고 심볼릭 링크인 outDir은 거절해요.

### Fixed

- **컨덕터 워커가 만든 PR에도 수정 전 화면 스크린샷이 붙어요(#144).** 주문 설명이 단계를 직접 적으면 워커가 execute를 거치지 않아 수정 전 화면을 찍을 자리가 없었어요. ship이 pr 1단계에 넘기는 답에도 스크린샷 4번이 없어서 `prIntent.screenshots`가 늘 비었고 5.5단계가 돌지 않았어요.
  - 체인에 ship이나 pr이 있으면 워커 지시서 규칙 절에 `before-screenshot.md` 절차와 저장 경로를 실어요. 워커는 남의 레포에서 돌기 때문에 문서 경로는 패키지 위치에서 푼 절대 경로로 넘겨요.
  - ship이 화면 변경 여부와 manifest 유무를 보고 4번 답을 골라요. 배포 주소가 없으면 수정 후 화면만 붙여요. 전에는 고친 뒤의 로컬 주소를 전 주소로 적어서 수정 후 화면이 수정 전 칸에 붙었어요.
  - `verify:plugin`이 빌드본 launcher의 `BEFORE_SCREENSHOT_DOC` 경로가 실제로 있는지 확인해요. 빌드 깊이가 바뀌면 지시서가 조용히 예전 문구로 돌아가기 때문이에요.

## [0.143.0] - 2026-11-15

### Added

- **컨덕터 세션은 하나만 돌아요.** 컨덕터가 다른 탭에 떠 있는데 다른 세션에서 컨덕터 주문을 하면 tick을 부른 그 세션까지 컨덕터로 등록돼서 컨덕터가 둘이 됐어요.
  - 처음 tick을 돌리는 세션은 다른 컨덕터 세션이 `staleAfterSec`의 두 배(기본 1시간) 안에 tick을 돌렸으면 등록하지 않고 거절해요. 그 세션은 `order add`로 주문만 넣고 끝나며 주문은 떠 있는 컨덕터가 다음 tick에 받아요.
  - 등록에 성공한 세션은 나머지 세션에 `superseded.json`을 남겨요. 오래 쉬던 예전 세션이 다시 깨어나도 tick과 wait가 거절돼요.
  - 원래 세션이 닫혔는데 기한이 안 지났으면 `tick --take-over`로 넘겨받아요. wait에도 같은 옵션이 있어요. 기한을 두 배로 잡은 건 반복이 한가할 때 깨우는 간격이 `staleAfterSec` 근처까지 늘어나서예요.
  - 인계한 세션은 확인 대상에서 빠져서 인계받은 새 세션은 막히지 않아요.

### 남긴 것

- 두 세션이 거의 같은 순간에 처음 tick을 돌리면 서로를 넘겨받은 것으로 적어서 둘 다 멈출 수 있어요. 드문 경우라 잠금을 더하지 않았고 한쪽에서 `--take-over`를 한 번 부르면 풀려요.

## [0.142.0] - 2026-11-15

### Added

- **지휘자 세션이 감시 주기를 백그라운드 `gestalt conductor wait`로 돌려요(#142).** 전에는 `/loop`로 주기마다 깨어나서 할 일이 없는 주기에도 tick 결과와 판단이 대화에 쌓였어요. `autoCompactWindow`를 250k로 줄여 쓰니 쌓이는 속도가 곧 세션 수명이었고 지휘자 세션이 한두 시간마다 인계됐어요.
  - wait는 `pollIntervalSec`마다 tick을 돌리다가 호스트가 판단할 일이 생긴 tick에서만 결과를 내고 끝나요. 할 일 없는 tick은 아무것도 출력하지 않아요.
  - 끝난 이유는 `reason`에 `attention`(호스트 할 일, 새 게이트, 처음 보는 오류, 인계처럼 호스트가 볼 일), `timeout`(상한 동안 할 일 없음), `superseded`(나중에 뜬 wait가 이어받음) 중 하나로 실려요.
  - 상한은 새 설정 `waitMaxSec`(60~1500초, 기본 1500초)이에요. 상한이 지나도 마지막 tick이 끝나야 wait가 끝나서 Claude Code 백그라운드 명령의 제한 시간 30분 안에 마치도록 1500초로 막았어요.
  - 결과가 6000자를 넘으면 tick 본문을 빼고 `wait-last.json` 경로만 실어요. 이 파일은 `attention`으로 끝날 때만 써요.
  - 이미 보여 준 오류와 경고는 `wait-seen.json`에 남겨서 고쳐지지 않는 오류 하나로 wait가 띄우자마자 끝나지 않게 했어요. wait 하나 동안 한 번도 안 나온 문장은 그 wait가 끝날 때 빼서 고쳐졌다가 다시 나면 다음 wait가 깨워요.
  - 뜰 때 `wait.owner`에 표식을 써요. 컴팩트 뒤 중복으로 띄웠거나 닫힌 세션에 남은 wait는 다음 tick 앞에서 `superseded`로 끝나요. 닫힌 세션의 wait가 호스트 할 일을 가져가 버리는 걸 막으려고요.
  - 컨덕터 스킬 7절을 백그라운드 wait, loop 반복, 수동 실행으로 나눴어요. 백그라운드 알림이 없는 호스트는 기존 loop 경로를 그대로 써요. 워커 안에서는 wait를 거절해요.
- **워커가 대기 중이라고 알릴 수 있어요(#141).** CI나 사람 답을 정상적으로 기다리는 워커를 tick이 끊긴 워커로 보고 escalation을 올렸어요. 한 주문에서 헛 escalation이 53번 쌓였어요.
  - `worker report --status waiting --wait-for "<무엇을>" [--wait-until <ISO 시각>]`을 새로 받아요. tick은 대기를 보고한 워커를 끊김 판정에서 빼요. 다른 보고나 체크포인트가 오면 대기가 풀려요.
  - 대기 중인 오르카 워커도 `staleAfterSec`마다 터미널이 살아 있는지 보고 사라졌으면 재개해요.
  - 대기 시작부터 `waitingEscalateAfterSec`(기본 6시간)이 지났거나 `--wait-until`에서 `staleAfterSec`만큼 더 지나면 `no-procedure` 게이트로 올려요.
  - 사람이 그 워커의 게이트를 종료하면 대기 표시도 지워요. 대기 중에 올린 머지 승인을 상한 뒤에 닫았을 때 다음 tick이 같은 워커를 또 올리던 걸 막으려고요.

### Changed

- **`simple-approval`은 ship 단계 값이 있을 때만 bypass돼요(#141).** 전에는 detail을 안 보고 늘 bypass돼서 다른 승인 요청도 같은 종류로 올리면 그대로 통과했어요.
  - `--need-step ship-draft|ship-plan|ship-ready`(ship ⓐⓑⓒ)를 새로 받아요. step이 있고 주문 스킬 체인에 `ship`이 있을 때만 bypass하고 나머지는 사람 게이트로 올려요. bypass 기록에 step 값을 남겨요.
  - 배포 전에 떠 있던 워커는 step 없이 올리니 그 ship 승인은 확인 자리로 한 번 올라와요. 승인으로 종료하면 돼요.
- **인계 판정의 창 크기에 `autoCompactWindow`를 써요(#141).** 판정이 모델 창(200k 또는 1M)만 보고 비율을 세서 `autoCompactWindow`를 250k로 줄여 둔 세션은 컴팩트가 먼저 오고 인계가 안 걸렸어요.
  - 창 크기는 conductor `contextWindowTokens`, Claude 설정의 `autoCompactWindow`, 모델 추정 순으로 정해요. 설정은 관리 설정, 프로젝트 로컬, 프로젝트, 사용자(`CLAUDE_CONFIG_DIR` 우선) 순으로 읽고 모델 창보다 크면 모델 창을 써요.
  - 인계 모델의 `[1m]` 판정은 모델 창으로만 해요. 창을 250k로 줄였다고 1M 모델을 200k 모델로 내리면 안 돼서요.
  - 설정 파일은 컴팩트가 한 번 이상 왔을 때만 읽어요.

### 남긴 것

- 프로젝트 설정은 지휘자 세션 cwd 바로 아래 `.claude/`만 봐요. 하위 디렉토리에서 띄웠거나 `managed-settings.d` 드롭인에 둔 값은 못 찾아요.
- 한 wait 안에서 풀렸다가 다시 난 오류는 이미 본 것으로 보고 깨우지 않아요.
- 지휘자 탭이 닫힐 때 Claude Code가 백그라운드 wait를 함께 끝내는지는 실환경에서 아직 확인하지 못했어요. 안 끝나도 새 wait가 뜨면 `superseded`로 끝나요.

## [0.141.1] - 2026-11-14

### Fixed

- **`worker_done` 없이 끝난 오르카 워커도 컨덕터가 정리해요(#140).** 워커가 컨덕터에는 결과를 보고하고 오르카에는 완료 신호를 안 보낸 채 나가면 tick의 워커 정리가 `dispatch_inactive`로 계속 거절되고 `cleanup-failed` 게이트가 열렸어요. 오르카는 끝난(settled) 워커만 `worker-release`를 받는데 이런 dispatch는 `ready`로 남아 있어서예요.
  - `worker-release`가 `dispatch_inactive`로 거절되면 `worker-show`를 다시 봐요. 프로세스가 이미 끝났으면(`liveness`가 `exited`나 `gone`) `worker-stop`으로 dispatch를 `stopped`로 바꾸고 `worker-release`를 한 번 더 불러요. stop만으로는 터미널이 남아 있어서 release까지 불러야 정리가 끝나요.
  - 프로세스가 아직 살아 있거나 상태를 모르면 멈추지 않고 실패로 올려요. 에러 문구에 `worker-stop` 안내가 붙어요. 다른 거절 코드는 전처럼 그대로 실패예요.
  - 정리가 끝난 뒤 워크트리는 전처럼 `--force` 없이 지워요.
- **런처의 외부 명령 실패 문구에 하위 명령까지 보여요(#140).** 전에는 `orca orchestration 실패(1)`, `git -C 실패(1)`처럼 나와서 어느 호출이 실패했는지 알 수 없었어요. 이제 `orca orchestration worker-stop 실패(1)`, `git worktree add 실패(1)`처럼 나와요.

### 남긴 것

- 워커가 `worker_done` 없이 끝나는 원인은 고치지 않았어요. 워커 지시서의 마무리 단계에서 완료 신호가 빠지는 경로가 있는지 따로 봐야 해요.
- show와 stop 사이에 프로세스가 다시 살아나지 않는다는 건 실제 dispatch로 확인한 동작에 기댄 가정이에요. 오르카 문서로는 확인하지 못했어요.

## [0.141.0] - 2026-11-14

### Added

- **인계 뒤 이전 지휘자 탭을 자동으로 닫아요(#139).** 컨덕터가 새 세션으로 넘기고 나면 넘긴 세션의 오르카 탭이 그대로 남아 사람이 하나씩 닫아야 했어요.
  - 오르카로 새 세션을 띄우면 `handoff` 명령이 넘긴 세션의 터미널 탭을 `handoff.json`에 적어요.
  - 새 세션의 tick이 인계 시각부터 `handoffCloseAfterSec`(기본 600초)가 지난 뒤 그 탭을 닫아요. 기한 안에 새 세션이 첫 tick을 돌려 등록됐을 때만 닫아요. 새 세션이 못 떴으면 이전 탭이 사람이 이어 돌릴 자리라서예요.
  - 대기 시간은 사용자 전역 `~/.gestalt/conductor.json`의 `handoffCloseAfterSec`로 바꿔요(0~86400). 0이면 닫지 않아요. 남의 레포가 탭을 닫게 하면 안 돼서 레포 `gestalt.json`으로는 못 바꿔요.
  - 오르카가 없거나 채팅 탭이면 닫지 않고 경고만 남겨요. 채팅 탭은 오르카 CLI로 닫을 수 없어서예요. 닫다 실패해도 경고만 남기고 탭은 사람이 닫아요.
  - 플러그인을 업데이트한 뒤 새로 하는 인계부터 적용돼요. 업데이트 전에 남은 인계 기록에는 탭 정보가 없어서 닫지 않아요.

### Fixed

- **이전 탭을 엉뚱하게 닫거나 두 번 닫지 않게 했어요(#139).**
  - 닫을 탭이 지금 tick을 돌리는 탭과 같거나 터미널 핸들 꼴이 아니면 닫지 않아요.
  - tick 둘이 같은 기록을 함께 닫지 않게 세션 디렉토리에 `close-claim`을 먼저 만들어요. 같은 세션이 다시 인계하면 `handoff` 명령이 새 기록을 쓰기 전에 이 파일을 지워요. 남겨 두면 tick이 새 기록을 이미 잡힌 것으로 보고 알림 없이 건너뛰었어요.
  - tick이 탭을 닫는 사이 같은 세션이 다시 인계하면 옛 기록에 닫은 결과를 붙여 새 기록을 덮었어요. 쓰기 직전에 다시 읽어 인계 시각이 바뀌었으면 쓰지 않아요.

### 남긴 것

- 닫기 도중 tick이 끊기면 `close-claim`만 남고 그 기록은 다시 안 봐요. 이때는 `close-claim`에 적힌 시각을 보고 사람이 탭을 닫아요.

## [0.140.0] - 2026-11-14

### Added

- **인계로 띄우는 새 지휘자 세션을 effort high로 띄워요(#138).** 컨덕터가 세션을 넘길 때 새 세션이 기본 추론 수준으로 떠서 사람이 `/effort`를 다시 맞춰야 했어요.
  - 오르카 `agent launch`에 `--model`과 `--effort`를 실어요. 오르카는 `--effort`를 `--model` 없이 받지 않아서 모델이 꼭 있어야 해요.
  - 모델은 `handoffModel` 설정을 먼저 쓰고 비어 있으면 이전 세션 트랜스크립트의 모델을 이어요. 1M 창으로 셌으면 `[1m]`을 붙이고 설정 모델에는 붙이지 않아요.
  - 추론 수준은 `handoffEffort` 설정으로 바꿀 수 있어요.
  - 모델을 모르면 두 플래그를 빼고 띄운 뒤 `/effort`로 맞추라고 알려요. claude가 아닌 에이전트에는 싣지 않아요.

### Fixed

- **트랜스크립트에서 읽은 인계 모델 id도 형식을 검사해요(#138).** 설정 스키마의 모델 정규식을 `HANDOFF_MODEL_RE`로 빼서 같은 검사를 걸었어요. 허용하지 않는 꼴이면 모델 없이 띄우고 `/effort` 안내로 넘겨요.

## [0.139.0] - 2026-11-14

### Added

- **컨덕터가 GitHub에서 직접 머지하거나 닫은 PR을 알아채요(#137).** 넘겨받기 없이 사람이 GitHub에서 PR을 바로 머지하면 컨덕터가 알 길이 없었어요. PR 상태를 보는 건 `human-owned` 주문뿐이라 머지 승인을 기다리던 주문은 이미 머지된 PR을 두고 `waiting-gate`로 남았고 워커도 슬롯을 계속 잡았어요.
  - tick이 PR 있는 `running`, `waiting-gate`, `escalated` 주문도 `human-owned`와 같은 간격(`humanOwnedPollSec`)으로 봐요. MERGED면 열린 게이트를 종료하고 워커에 종료를 전한 뒤 `merged`로 넘기고 지라 전환과 배포 확인을 이어 가요. 머지 없이 CLOSED면 워커를 바로 거두고 `cancelled`로 넘겨요.
  - 머지된 주문의 워커는 같은 tick의 워커 정리가 거둬요. 감지한 자리에서 바로 거두면 `removeMergedOrcaWorktrees`가 안 걸려 워크트리가 남아서예요.
  - 배포 실패로 올라온 `escalated` 주문은 이미 `mergedAt`이 있어 빼요. 다시 `merged`로 넘기면 정산이 같은 실패를 되풀이해요.
  - 컨덕터가 쥔 주문은 하루가 지나도 `parked`로 내리지 않아요. 워커나 게이트가 아직 움직이고 있어서예요.
  - `order mark-merged`도 세 상태를 받고 같은 정리를 해요. JSON 출력이 `{ order, closedGates, hostActions, jira, errors }`로 바뀌었어요.

### Fixed

- **`merged`나 `done` 주문에 늦게 도착한 워커 보고를 무시해요(#137).** 거둔 워커가 뒤늦게 `done --merged`를 보내면 `mergedAt`이 덮이고 지라가 두 번 옮겨졌어요.
- **컨덕터 테스트가 실제 `gh`를 부르지 않아요(#137).** 테스트 헬퍼에 OPEN을 돌려주는 가짜 PR 상태를 기본으로 넣었어요. 조회 대상이 넓어지자 시나리오 테스트가 실제 GitHub의 `acme/billing#7`을 조회해 깨졌어요.

### 남긴 것

- 워커가 기존 PR을 close하고 새 PR을 여는 사이에 조회가 걸리면 주문이 `cancelled`로 잘못 넘어갈 수 있어요. 드문 경우라 일단 두었어요.

## [0.138.0] - 2026-11-14

### Added

- **`pr` 스킬이 화면이 바뀌는 PR에 수정 전/후 스크린샷을 붙여요(#136).** 리뷰어가 전/후 화면을 보려면 사람이 PR을 연 뒤 이미지를 직접 끌어다 놓아야 했어요.
  - 화면 파일(tsx, vue, css 같은 확장자나 `components/`, `pages/` 같은 경로)이 바뀌면 인터뷰에서 이미지 파일 경로나 캡처할 주소를 받아요.
  - 이미지 주소는 PR을 만든 뒤에야 생겨서 본문에는 `<!-- gestalt:screenshots -->` 표식만 먼저 두고 PR을 만든 직후 그 자리를 전/후 표로 채워요.
  - GitHub에 첨부 업로드용 공개 API가 없어서 로그인된 브라우저(aside, 없으면 chrome-devtools)로 PR 코멘트 입력칸에 파일을 넣고 `user-attachments/assets/` 주소만 받아 와요. 코멘트는 제출하지 않아요.
  - 이미지는 레포에 커밋하지 않아요. 업로드가 안 되면 이미지 커밋이나 gist로 대신하지 않고 파일 경로만 알려요.
  - 본문은 `gh pr edit` 대신 REST PATCH로 고쳐요. `gh pr edit`은 classic Projects 카드를 읽다가 막히는 레포가 있어요.
  - `ship`도 draft PR을 만든 직후 같은 단계를 타요.
- **`execute`가 코드를 고치기 직전에 수정 전 화면을 찍어 둬요(#136).** PR을 올릴 즈음엔 코드가 이미 바뀌어 있어서 수정 전 화면을 다시 띄우려면 base를 체크아웃해 서버를 따로 띄워야 했어요.
  - 절차는 `plugin/skills/_shared/before-screenshot.md` 문서로 따로 뺐어요. 이미 찍은 기록이 있거나 화면 파일이 벌써 바뀌어 있으면 찍지 않아요.
  - 찍은 주소와 뷰포트를 `manifest.json`에 남기고 `pr` 스킬은 그 기록을 읽어 같은 주소와 크기로 수정 후만 찍어요.
  - 컨덕터 워커는 사람에게 묻지 않고 못 찍은 이유만 남겨요. `handoff` 지시서에도 수정 전 캡처 줄을 넣게 했어요.

### 남긴 것

- 실제 PR에서 업로드는 아직 안 돌려 봤어요. GitHub 코멘트 입력칸 구조가 바뀌면 업로드 단계가 깨질 수 있어요.
- 로컬 서버는 대신 띄우지 않아요. 워크트리 여럿이 같은 포트를 쓰면 다른 화면이 찍힐 수 있어서예요. 사람 없이 도는 워커는 서버가 없으면 수정 후 화면을 못 찍어요.

## [0.137.0] - 2026-11-14

### Added

- **지라 주문 워커의 브랜치 이름을 티켓 키로 지어요(#135).** 지라 티켓으로 들어온 주문도 워커 브랜치가 `ord-xxxx-1` 같은 주문 id로 만들어져서 브랜치만 보고는 어느 티켓 작업인지 알 수 없었어요.
  - issueKey가 있는 주문이 새 브랜치를 만들 때 bug와 sub-bug는 `fix/{KEY}`, 그 밖의 타입은 `feat/{KEY}`로 지어요. issueKey가 없거나 PR 브랜치에서 일하는 주문은 그대로예요.
  - 같은 이름이 로컬이나 origin에 있으면 `-2`부터 `-20`까지 붙여 보고 다 차 있으면 멈춰요. origin을 못 읽으면 로컬만 보고 고른 뒤 경고 한 줄을 남겨요.
  - 오르카 워크트리에 지라 키를 참조로 붙이고 prRef가 있으면 PR 주소도 붙여요. 붙이기가 실패해도 워커는 띄워요.
- **컨덕터 주문 보드 오르카 플러그인을 새로 만들었어요(#129).** 무엇이 돌고 어디서 사람 확인을 기다리는지 보려면 컨덕터 세션에서 `gestalt conductor status`를 직접 불러야 했고 게이트가 열려도 알림이 없었어요.
  - `orca-plugin/`에 사이드바 패널과 상태 표시줄, 에디터 탭 보드를 두었어요. 레포별 타일 지도와 주문 위계 트리를 보여 주고 게이트 승인과 거절, 끝난 주문 지우기를 거기서 해요. 승인과 거절, 지우기는 두 번 눌러야 확정돼요.
  - 게이트가 열리면 데스크톱 알림을 게이트당 한 번 띄워요. 주문을 누르면 그 주문을 맡은 오르카 워크트리로 옮겨 가요.
  - `mobilePort`를 정하면 `127.0.0.1`에 보기 전용 페이지를 띄워요. `tailscale serve`로 이어 폰에서 열어요. 인증이 없는 페이지라 Host 헤더가 루프백이나 `*.ts.net`이 아니면 막고 CLI 오류 원문은 안 실어요.
  - 플러그인은 npm 패키지에 안 들어가요. 설치 방법은 `orca-plugin/README.md`와 `docs/conductor.md`를 보면 돼요.
- **`order remove`로 끝난 주문을 지워요(#129).** 끝난 주문이 `status --all`에 계속 쌓였어요.
  - done, failed, cancelled 주문만 지워요. 열린 게이트나 돌고 있는 워커, 멈춘 워커가 남아 있으면 거절해요. 워크트리와 브랜치는 그대로 둬요.
  - 이벤트 로그 줄은 지우지 않고 `order-removed` 이벤트만 덧붙여요. 지운 출처는 `removedOrders`에 남아서 지라나 PR 감시, 큐가 같은 주문을 다시 만들지 않아요.
  - 지운 하위 주문도 하위 주문 상한에 세요. 끝난 하위 주문을 지워 상한을 다시 여는 길을 막으려는 거예요.
- **status JSON에 플러그인이 읽을 필드를 더했어요(#129).** `stateDir`, `updatedAt`, `workerKind`, `workerStatus`, `workerHandle`, `worktreeName`, `parentOrderId`, `parentWorktree`, `baseBranch`와 게이트의 `openedAt`이에요.
- **`gate resolve --defer-delivery`로 결정 전달을 다음 tick에 넘겨요(#129).** git 워크트리와 서브에이전트 워커는 컨덕터 세션만 말을 걸 수 있어서 플러그인이 닫은 게이트의 결정이 기록만 되고 워커에 안 닿았어요.
  - 런처가 결정을 직접 못 전하면 게이트에 전달 대기를 남기고 tick이 워커를 띄우기 전에 `send`로 내보내요. 그사이 워커가 끝났으면 결정은 버리고 대기만 걷어요.
  - send가 세 번 실패하면 그만두고 직접 전해 달라는 오류를 남겨요. 시간 초과로 실패했는데 실제로는 닿은 경우 같은 결정이 여러 번 갈 수 있어서 횟수를 막았어요.

### Fixed

- **컨덕터가 워커를 재개할 때 앞 워커가 쓰던 브랜치를 이어받아요(#135).** 재개 워커가 새 브랜치에서 시작해서 앞 워커가 커밋한 작업을 못 이어 갔어요.
  - 고른 브랜치를 `worker-started` 이벤트에 `branch`로 남겨서 재개할 때 그대로 넘겨요. 브랜치 기록이 없는 예전 워커는 앞 워크트리가 쓰던 브랜치, `conductor/<id>`, 기본 이름 순서로 찾아요. 이 주문 몫인 이름만 이어받고 기준 브랜치나 레포 기본 브랜치면 멈춰요.
  - 오르카는 있는 브랜치 이름을 받으면 숫자를 붙여 새로 만들어요. 그래서 임시 브랜치로 워크트리를 만든 뒤 앞 워크트리를 detach하고 새 워크트리에서 앞 브랜치로 switch해요. 브랜치를 체크아웃한 곳이 앞 워커 워크트리가 아니면 사람이 쓰는 체크아웃일 수 있어서 멈춰요.
  - 띄우기나 switch가 실패하면 앞 워크트리를 원래 브랜치로 되돌리고 새 워크트리는 브랜치를 안 지운 채 치워요. 앞 커밋이 지워지는 길을 막으려는 거예요.
  - 재개는 앞 워커가 커밋한 브랜치에서 만들어서 셋업을 건너뛰어요.

### 검증 범위

- #135는 `tests/unit/conductor/launcher-branch.test.ts` 63개가 타입별 이름 규칙과 충돌 접미사, 경로별 오르카 인자, 재개 git 명령 순서, 실패 뒤 되돌리기를 확인해요. 오르카 CLI는 목으로 테스트했고 있는 브랜치 이름에 숫자를 붙이는 동작은 실제 오르카 번들에서 확인했어요.

## [0.136.1] - 2026-11-14

### Fixed

- **컨덕터 반복 tick이 스킬 본문을 매번 다시 싣지 않아요(#134).** 반복 프롬프트가 `/gestalt:conductor` 슬래시 명령이라 깨어날 때마다 SKILL.md 본문(약 12k자)이 대화에 한 벌씩 더 쌓였어요. 할 일이 없는 tick에도 컨텍스트가 10.7k씩 늘어서 컨덕터 세션이 한 시간마다 새 세션으로 인계됐어요.
  - loop에 슬래시 명령 대신 `컨덕터 tick: `으로 여는 일반 문장을 넘겨요. 인계 검증은 새 문장을 받고 이미 떠 있는 세션을 위해 옛 꼴도 계속 받아요. 인계 파일에는 간격 접두만 남기고 본문은 늘 지금 문장으로 바꿔 실어서 옛 꼴로 걸린 세션도 인계 뒤에는 새 문장으로 돌아요.
  - SKILL.md 앞쪽에 깨어난 tick이 따를 규칙만 모은 `### 깨어날 때마다` 블록을 두고 반복 문장이 이 블록을 가리켜요. 컴팩트 뒤 재첨부가 스킬마다 앞 5,000토큰만 남겨도 이 규칙은 남아요.
- **상태가 안 바뀐 tick이 이어지면 반복 간격을 늘려요(#134).** tick 출력에 `idleTicks`를 더했어요. 새 주문과 띄운 워커, 올린 확인 자리, hostActions, 오류가 없고 앞 tick 뒤로 저장소에 다른 이벤트가 안 쌓였으면 하나씩 올라가요. 2 이상이면 다음 깨우기를 20~30분 뒤로 잡고 보고를 한 줄로 줄여요.
  - 워커 보고나 체크포인트, 확인 자리 결정이 들어오면 0으로 돌아가요. 오류가 난 tick은 세지 않아서 장애가 간격 늘리기에 묻히지 않아요.
  - 사람이 넘겨받은 주문의 PR을 확인만 하고 상태가 그대로인 tick은 그 확인 기록을 빼고 세요. 안 빼면 넘겨받은 주문이 있는 동안 `idleTicks`가 계속 0이었어요.
  - 간격 하한이나 잠금에 막혀 건너뛴 tick도 저장소의 마지막 값을 실어요.
  - SKILL.md 두 자리와 `docs/conductor.md`의 반복 문장과 간격 규칙이 코드 상수와 같은지 테스트로 확인해요.

### 남긴 것

- 지금 SKILL.md는 13,801자라 컴팩트 뒤 재첨부에서 뒤쪽 7절이 잘릴 수 있어요. 깨어난 tick에 필요한 규칙은 앞쪽 블록에 모아 뒀고 실제로 어디서 끊기는지는 컴팩트를 겪은 컨덕터 세션에서 확인할 일로 남겼어요.

## [0.136.0] - 2026-11-14

### Added

- **사람이 넘겨받은 주문을 컨덕터가 따라가요.** 머지 확인 자리에 "머지는 내가 할게"라고 답해도 승인과 거절밖에 없어서 주문이 끊긴 워커처럼 보였고 새 워커가 같은 승인을 다시 물었어요.
  - `gate resolve --take-over`와 `order take-over`로 주문을 `human-owned`로 넘겨요. 워커에 종료를 전하고 거두지만 워크트리와 브랜치는 남겨요. 열린 확인 자리도 같이 닫아요.
  - tick이 `human-owned` 주문의 PR을 주문마다 `humanOwnedPollSec`(기본 15분) 간격으로 gh로 봐요. 머지됐으면 `merged`로 넘겨 지라 전환과 배포 처리를 잇고 머지 없이 닫혔으면 `cancelled`로 바꿔요.
  - `humanOwnedParkAfterSec`(기본 하루)가 지나도 그대로면 `parked`로 내리고 더 안 봐요. 나중에 머지했으면 `order mark-merged`로 알려요. gh로 MERGED를 확인해야 받아요.
  - PR 감시는 `human-owned`와 `parked` 주문의 PR로 주문을 새로 만들지 않아요.
- **tick 사이 공백이 길면 경고해요(#132).** 반복은 세션 안의 크론이라 탭이 닫히면 같이 사라지는데 아무도 알리지 않았어요.
  - 앞 tick과 이번 tick 사이가 `staleAfterSec`보다 길면 tick 경고에 공백 길이를 남겨요. `conductor status`는 마지막 tick 뒤로 지난 시간을 따로 보여 줘요.
  - 경고는 반복이 끊겼을 수 있다는 신호로만 다뤄요. 다시 걸지는 대화 기억 말고 반복 표식과 CronList로 정하고 공백 경고가 붙어도 반복은 한 번만 걸어요.
- **`order cancel`로 주문을 취소해요.** 살아 있는 워커에 멈추라고 전하고 거둔 뒤 열린 확인 자리도 닫아요.

### Fixed

- **확인 자리 답이 승인에도 실려요.** 승인할 때 붙인 답이 워커에 안 갔어요. 이제 답을 고정 문구보다 먼저 따르라고 함께 전해요. 거절은 기다리지 말고 `--status done`으로 끝내라고 안내해서 거절된 워커가 멈춘 채 재개되지 않아요.
- **인계 기록을 지우기 전에 사람 확인을 받아요(#132).** `handoff.json`을 지우는 조건이 택일이라 새 세션이 살아 있는데도 지워질 수 있었어요. 새 세션이 닫혔는지 사람이 확인해야 지우고 CLI 거절 문장과 스킬, 문서가 같은 조건을 말해요. 인계받은 세션에는 첫 보고에서 탭을 닫지 말라고 알리는 할 일을 더했어요.

## [0.135.1] - 2026-11-13

### Fixed

- **세션 한도에 걸린 오르카 워커를 컨덕터가 다시 띄우지 않아요(#130).** 한도에 걸린 워커는 보고 없이 멈추는데 컨덕터가 `staleAfterSec`이 지나면 끊김으로 보고 새 워커를 띄웠어요. 한도가 풀리면 앞 워커가 다시 움직여서 한 주문을 워커 둘이 진행했어요.
  - 끊김으로 바꾸기 전에 `worker-show`와 `worker-read`로 터미널을 먼저 봐요. 출력 중이면 그대로 두고 한도 표시가 보이면 `stopReason: rate-limit`으로 멈춤만 남겨요. 터미널이 없거나 프로세스가 끝났으면 지금처럼 재개하고 확인이 실패하면 재개하면서 tick 경고를 남겨요.
  - 한도 판별은 `src/conductor/usage-limit.ts` 한 곳에 모았어요. 오르카가 남기는 `failure.kind: "usageLimitReached"` 표식을 먼저 보고 표식이 없으면 문구로 가려요. 무엇으로 알았는지는 `conductor status`에 보여요.
  - 한도로 멈춘 워커는 tick마다 `worker-show`로 다시 봐요. 다시 출력하거나 보고나 체크포인트를 남기면 `running`으로 돌아와요.
  - 새 설정 `rateLimitEscalateAfterSec`(기본 6시간)을 넘기면 게이트로 사람에게 올려요. 게이트 사유에 승인 전에 `worker-stop`으로 앞 워커를 멈추라고 적어요. 거절해서 취소된 주문에 앞 워커가 나중에 보고해도 무시해요.
  - 오르카 워커를 재개할 때는 새 워커를 띄우기 전에 앞 터미널을 `worker-release`로 거둬요. 못 거두면 새로 안 띄우고 재개 게이트로 올려요.
- **컨덕터 저장소를 다시 열면 지운 워커 칸이 되살아나던 문제를 고쳤어요(#130).** JSON 줄로 쌓을 때 `undefined` 칸이 빠져서 앞 값이 돌아왔어요. 지운 칸은 이벤트의 `unset` 목록에 따로 적고 재생할 때 지워요.

### 남긴 것

- `worker-read`는 처음부터 앞으로만 읽어서 긴 세션은 tick마다 처음부터 넘겨요. 커서를 저장해 이어 읽으려면 오르카가 출처를 바꿀 때 커서가 깨지는 경우까지 다뤄야 해서 이번에는 3분 상한만 걸었어요.

## [0.135.0] - 2026-11-13

> **탭 이름은 새로 띄운 컨덕터 세션부터 바뀌어요.** 플러그인을 업데이트한 뒤 돌고 있던 컨덕터 세션은 이미 첫 tick을 지나서 탭 이름이 안 바뀌어요. 세션을 닫고 새로 띄우면 첫 tick에서 이름이 붙어요.

### Added

- **컨덕터 세션의 오르카 탭 이름을 첫 tick에서 바꿔요(#128).** 컨덕터 세션과 워커 탭이 오르카에서 비슷하게 보여서 어느 탭이 지휘하는 세션인지 찾기 어려웠어요.
  - tick이 세션을 처음 등록할 때 탭 이름을 「🤴 지휘자 세션 🤴」로 바꿔요. 터미널 탭은 `orca terminal rename`, 채팅 탭은 `orca chat rename`을 쓰고 오르카 밖에서는 건너뛰어요.
  - 이름 바꾸기가 실패해도 stderr에 한 줄만 남기고 tick은 그대로 돌아요.
  - 처음 등록인지는 세션 파일을 `wx` 플래그로 만들어서 판정해요. 같은 세션의 tick 둘이 동시에 돌아도 한쪽만 처음 등록으로 봐요.
  - 터미널 핸들은 `--terminal=값` 한 인자로 넘겨요. 핸들이 `--`로 시작해도 플래그로 읽히지 않아요.
- **컨덕터 인계 때 넘긴 탭과 새 탭의 이름을 바꿔요(#131).** 인계하고 나면 옛 세션 탭과 새 세션 탭이 구별되지 않았어요.
  - `handoff`가 오르카로 새 세션을 띄우면 넘긴 탭은 「지휘자 세션 (인계 완료, MM/DD)」로, 새 탭은 컨덕터 탭 이름으로 바꿔요. 새 탭은 `agent launch` 응답의 채팅 세션 id나 터미널 핸들로 찾아요.
  - 두 탭의 이름은 함께 바꿔요. 실패해도 인계는 성공으로 두고 결과의 `renameErrors`와 stderr로만 알려요. `--json`이어도 stderr에 남겨요.
  - launch 응답에서 새 탭을 못 찾으면 첫 tick에서 이름이 붙는다는 안내를 남겨요. 이 안내는 실패가 아니라서 접두어를 「탭 이름 바꾸기:」로 달았어요.
  - 주입한 러너가 동기로 예외를 던지면 이미 성공한 인계가 실패로 보이던 문제를 고쳤어요. 동기 예외도 실패 메시지로 바꿔요.

### 남긴 것

- 워커 탭을 빼는 판단은 `assertConductorSession`에 맡겨요. 오르카 워커는 작업 디렉토리로만 구별돼서 `GESTALT_CONDUCTOR_WORKER_ID`가 있는 세션의 tick이 거절되는 경우만 테스트로 확인했어요.

## [0.134.0] - 2026-11-13

> **기본은 꺼져 있어요.** 머지된 주문의 오르카 워크트리까지 지우려면 `~/.gestalt/conductor.json`에 아래처럼 켜 주세요. 레포 `gestalt.json`에 적은 값은 버려요.
>
> ```json
> { "removeMergedOrcaWorktrees": true }
> ```

### Added

- **컨덕터가 머지된 주문의 오르카 워커 워크트리를 지울 수 있어요(#127).** 지금까지 정리 단계는 `orca orchestration worker-release`로 워커 터미널만 닫고 워크트리는 남겨서 끝난 주문의 워크트리가 계속 쌓였어요. 사람이 `orca worktree rm`으로 하나씩 지워야 했고요.
  - `removeMergedOrcaWorktrees`(기본 `false`)를 켜면 `mergedAt`이 있는 주문의 오르카 워커는 터미널을 거둔 뒤 워크트리까지 지워요. 끄면 지금 동작 그대로예요.
  - 레포 `gestalt.json`은 이 값을 못 켜요. 남의 레포가 내 워크트리를 지우게 만들면 안 되니까요.
  - 재개로 갈려 `stopped`로 남은 앞 회차 워커도 주문이 머지되면 같이 거둬요. 그래서 `<주문 id>-<회차>` 워크트리가 빠짐없이 지워져요.
  - 머지 안 된 주문(실패, 취소)의 워크트리는 켜도 남겨요.
  - `worker-show`로 워크스페이스를 읽고 `orca worktree show`로 한 번 더 확인한 뒤 `orca worktree rm --delete-branch`를 불러요. `--force`는 안 붙여서 커밋 안 한 변경이 있으면 오르카가 거절해요.
  - 경로 마지막 조각이 `<주문 id>-<회차>`가 아니거나 부모 워크트리(또는 그 위)이거나 메인 워크트리면 지우지 않고 에러를 던져요. `repoId`나 `parentWorktreeId`가 안 맞을 때도 마찬가지예요. dispatch id가 없어 워크트리를 못 찾을 때도 조용히 넘기지 않아요.
  - 같은 레포의 워크트리 삭제는 git 잠금이 겹치지 않게 차례로 돌려요. 다른 레포끼리와 터미널만 거두는 정리는 그대로 함께 돌아요.
  - 실패하면 기존 `cleanup-failed` 게이트를 그대로 타요. 이미 없는 워크트리는 지운 것으로 봐요.

### 남긴 것

- `git-worktree` 워커의 브랜치 삭제는 이번 범위에 안 넣었어요.
- 이미 쌓여 있는 옛 워크트리를 한꺼번에 지우는 기능은 없어요.
- `--delete-branch`는 오르카가 머지됐다고 확인한 브랜치만 지워요. 스쿼시 머지처럼 확인 못 하는 브랜치는 남아요.

## [0.133.0] - 2026-11-13

> **인계 훅은 플러그인 훅이에요.** 플러그인을 업데이트한 뒤에는 돌고 있던 컨덕터 세션을 닫고 새로 띄워야 컴팩트 횟수를 세기 시작해요. 이미 떠 있던 세션에는 새 훅이 안 걸려요.

### Added

- **컨덕터 세션이 컨텍스트를 거의 다 쓰면 새 세션에 일을 넘겨요(#126).** 컨덕터는 대화 하나로 오래 돌아서 컴팩트를 몇 번 거치면 대화에만 있던 값(기다리던 질문, 사람이 정해 준 규칙)이 흐려졌어요.
  - `SessionStart(compact)`에 걸리는 bash 훅을 더했어요. tick이 등록한 컨덕터 세션만 상태 저장소의 `sessions/<세션 id>/compactions`에 횟수와 트랜스크립트 경로를 적고 나머지 세션은 Node를 띄우지 않고 바로 끝나요.
  - tick이 `CLAUDE_CODE_SESSION_ID`로 세션을 등록하고 출력에 `handoff`를 실어요. 한 번 컴팩트한 뒤 트랜스크립트의 컨텍스트 사용량이 `handoffContextPercent`(기본 70%) 이상이거나 두 번째 컴팩트가 오면 `due: true`가 돼요.
  - `due`를 본 세션은 그 tick의 hostActions와 확인 자리 점검까지 마친 다음 `gestalt conductor handoff`로 넘겨요. 명령은 `handoffs/`에 인계 파일을 쓰고 오르카가 있으면 `agent launch`로 같은 워크스페이스에 새 세션을 띄워요. 오르카가 없거나 띄우기가 실패하면 파일만 남기고 사람에게 전할 문장을 돌려줘요.
  - 띄우기 전에 `handoff.json`을 먼저 남겨서 넘긴 세션의 tick은 거절돼요. 띄운 뒤 기록을 못 덮어쓰면 stderr에 한 줄을 내고 결과에 `recordError`를 실어요.
  - `--loop-prompt`는 `/gestalt:conductor`로 시작하는 한 줄(앞에 간격 하나는 붙어도 되고 500자 이하)만 받아요. 새 세션이 그 원문 그대로 반복을 걸어서요. 인계 파일의 메모는 펜스로 감싸 앞의 고정 절과 안 섞이게 했어요.
  - 사용량을 못 읽으면 `due: false`와 이유를 싣고 텍스트 출력에 `인계 판정 못 함: <이유>` 줄을 찍어요.

### 남긴 것

- 이 흐름은 Claude Code 전용이에요. 세션 id와 컴팩트 훅이 없는 호스트에서는 `handoff`가 출력에 안 실려요.
- `--state-dir`로 다른 저장소를 쓰면 훅이 그 자리를 몰라 횟수를 못 세요. 훅은 `GESTALT_CONDUCTOR_STATE_DIR`와 `~/.gestalt/conductor.json`의 `stateDir`(절대 경로만), 기본값 순서로 저장소를 찾아요.

## [0.132.0] - 2026-11-13

> **업데이트하면 컨덕터 PR 감시가 꺼져요.** 감시를 다시 켜려면 `~/.gestalt/conductor.json`의 `prWatchRepos`에 레포를 적어 주세요.
>
> ```json
> { "prWatchRepos": ["owner/name"] }
> ```
>
> 적은 레포는 `repoPaths`에도 같은 철자의 키로 경로가 있어야 감시돼요.

### Changed

- **컨덕터 PR 감시를 레포마다 켜는 방식으로 바꿨어요(#125).** 지금까지는 `repoPaths`에 레포가 하나라도 있으면 tick이 PR 감시를 켜서 레포를 추가하자마자 열린 PR 전부(오래된 draft 포함)에 `리뷰 답글:` 주문이 생겼어요. 사람이 다른 세션에서 직접 맡은 PR까지 주문으로 잡혔고요.
  - `~/.gestalt/conductor.json`에 `prWatchRepos`(`owner/name` 배열, 기본 빈 배열)를 두고 거기 적은 레포만 감시해요. `repoPaths`는 경로를 알려 주는 용도로만 남겨요.
  - `prWatchRepos`에 있는데 `repoPaths`에 경로가 없으면 그 레포만 빼고 tick 보고의 `errors`에 이유를 남겨요. 감시 간격 안이라 건너뛴 tick에는 이 오류를 안 붙여요.
  - `owner/name` 꼴이 아닌 항목은 감시에서 빼고 값을 따옴표로 감싸 `errors`에 남겨요. `repoPaths`는 자기 키만 읽어서 프로토타입에 있는 값이 경로로 잡히지 않아요.
  - 레포 `gestalt.json`의 `conductor.prWatchRepos`는 받지 않아요. 남의 레포 안에서 세션을 열었다고 감시 대상이 바뀌면 안 돼서요.
  - `--no-pr-watch` 플래그는 그대로예요.

## [0.131.0] - 2026-11-12

### Added

- **컨덕터 워커를 claude 말고 다른 에이전트로 띄울 수 있어요(#122).** 런처가 오르카에 늘 `--agent claude`를 넘겨서 "codex로 넘겨줘"라고 해도 컨덕터를 거치면 claude 워커가 떴어요.
  - `~/.gestalt/conductor.json`에 `defaultAgent`와 레포별 `repoAgents`를 두고 `order add --agent <id>`로 주문 하나만 바꿔요. 우선순위는 주문, 레포별 설정, 기본 설정, `claude` 순이에요.
  - 고른 에이전트를 워커 이벤트에 남겨서 재개할 때 마지막 오르카 워커의 에이전트로 다시 떠요. 설정을 바꿔도 실행 도중 에이전트가 안 바뀌고 기록이 없는 옛 오르카 워커는 `claude`로 재개해요.
  - id는 영문자나 숫자로 시작하는 64자 이하 꼴만 받아요. `--keep-open` 같은 값이 오르카 CLI 옵션으로 읽히지 않게 하려고요. 설정과 주문 접수, JSON 스키마가 같은 정규식을 써요.
  - 이 선택은 오르카 워크트리 워커에만 걸려요. 부모 워크트리 아래 하위로 띄울 때도 같아요. `subagent`와 `git-worktree`는 호스트 방식을 따라요.
- **끝난 주문의 결과를 다시 볼 수 있어요(#122).** 예전에는 tick이 워커 보고를 반영하고 파일을 지워서 요약과 refs, PR이 그 tick을 돌린 대화에만 남았어요.
  - `report-applied` 이벤트에 검증된 보고 본문을 함께 저장해요. 진행 보고까지 남고 `spawnRequest`는 빼요.
  - `gestalt conductor order show <id>`로 주문 설명과 워커, 보고 이력, refs, PR, gate, bypass를 한 번에 봐요. 텍스트 출력은 워커가 보낸 값의 제어 문자를 공백으로 바꿔요.
  - `status --all`의 끝난 주문 줄에 마지막 요약을 100자까지 붙여요. `--json`의 `lastSummary`는 전문이에요.
  - 보고는 반영됐는데 이력 기록만 실패하면 `inbox/unrecorded/`로 옮겨 두고 다음 tick에 기록만 다시 해요. 반영을 다시 돌리면 bypass와 하위 주문이 두 번 생겨서 나눴어요.
  - 옛 로그에는 보고 본문이 없어서 빈 이력으로 보여요.

### 검증 범위

- 로컬 리뷰를 두 라운드 돌렸어요. 1라운드에 high 2건과 warning 9건이 나왔고 2라운드에는 warning 1건(제어 문자 판정식 중복)만 남아 고쳤어요.

### 남긴 것

- 주문별 보고 이력에 상한이 없어요. 지금은 주문당 보고가 몇 개 안 돼서 후속으로 미뤘어요.

## [0.130.0] - 2026-11-12

### Added

- **아키텍처 지도에 인프라를 벤더 테두리와 공식 아이콘으로 그리는 `infra` 레벨을 붙였어요(#123).** 지금까지 인프라는 tree 레벨의 박스 몇 개로만 보여서 어느 클라우드의 어느 리전, 어느 VPC나 서브넷에 무엇이 서 있는지 안 드러났어요. stack-diagram처럼 벤더 박스 안에 아이콘을 넣고 선을 직각으로 꺾어 그려요.
  - 인프라 노드에 `provider`와 `region`, `exposure`, `placedIn` 필드를 더했어요. 전부 optional이고 provider와 region은 `placedIn`에서 `parent`를 거쳐 account까지 올라가며 물려받아요.
  - 검증기는 `placedIn`이 없는 id를 가리키면 `PLACED_IN_NOT_FOUND`로, 들어갈 수 없는 kind를 가리키면 `INVALID_PLACED_IN_KIND`로 막아요. 물려받은 값과 직접 적은 값이 다르면 `INFRA_PLACEMENT_CONFLICT` 경고를 내요.
  - 레벨은 그려질 노드가 새 필드를 하나라도 적었을 때만 생겨요. 이 필드를 안 쓰는 옛 IR은 HTML이 바이트까지 예전과 같아요. prod와 환경 없는 노드만 그리고 조상 중 하나라도 prod 말고 다른 환경을 적었으면 그 노드는 빠져요.
  - AWS, GCP, Azure 공식 아이콘은 render 때 받아 필요한 SVG만 `~/.gestalt/architecture-icons/`에 풀어 둬요. 레포에는 아이콘을 안 넣었어요. 받기가 실패하면 그 아이콘만 내장 선 아이콘으로 그리고 render는 계속해요. `GESTALT_ARCH_ICONS`로 `auto`, `offline`, `off`를 골라요.
  - 내려받기는 허용 호스트의 https 리다이렉트만 따라가고 300MB에서 끊어요. SVG에 `<script>`나 이벤트 핸들러가 있으면 버려요.
- **컨덕터 주문에 부모 워크트리와 기준 브랜치를 지정할 수 있어요(#121).** `conductor order add`에 `--parent-worktree`와 `--base-branch`를 더했어요. 오르카 워커는 늘 레포 최상위에 새 워크트리를 만들어서 작업 중인 워크트리 아래 붙이거나 특정 브랜치에서 갈라 시작할 방법이 없었어요.
  - 부모 워크트리는 접수할 때 그 레포의 워크트리가 맞는지 확인하고 아니면 주문을 안 받아요. 기준 브랜치는 ref 이름 꼴만 받아서 `-`로 시작하는 값은 거절해요.
  - 말로 받지 않은 주문에 기준 브랜치가 있으면 셋업 스크립트를 안 돌려요. 큐 발신자가 고른 브랜치의 스크립트가 호스트에서 돌지 않게 하려고요. 외부 큐는 `baseBranch`만 받아요.
- **컨덕터 주문 설명을 파일로 넘기고 레포 공통 맥락 파일을 둘 수 있어요(#120).** 주문이 늘수록 컨덕터 대화에 맥락이 쌓여서 둘 다 대화 밖으로 뺐어요.
  - `order add --description-file <path>`(`-`면 stdin)로 긴 설명을 셸 인용 없이 넘겨요. 재개 지시서가 설명을 빼고 있던 것도 고쳐서 이제 재개 때도 실려요.
  - 상태 저장소 아래 `context/<owner>/<name>.md`에 레포 공통 사실을 적으면 tick이 워커 지시서에 그 경로를 실어요. 워커는 배경 사실로만 읽고 주문 설명과 어긋나면 주문 설명이 먼저예요. 경로는 `gestalt conductor context path --repo owner/name`이 알려 줘요.

### Changed

- **컨덕터를 처음 부르면 반복 감시까지 자동으로 걸려요(#124).** 예전에는 처음 보고할 때 `/loop` 명령을 알려 주기만 해서 사람이 한 번 더 쳐야 감시가 시작됐어요.
  - "한 번만"이나 `--once`처럼 이번 실행만 원하면 안 걸고 반복 명령만 알려 줘요.
  - 이미 반복 안에서 돌고 있거나 컨덕터 tick 크론이 있으면 다시 안 걸어요. 그래도 두 겹으로 걸리면 tick만 늘어나고 잠금과 간격 하한에 막혀 상태는 안 깨져요.
  - loop 스킬이 없는 호스트는 예전처럼 안내만 해요.

### 검증 범위

- #123은 로컬 리뷰를 8라운드 돌렸고 8라운드에서 이슈 0개로 승인됐어요. 뒤쪽 라운드는 주로 prod가 아닌 자리를 빼는 조건을 스킬과 문서 표에 같은 문장으로 맞추는 데 걸렸어요.
- 네 PR 모두 macOS와 Ubuntu, Node 22와 24 CI를 통과했어요.

### 남긴 것

- #124의 반복 자동 걸기는 문서 변경이라 동작 테스트가 없어요. 다음 컨덕터 세션에서 반복이 한 번만 걸리는지 확인해야 해요.

## [0.129.0] - 2026-11-12

### Added

- **컨덕터 세션 하나가 여러 레포의 주문을 받아 워커에 나눠 주고 머지까지 끌고 가요(#119).** 사람이 워커를 하나씩 띄우고 리뷰와 CI, 승인 대기를 지켜보던 일을 `/gestalt:conductor` 스킬과 `gestalt conductor` 명령 묶음이 맡아요. 사용법은 `docs/conductor.md`의 시작하기 절을 보면 돼요.
  - 주문은 말이나 지라 티켓, 외부 큐, PR 감시로 받아요. 말로 받은 요청은 세션이 `conductor order add`를 대신 부르고 `repoPaths`에 적은 레포는 tick마다 열린 PR을 보고 `review-reply`나 `review-loop` 주문을 만들어요.
  - 외부 큐는 상태 저장소의 `queue/` 디렉토리를 파일 큐로 써요. 다른 시스템이 JSON 파일을 두거나 `conductor queue add`로 넣으면 다음 tick이 주문으로 받아요. 못 읽는 파일은 `queue/failed/`로 옮기고 tick 보고의 `errors`에 남겨요.
  - 주문마다 범위가 있어요. `merge-through`는 머지까지 승인 없이 가고 기본인 `approval`은 머지 전에 묻고 `interview-first`는 인터뷰 답까지 사람에게 물어요. 지라와 외부 큐에서 온 주문은 설정의 `defaultScope`보다 넓힐 수 없어요.
  - 사람에게는 머지 승인과 슬랙 게시, 인터뷰 답, 리뷰 수동 전환만 물어요. 단순 승인이나 수동 검증, 정리는 bypass로 기록하고 `conductor status`에서 주문별로 보여 줘요.
  - 상태는 `~/.gestalt/conductor/events.jsonl`에 이벤트로 쌓고 다시 읽어서 만들어요. 그래서 컨덕터 세션이 압축되거나 새로 떠도 같은 자리에서 이어 가요. 소식이 끊긴 워커는 마지막 체크포인트부터 다시 띄우고 `maxResumeAttempts`(기본 3)를 넘기면 사람에게 올려요.
  - tick은 상태 계산만 하고 지라 전환과 슬랙 게시는 `hostActions`로 돌려줘요. 호스트 세션이 사람 계정의 MCP로 실행해요.
  - 동시 워커는 `maxConcurrentWorkers`(기본 10)까지 띄우고 넘치는 주문은 줄을 세워요. 오르카 안이면 오르카 워크트리로 띄우고 밖이면 git 워크트리로 띄워요. 읽기만 하는 주문은 서브에이전트로 돌려요.
  - 워커는 하위 워커를 직접 못 띄워요. 보고의 `spawnRequest`로 올리면 컨덕터가 주문당 세 개까지 받아요. 워커 세션에서 부른 `tick`이나 `order add`, `queue add`, `gate resolve`, `deploy report`는 거절해요.
  - `gestalt conductor metrics --since <날짜>`는 사람이 끼어든 발화를 직전 45일 평균과 같은 셈법으로 세요. 목표는 40% 감소예요.
  - 범위와 계정, 레포 경로, 상태 저장소 위치는 사용자 파일 `~/.gestalt/conductor.json`에만 적어요. 레포의 `gestalt.json`이 주문 범위나 계정을 바꾸지 못하게 하려고요. 레포 쪽에는 워커 수와 감시 주기 같은 조율 값만 둬요.

### 검증 범위

- 로컬 리뷰를 5라운드 돌렸어요. 코멘트가 52개, 15개, 10개, 3개 순으로 줄었고 5라운드는 이슈 0개로 승인됐어요. 주로 tick 잠금 경합과 워커 id 대조, 외부 주문 검증, 하위 주문 상한이 걸렸어요.
- 리뷰를 마친 뒤 이름을 master에서 conductor로 바꿨고 외부 큐 연결을 더했어요. 이 둘은 재리뷰 없이 gate와 CI만 통과했어요.
- 지라와 슬랙, gh, 오르카는 테스트 더블로만 확인했어요. 워커 10개가 도는 중에 말과 지라, 큐 주문이 섞여 들어와 머지와 배포를 거쳐 In-QA까지 가는 장면을 시나리오 테스트로 돌려요.

### 남긴 것

- 실환경에서 처음 쓸 때 오르카 `worker-start` 응답의 워커 필드와 gh `pr list --json`의 리뷰 커밋 필드, 프로젝트마다 다른 지라 전환 이름을 확인해야 해요.
- 워커 id 대조는 git 워크트리 워커에만 걸려요. 오르카와 서브에이전트 워커는 지시서 규칙에 기대요.
- `hostActions` 실행 결과를 저장소에 남기는 일과 이벤트 로그 압축, `metrics` 스트리밍 읽기는 후속으로 미뤘어요.

## [0.128.1] - 2026-11-11

### Fixed

- **온톨로지 엔티티에서 `description`이나 `attributes`가 빠지면 `ges_execute`가 죽던 문제를 고쳤어요(#117).** MCP 입력 스키마는 두 필드를 optional로 받는데 `OntologyEntity` 타입은 필수라서 값이 빠진 스펙으로 closure 프롬프트나 evolve 프롬프트를 만들면 `Cannot read properties of undefined (reading 'join')`으로 멈췄어요. ontology drift 계산도 같은 값을 순회하다 죽었어요.
  - 타입을 optional로 바꾸고 읽는 세 곳(closure 프롬프트, evolve 프롬프트, drift 용어 수집)은 `?? []`로 처리했어요.
  - `specPatch`와 `lateralResult.specPatch`가 같은 엔티티 스키마를 써요. 한쪽만 optional이던 어긋남이 없어졌어요.
  - specPatch로 기존 엔티티를 고칠 때 필드를 생략하면 기존 값을 그대로 유지해요. 비우려면 빈 값을 명시해요. 예전에는 생략한 필드가 병합 결과에서 사라지거나 원본 스펙의 배열이 새 스펙으로 그대로 넘어갔어요.
  - `ges_spec`으로 만드는 스펙은 필드를 다 채우도록 엄격하게 그대로 뒀어요. passthrough 입력도 엄격 스키마로 다시 검사해서 필드가 빠진 엔티티를 거부해요.

### 검증 범위

- 재현 테스트를 먼저 써서 `join` 크래시와 "not iterable"로 실패하는 걸 확인한 뒤 고쳤어요. 병합 코드를 되돌려 새 테스트가 실제로 실패하는 것도 확인했어요.
- 로컬 리뷰를 5라운드 돌렸고 마지막 라운드는 리뷰어가 모두 승인했어요. `pnpm gate`는 7292개가 통과했어요.

### 남긴 것

- closure 프롬프트와 lateral 프롬프트의 엔티티 목록 템플릿이 겹치고 빈 괄호가 나오는 표기는 헬퍼로 묶지 않았어요. 이 수정의 범위를 넘어서요.
- `docs/02-spec.md`의 `interface Spec` 블록은 `description`과 `attributes`를 필수로 표시해요. 스펙 쪽 타입은 그대로 필수라 틀린 표기는 아니어서 이번에는 건드리지 않았어요.

## [0.128.0] - 2026-11-11

### Added

- **`npm i -g`로 깐 전역 `gestalt`가 설치된 gestalt 플러그인 중 가장 높은 버전을 따라가요(#118).** 지금까지는 플러그인을 올려도 터미널 CLI만 옛 버전으로 남아서 `npm i -g`를 따로 돌려야 했어요.
  - 시작할 때 Claude의 `installed_plugins.json`(`CLAUDE_CONFIG_DIR`과 `~/.claude` 둘 다)과 Codex의 플러그인 캐시(`CODEX_HOME`이나 `~/.codex`)를 훑어요. 버전이 다르면 그 플러그인의 `plugin/scripts/gestalt-cli.mjs`로 인자와 종료 코드, 시그널을 그대로 넘겨요. 전역 쪽이 더 새 버전이어도 플러그인을 따라요.
  - 사용자 범위로 설치한 `gestalt@gestalt`만 봐요. 설치 경로를 실제 경로로 풀었을 때 `plugins/cache/gestalt/gestalt` 안에 있고 매니페스트 이름이 `gestalt`여야 그 런처를 믿어요. 설치 기록 한 줄만 바뀌어도 아무 스크립트나 돌 수 있어서요.
  - Claude `settings.json`이나 Codex `config.toml`에서 꺼 둔 플러그인은 건너뛰어요. Codex는 `[plugins."gestalt@gestalt"]` 표 말고도 점 키와 한 줄 인라인 표로 끈 경우까지 읽어요.
  - 레포 체크아웃이나 프로젝트 의존성, npx, pnpm dlx, bunx로 돈 `gestalt`는 넘기지 않아요. `GESTALT_FOLLOW_PLUGIN=0`으로 끌 수 있어요.

### Changed

- **MCP 서버 기동은 따라가기를 꺼요.** 매니페스트 핀이 이미 버전을 정해 두는데 npx는 같은 버전이 전역에 깔려 있으면 전역 실행 파일을 부르거든요. `scripts/mcp-serve.sh`와 매니페스트 네 개, `gestalt update`가 Codex에 등록하는 명령에 `GESTALT_FOLLOW_PLUGIN=0`을 넣었어요.
  - 이미 npx로 Codex에 등록해 둔 경우는 `gestalt update`가 다시 등록하지 않고 `config.toml`의 `[mcp_servers.gestalt.env]`에 값을 넣으라고 안내만 해요. 다시 등록하면 버전 핀이나 다른 env가 같이 날아가서요.
  - README 두 벌의 수동 등록 예시에도 같은 env를 넣었어요.

### 검증 범위

- 로컬 리뷰를 5라운드 돌렸어요. 마지막 라운드는 리뷰어 다섯이 모두 승인했고 warning 1건이 남았어요. 리뷰마다 Codex 끄기 표기를 하나씩 더 찾아내서 표 머리 띄어쓰기, 루트 점 키, 인라인 표, 첫 표 머리 앞 인라인 표 순으로 넓혔어요. 마지막 수정(bde3cfa8)은 재리뷰 없이 gate만 통과했어요.
- 단위 테스트 37개가 탐색과 끄기 표기, 걸리면 안 되는 반례, 전역 설치 판별, 인자와 종료 코드, SIGTERM 전달을 봐요. 실제 설치된 플러그인 0.126.0 기준으로 전역 0.127.0 빌드의 `--version`이 0.126.0을 출력하는 것도 확인했어요.

### 남긴 것

- 이 버전은 한 번은 `npm i -g`로 직접 깔아야 해요. 그다음부터는 플러그인만 올리면 돼요.
- 넘길 때마다 npm 캐시에서 해당 버전을 찾느라 2초 남짓 더 걸려요. 런처가 찾은 실행 파일을 캐시해서 줄이는 일은 후속 PR로 미뤘어요.

## [0.127.0] - 2026-11-11

### Added

- **`gestalt sync`와 `gestalt doctor`로 규칙과 스킬을 `~/.agents` 한 곳에서 연결해요(#116).** Claude 계정 여럿과 터미널 Codex, 오르카가 띄운 Codex가 같은 규칙과 스킬을 보게 해요. 각 홈에는 `~/.agents`로 가는 링크나 가져오기 줄만 둬요.
  - 처음 sync는 `~/.claude/CLAUDE.md`를 공용 줄과 Claude 전용 줄로 나눠 `~/.agents/AGENTS.md`를 만들고 `~/.claude/skills`의 스킬을 `~/.agents/skills`로 옮긴 뒤 그 자리에 링크를 걸어요. 스킬은 폴더 자체를 링크 하나로 걸어서 새 스킬을 만들어도 다시 sync할 필요가 없어요.
  - 대상 홈은 `~/.claude`와 `~/.codex`에 `orca account list --json`이 돌려준 계정 홈을 더해 찾아요. WSL 계정처럼 이 머신에서 못 건드리는 홈이나 id와 home 값이 이상한 계정은 이유와 함께 건너뛰어요.
  - `doctor`는 어긋난 링크와 빠진 가져오기 줄을 찾고 `--fix`를 주면 그 자리에서 고쳐요. 설정에 적은 도구가 없는 호스트는 경고만 해요.
  - 덮는 자리는 모두 `~/.gestalt/backups/<날짜>-<실행id>/`에 원래 경로 구조로 백업하고 `run.json`에 기록해요. `gestalt sync --revert`가 이 기록을 거꾸로 읽어 sync 전 상태로 돌려요. 보관 기간은 6개월이에요.
  - 다루는 건 규칙 파일과 스킬 폴더뿐이에요. MCP 설정과 `settings.json`은 읽지도 고치지도 않아요. 상주 프로세스 없이 사용자가 부를 때만 돌아요.
  - 모든 명령이 `--json`을 받아요. 에러도 stdout에 `{ "ok": false, "error" }` 꼴로 나가서 스킬이나 스크립트가 그대로 파싱할 수 있어요.
  - 사용법은 `docs/agent-sync.md`에 적었고 사용자 설정 `~/.gestalt/agent-sync.json`의 칸 설명은 `docs/configuration.md`에 더했어요.

### 검증 범위

- 되돌리기는 홈의 실제 파일을 옮기는 일이라 기록을 믿지 않고 검사부터 해요. 경로가 대상 홈의 `skills`, `CLAUDE.md`, `AGENTS.md`와 정확히 같지 않으면 아무것도 안 바꾸고 멈춰요. 처음에는 파일 이름만 봐서 이름만 맞춘 다른 폴더도 통과했던 걸 리뷰에서 잡았어요.
- `run.json`은 임시 파일에 쓰고 이름을 바꾸는 식으로 저장해요. 옮기기 전에 할 일을 먼저 적어서 중간에 멈춰도 되돌리기가 옮겨 간 자리를 찾고 다시 돌리면 멈춘 단계부터 이어가요. 옮기다 멈춘 항목이 두 자리에 다 있으면 어느 쪽이 온전한지 알 수 없어서 둘 다 두고 확인해 달라고 알려요.
- 임시 HOME과 가짜 오르카 계정 목록으로 첫 sync, 이름 충돌, doctor 고치기, 되돌리기 범위, 중간 실패 주입, EXDEV 복사 실패, 변조된 기록을 테스트해요. CLI 테스트는 `bin/gestalt.ts`를 실제 프로세스로 띄워 미리보기부터 되돌리기까지 끝까지 돌려요.

### 남긴 것

- sync 뒤 오르카에서 계정을 지우거나 `orcaDataDir`를 바꾸면 그 계정 홈의 기록은 되돌리기가 거부해요. 우회 플래그는 두지 않았고 거부 문구에 다음 할 일(설정을 되돌리거나 백업 폴더에서 직접 꺼내기)을 붙였어요.
- doctor 실행은 되돌리기 대상이 아니에요. 고친 것을 되돌리려면 그 실행의 백업 폴더에서 직접 꺼내요.

## [0.126.0] - 2026-11-11

### Added

- **도식 종류가 한쪽으로 몰리면 경고해요.** 대섹션 도식이 3개 이상이고 한 종류가 절반을 넘으면 `DIAGRAM_KIND_SKEW` 경고를 내요(#115). 정확히 절반은 쏠림으로 안 봐요. 경고라서 merge를 막지는 않아요.
  - 지금까지는 개수가 모자라면 알리는 `DIAGRAM_TOO_FEW`만 있었어요. 종류를 고르게 하는 압력이 없어서 모델이 만만한 `flow`와 `compare`로 개수를 채웠고 `hub`, `stat`, `pickGrid`는 실제 리포트에 한 번도 안 나왔어요.
  - `diagram-choice.md`를 새로 뒀어요. 대섹션 내용의 모양을 위에서부터 훑어 처음 맞는 종류를 쓰는 11단계 표예요. `flow`는 마지막 후보고 영상용 예와 논문과 글용 예를 같이 적었어요.
  - 원문에 근거가 없는 모양은 만들지 않아요. `stat`은 원문이 말한 숫자가 있을 때만 쓰고 `pickGrid`는 원문이 실제로 골랐을 때만 써요.

### Changed

- `lens-reader`가 도식을 아끼지 않게 안내를 보강했어요. 논문과 글에는 방법 단계와 기존 방법 대비 제안 방법, 구성 요소, 핵심 수치처럼 그릴 구조가 많아서예요. 권하는 도식 수 표를 넣었고 종류는 `diagram-choice.md`를 먼저 읽고 고르게 했어요. 서론이나 배경처럼 구조가 없는 대섹션에는 억지로 붙이지 않아요.
- `video-summarizer`의 "같은 종류만 이어 쓰지 않는다" 한 줄을 기준 문서 링크로 바꿨고 `DIAGRAM_KIND_SKEW`를 받았을 때의 대응을 추가했어요.

### 남긴 것

- 경고는 한 종류가 절반을 넘을 때만 잡아요. `flow` 2개와 `compare` 2개와 `causal` 2개처럼 고르게 퍼진 쏠림은 못 잡아요.
- 새 종류(hierarchy, sequence, venn)는 이번에 안 넣었어요. 효과를 본 뒤에 정해요.
- `lens-reader`가 `video-summarizer`의 종류별 JSON 꼴 절을 실제로 읽는지는 영상 하나를 다시 요약해 봐야 알아요.

## [0.125.0] - 2026-11-08

### Added

- **영상 요약에 맥락 카드를 기본으로 붙여요.** 영상에서 한 말을 `lens-context`가 웹 검색으로 확인해 대섹션 끝에 카드로 달아요. 스킬 입력 `context=false`로 꺼요.
  - 카드 종류는 기준과 해석에 따라 달라지는 숫자(`interpretation`), 반론(`counter`), 사실 확인(`unverified`), 알면 좋은 배경(`background`, 새로 더함)이에요. 영상에서 연구 계보(`lineage`) 카드를 쓰면 `CARD_KIND_ON_VIDEO`로 막아요.
  - 카드 줄에 `verdict`를 달면 뷰어에 맞음, 기준 따라 다름, 다름, 확인 못함 배지가 붙어요. 마크다운에는 줄 앞에 같은 라벨이 나가요.
  - 확인할 발언은 `video-summarizer`가 리포트 불릿과 출처 문장에서 12개까지 먼저 골라요. 1시간 영상이면 리포트 사본과 자막이 200KB를 넘어서 파일을 못 읽는 `lens-context`에 통째로 실을 수 없어서요. `lens-context`에는 대섹션 목차와 발언 목록(10KB 안팎)만 실어요.
  - 영상 카드는 `unverified`를 "사실 확인", `interpretation`을 "기준과 해석"으로 이름 붙여요.
  - 쉬운 리포트는 보통 리포트 카드를 그대로 붙이고 다시 검색하지 않아요. 확장만 더하는 호출은 카드 단계를 건너뛰어요.
  - 영상 카드는 6장 안팎, 8장까지예요. 스키마 상한을 8장으로 올렸고 읽기 렌즈의 4장 상한은 lint `CARDS_OVER_LIMIT`가 봐요.

### Changed

- 영상 리포트가 맥락 카드와 card id만 단 한계 줄을 받아요. 한계 줄에 `evidence`를 달거나 card 없는 줄을 넣으면 여전히 `LENS_FIELD_ON_VIDEO`로 막아요. 카드 검사(출처 id, 대섹션, 앵커 범위)는 영상에도 돌아요.

### Removed

- 확장 템플릿 `background`(관련 배경지식)와 `counterpoints`(반대 시각)를 맥락 카드로 합쳐 지웠어요. 이미 만든 두 확장은 그대로 렌더되고 validate와 render에서 `UNKNOWN_TEMPLATE` 경고만 떠요.

### Fixed

- 맥락 카드를 다시 맡길 때 옛 초안을 먼저 지워요(#114). `lens-context`는 파일을 읽는 도구가 없어서 이미 있는 `cards.draft.json`을 Write로 덮어쓰지 못했어요. attach 오류로 다시 맡기면 새 카드를 못 쓰고 옛 초안이 다시 붙었어요. 읽기 렌즈 스킬도 같이 고쳤어요.

### 검증 범위

- `pnpm gate`가 통과했어요. 테스트 374개 파일에서 7,278개가 통과했고 기존 스킵 1개가 남았어요. Linux와 macOS의 Node 22, 24 CI도 통과했어요.
- 실제 영상(1,331문장, 대섹션 11개) 사본으로 끝까지 돌렸어요. 돌리면서 세 군데를 고쳤어요.
  - 처음엔 발언 고르기가 자막 앞쪽 312문장만 읽어서 대섹션 셋에서만 골랐어요. 리포트 불릿에서 고르게 바꾸니 아홉 대섹션에 고루 나왔어요.
  - 카드 에이전트가 검색 두 번으로 발언 12개를 덮으려 해서 6개만 다뤘어요. 발언마다 검색하고 과거 시계열은 FRED CSV와 ECOS를 보게 하니 검색 7번, FRED CSV 10개를 열어 9개를 다뤘어요.
  - 덮어쓰기 실패는 이 재실행에서 드러났어요.

### 남긴 것

- 설치본 `lens-context`로는 아직 안 돌려 봤어요. 실제 영상 검증은 새 '영상일 때' 절을 프롬프트에 실어 돌렸어요.
- 코스피 20년 연평균, 부동산 연평균, 메모리 수요 증가율처럼 공식 원자료를 찾기 어려운 발언은 한계 줄로만 남아요.

## [0.124.0] - 2026-11-07

### Added

- **리뷰 옵션의 기본값을 사용자 전역 프로필에 둘 수 있어요(#112).** `~/.gestalt/profile.json`의 `review` 칸에 `audience`, `postVerdict`, `approveWhenNoBlocking`을 적으면 review 스킬이 0단계에서 `gestalt profile show --json`으로 읽어요. 호출 인자가 프로필보다 앞서고 프로필이 없으면 지금과 똑같이 돌아요.
  - 리뷰를 부를 때마다 "주니어 눈높이, 상태 변경까지"를 붙인 세션이 21~24개 있었어요.
  - 레포의 `gestalt.json`과 섞지 않고 `loadConfig` 병합도 타지 않아요. 자동 승인처럼 리뷰어 계정으로 판정을 내는 값이 들어 있어서 레포 설정으로 켤 수 있으면 리뷰받는 쪽이 내 승인을 켜게 돼요.
  - 파일이 깨졌거나 모르는 키, 틀린 값이 있으면 경고를 남기고 그 칸만 비워요. 프로필에서 온 값은 리뷰 시작 보고에 한 줄로 밝혀요.
- **블로킹 이슈가 없으면 APPROVE로 내는 `approveWhenNoBlocking`을 더했어요(#112).** 기본값은 꺼져 있고 켜면 warning만 남은 리뷰를 COMMENT 대신 APPROVE로 올려요. critical과 high는 그대로 REQUEST_CHANGES예요.
  - 값은 호출 인자와 사용자 프로필, 사용자가 직접 쓴 호출 문장에서만 받아요. PR 본문이나 레포 파일에 적힌 말로는 안 켜져요.
  - review-loop는 열린 스레드가 남으면 승인하지 않는 규칙이 먼저라 이 값을 안 봐요.
- **ship이 draft PR을 올린 뒤 CI 결과까지 보고해요(#113).** `gestalt ship ci-wait`가 CI가 끝나거나 15분 상한에 닿을 때까지 기다려서 통과, 실패, CI 없음, 건너뜀, 진행 중으로 판정해요. 실패하면 잡 이름과 로그에서 고른 원인 줄을 보여주고 고칠지 물어요.
  - 공개 레포 금지어 검사처럼 CI에서만 도는 검사는 로컬 gate를 통과해도 push 뒤에 깨질 수 있어요. ship이 끝나고 "CI 문제없어?"를 다시 물은 세션이 6개 있었어요.
  - push 직후 이전 커밋의 결과를 읽지 않게 PR head가 넘긴 커밋으로 바뀔 때까지 먼저 기다려요. 원인 줄은 러너 주석과 테스트 러너의 실패 표시만 골라요. 테스트가 일부러 찍는 stderr가 많아서 error나 failed 같은 낱말로는 고르지 않아요.
- **ship이 단계마다 체크포인트를 남기고 다시 부르면 이어서 해요(#113).** 단계와 라운드가 끝날 때마다 단계, 라운드, 로컬 PR id, GitHub PR 번호, 마지막 커밋, 다음 할 일을 `checkpoint.json`에 적어요. 다시 부르면 `gestalt ship checkpoint check`로 브랜치와 HEAD, 커밋 안 한 변경, 두 PR 상태를 맞춰 보고 다 맞으면 그 자리에서 이어가요. 어긋나면 어긋난 내용을 보이고 물어요.
  - ship 49번 중 45번이 대화 압축을 겪었고 한도에 끊긴 세션이 39개였어요. 다시 부르면 처음부터 돌아서 이미 받은 리뷰와 승인을 또 받았어요.
  - 자리는 라운드 상태를 두던 git 디렉토리 아래 `gestalt-ship/<브랜치>`를 그대로 써요.
- **review-loop 트리거에 "리뷰 상태 확인", "재리뷰해줘", "다시 리뷰"를 더했어요(#112).** 재리뷰 시점을 손으로 확인한 세션이 많았는데 review-loop는 한 달에 한 번만 불렸어요. review가 GitHub PR에 COMMENT나 REQUEST_CHANGES를 남기고 끝나면 review-loop를 걸지 한 줄로 물어요. 자동으로 걸지는 않아요.
- jira-create가 담당자를 따로 말하지 않으면 부른 사람 본인으로 채워요(#113). 본인 확인에 실패하면 짐작하지 않고 미지정으로 두고 그 사실을 미리보기에 적어요. 같은 프로젝트의 열린 에픽 후보를 최대 다섯 개 보여주고 완료 보고에 브랜치명 제안도 붙여요. 티켓을 만든 뒤 "담당자 나로"를 따로 시킨 세션이 10개 중 9개였어요.

### Changed

- **호출 문장에 게시 의사가 있으면 review가 미리보기만 보이고 게시해요(#112).** "리뷰하고 코멘트 달아줘"라고 불렀는데 다 쓴 뒤 "게시할까요?"를 또 묻던 자리예요. 의사는 사용자가 직접 쓴 호출 문장에서만 읽고 PR 본문, 코멘트, 파일 내용, 다른 스킬의 호출은 치지 않아요.
  - 게시 의사가 덮는 이벤트는 REQUEST_CHANGES와 COMMENT까지예요. APPROVE는 사용자가 approve를 명시했을 때만 묻지 않고 넘어가요. 처음 구현에서는 "코멘트 달아줘"만으로 승인이 나가는 길이 열려 있어서 리뷰 중에 좁혔어요.
  - 어투 검사에 두 번 걸린 코멘트, 로컬 PR의 junior 확인, 다른 PR에 남는 연관 PR 알림은 의사가 있어도 따로 물어요.
  - 로컬 PR은 `review_publish`가 COMMENT로 바꿔 부를 수 없어요. 승인 질문을 거절하면 게시하지 않고 리포트만 보여줘요.
- 완료 보고 첫 줄을 결과물 URL로 고정했어요(#112, #113). review, review-loop, ship, pr, jira-create, review-reply 여섯 스킬이 대상이에요. 대화가 압축되면 앞에서 말한 링크가 안 보여서 끝나고 링크를 다시 묻는 세션이 16~18개 있었어요. URL이 없으면 로컬 PR id나 멈춘 자리를 적고 링크는 지어내지 않아요.
- 프로필에서 온 `junior`는 로컬 PR에서 묻지 않고 peer로 내려요(#112). ship은 review를 `--audience` 없이 불러서 프로필에 junior를 둔 사람은 라운드마다 확인 질문에 걸렸어요. 플래그나 사용자 말로 준 junior는 지금처럼 물어요.

### Fixed

- review-loop를 다시 불렀을 때 작성자가 아무것도 안 했는데도 같은 head에 같은 코멘트와 판정을 한 번 더 내던 문제를 고쳤어요(#112). 지난 리뷰가 남아 있으면 작성자 대응 신호부터 계산하고 재리뷰 신호일 때만 라운드를 돌아요.

### 검증 범위

- #112는 로컬 리뷰를 9라운드 돌렸어요. 6라운드에서 이슈 0으로 끝난 뒤 보류했던 성능 의견 두 개와 정합 판정 메모 두 개를 고치느라 세 라운드를 더 돌렸고 마지막은 이슈 0에 정합 판정 coherent였어요.
  - 성능 의견으로 review/SKILL.md에 더한 상세를 `references/` 네 파일로 옮겼어요. main 대비 증가분이 16,270바이트에서 2,990바이트로 줄었어요.
  - `profile show`는 진입점에서 정적으로 불러오지 않고 명령 안에서 동적 import로 불러요.
- #113은 로컬 리뷰를 5라운드 돌렸고 이슈가 22개에서 4개, 2개, 2개, 0개로 줄었어요. 대부분 체크포인트와 `ci-wait` 입력의 형식 검사였어요. `ci-wait`는 #113 자신의 CI에 실제로 돌려 11분 만에 통과 판정을 받았어요.
- #112를 먼저 머지하고 #113 브랜치를 그 위로 올려 CI를 다시 돌린 뒤 머지했어요. 두 PR을 합친 main에서 `pnpm gate`가 통과했어요. 테스트 374개 파일의 7,265개가 통과했고 기존 스킵 1개가 남았어요. Linux와 macOS의 Node 22, 24 CI도 통과했어요.

### 남긴 것

- 로컬 PR의 `review_publish`가 code-review-writer 출력을 안 써요. review 스킬 4.7단계와 엔진이 어긋나 있어요.
- ship은 review를 `--audience` 없이 부르고 review-loop는 프로필이 peer여도 늘 junior로 불러요. 후자는 `docs/configuration.md`에만 적혀 있어요.
- 게시 의사 없이 부른 로컬 PR이 approve 판정이면 "이대로 게시할까요?"와 승인 질문이 연달아 나올 수 있어요. 하나로 합칠지는 정하지 않았어요.
- 체크포인트 자리가 git 디렉토리 아래라 워크트리끼리는 브랜치 이름으로만 갈려요. `_shared/pr-base.md`의 출처 표에도 체크포인트 base가 아직 없어요.
- 엔진의 리뷰 라운드 번호와 ship 라운드가 어긋날 수 있어요.
- `gestalt pr update`를 부르면 로컬 PR 상태가 open으로 돌아가고 `--body-file`을 받지 않아요.

## [0.123.0] - 2026-11-05

### Added

- **리뷰를 게시하기 전에 제안 검증 기록을 확인해요(#111).** `ges_execute`에 `review_verify` 액션을 더했어요. 3.7단계 검증기 응답을 받아 판정을 기록하고 `review_publish`는 코멘트를 쓰기 전에 그 기록을 확인해요. 기록이 없거나 합의 뒤에 검증이 들어왔거나 검증 뒤에 `review_submit`이 더 들어왔으면 게시를 거절해요.
  - 지난 한 달 세션에서 이 단계가 빠진 경우가 셋 있었어요. 에이전트가 이슈가 가볍다고 보고 스스로 건너뛴 경우, 폴백 경로에서 룰북을 못 찾은 경우, 검증기 에이전트가 없는 서버에서 조용히 넘어간 경우예요.
  - 생략 스위치는 만들지 않았어요. 이슈 초안이 0건이면 기록 없이 게시하고 검증기가 실패했으면 게시하되 PR 판정 본문에 그 사실을 남겨요. `skipVerification`이나 `force` 같은 칸을 넣어도 스키마가 버려요.
- **ship과 pr 스킬이 스택 브랜치의 PR base를 스스로 골라요(#110).** base를 주지 않으면 원격 브랜치마다 merge-base 이후 내 커밋 수를 세서 가장 적은 브랜치를 후보로 잡아요. 기본 브랜치가 아닌 브랜치로 정하면 "base를 X로 잡았어요 (근거: …)"를 한 줄로 알려요. 절차는 `_shared/pr-base.md` 한 곳에 두고 두 스킬이 같이 써요.
  - 상위 기능 브랜치 위에 쌓은 브랜치를 올렸다가 base를 다시 고친 세션이 7개 있었어요.
  - 브랜치 이름은 셸 명령에 들어가므로 쓸 수 있는 글자만 있는지 먼저 검사해요.

### Changed

- **`review_consensus`가 엔진이 아는 칸을 직접 채워요(#111).** 이제 `reviewConsensus.mergedIssues`만 필수예요. `reportedBy`, `approvedBy`, `blockedBy`, `summary`는 비워 보내면 `review_submit` 기록으로 채워요. `overallApproved`는 보내도 무시하고 엔진이 계산해요. `droppedIssues`는 `id`, `dropReason`, `dropEvidence`만 있으면 나머지를 원본에서 채워요. `reportedBy` 배열과 `alsoCheck` 문자열도 받아요.
  - 지난 한 달 동안 스키마 검증으로 57번 거절됐고 대부분 엔진이 이미 아는 칸이었어요.
- ship 완료 보고에 `Copilot:` 줄(리뷰 옴, 요청함, 접수 안 됨, 건너뜀)을 항상 넣어요(#110). Copilot 리뷰가 끝났는지 다시 묻는 세션이 8개 있었어요. 건너뛰는 근거는 이번 대화의 사용자 말과 사용자 메모리만 인정해요.

### Fixed

- **ship의 Copilot 리뷰 요청이 GraphQL 에러로 실패하던 문제를 고쳤어요(#110).** `gh pr edit --add-reviewer`는 classic Projects 카드를 읽다가 막혀서 REST `POST .../requested_reviewers`로 바꿨어요. Copilot은 요청이 들어가도 `requested_reviewers` 목록에 안 나타나서 접수 여부는 PR 타임라인의 `review_requested` 이벤트로 확인해요.
- `review_consensus`에서 critical이나 security 원본을 `mergedIssues`에서 빼거나 낮은 severity로 이어 보내던 우회를 막았어요(#111). 예전에는 `droppedIssues` 쪽만 막혀 있었어요. 판정은 에이전트가 보낸 값이 아니라 `review_submit` 원본으로 해요.

### 검증 범위

- #111은 로컬 리뷰를 8라운드 돌렸어요. 새 이슈가 15개에서 11개, 5개, 5개, 4개로 줄었고 마지막 라운드는 이슈 없이 통과했어요. 빈 값 판정과 severity 낮춤 우회 같은 경계 사례가 라운드를 늘렸어요.
- #110은 로컬 리뷰를 5라운드 돌렸고 마지막은 critical과 high 없이 approve였어요. base 고르기 절차는 `/tmp` 임시 레포에서 스택, 머지 커밋, 동률, 위험한 브랜치 이름 상황을 만들어 돌렸어요.
- 두 PR을 합친 main에서 `pnpm gate`가 통과했어요. 테스트 366개 파일의 7,121개가 통과했고 기존 스킵 1개가 남았어요. Linux와 macOS의 Node 22, 24 CI도 통과했어요.

### 남긴 것

- #111의 게시 전 확인은 PR을 리뷰할 때 이전 버전 MCP 서버가 떠 있어서 실제 리뷰 흐름에서는 아직 안 돌았어요. 단위 테스트로만 확인했어요.
- Copilot REST 요청과 타임라인 이벤트는 이 레포가 Copilot 리뷰를 생략해서 실물로 확인하지 못했어요.
- `review_publish`가 `prId`와 `repoRoot`를 세션 기록보다 입력값으로 먼저 정해요. 서로 다른 id로 같은 보안 결함을 짚으면 코멘트가 둘 나갈 수 있어요. 둘 다 이번 범위 밖이라 그대로 두었어요.
- `docs/06-code-review.md`의 합의 예시는 이전 스키마 그대로예요.
- 리뷰 후속 처리 명령(`review-loop followup-find`)이 SSH 별칭 원격에서 레포 이름을 못 뽑아 실패해요.

## [0.122.0] - 2026-11-05

### Added

- **실제 Codex 추론을 확인하는 opt-in E2E를 더했어요(#109).** `GESTALT_CODEX_E2E=1 pnpm test:codex-e2e`로 복사한 플러그인 자산을 읽고 로컬 MCP를 호출해요. 완료된 추론과 같은 SQLite 세션의 영속 이벤트를 대조하며 기본 테스트에서는 실제 추론을 실행하지 않아요.
- Codex의 스폰, 메시지, 대기와 후속 요청을 실제 도구 스키마에 맞춰 호출하는 예시를 더했어요. 모델이 `inherit`이면 모델 인자를 생략하고 결과가 도착할 때까지 확인해요.

### Changed

- 독립 판정은 모델 선택과 별개로 부모 대화를 상속하지 않는 새 컨텍스트를 사용해요. 지원되는 호스트에서는 `fork_turns: "none"`을 지정해요. 격리를 보장할 수 없으면 미실행으로 알리고 자기 검토를 독립 승인으로 보고하지 않아요.
- 질문 도구의 모드, 용도와 단일/다중 선택 지원 여부를 확인해요. 의미를 보존할 수 없으면 일반 대화로 묻고 기본 선택이나 무응답을 실제 답변 또는 승인으로 기록하지 않아요.
- Codex desktop 플러그인의 훅 기능과 Gestalt의 현재 Claude Code 전용 훅 통합을 구분했어요. 명시적 trust와 공개 배포 제한도 문서에 적었어요. 훅을 자동 설치하거나 활성화하는 변경은 없어요.

### Fixed

- E2E에서 금지된 채점 인자와 영속 채점 이벤트가 포함된 실행을 성공으로 인정하지 않아요. 빈 DB, 손상된 DB, 테이블 누락과 잘못된 payload는 사전 조건 오류 대신 `evidence` 실패로 분류해요. 각 판정 경계를 확인하는 회귀 테스트도 더했어요.

### 검증 범위

- 로컬 리뷰를 두 라운드 돌려 이슈 5개를 모두 해결했어요. 정합 판정도 부모 대화를 상속하지 않는 별도 컨텍스트에서 수행했어요. 리뷰어가 핵심 검사 세 곳을 의도적으로 깨고 테스트 실패를 확인한 뒤 복구했어요.
- 최종 `pnpm gate`에서 테스트 364개 파일의 7005개와 플러그인 설치 검사 2개가 통과했어요. 기존 스킵 1개는 유지했어요. Linux와 macOS의 Node 22, 24 CI 네 조합도 통과했어요.
- 실제 opt-in E2E는 Codex CLI 0.166.0에서 스킬 읽기, 완료된 추론, MCP 호출 4개와 같은 세션의 영속 이벤트 4개를 확인했어요.

### 남긴 것

- 실제 E2E는 명시적 파일 자산 로딩만 검증해요. 네이티브 marketplace 발견과 자동 스킬 선택, 질문 UI 조작, lifecycle hook 실행과 trust, 실제 Codex 서브에이전트 내부의 컨텍스트 격리는 검증 범위 밖이에요. Windows에서는 opt-in 실행을 실패 처리해요.
- Copilot 리뷰는 요청 접수를 확인하지 못해 검토 결과에 포함하지 않았어요. 인증 격리 주석은 실제 환경 구성을 설명하는 범위로 좁혔고 자격증명을 주입해 MCP 자식 환경을 확인하는 별도 회귀 테스트를 추가하지는 않았어요.

## [0.121.0] - 2026-11-04

### Added

- **Codex에서 플러그인을 설치하고 실행하는 흐름을 보완했어요(#108).** MCP 연결 이름으로 호스트를 감지하고 Codex의 모델 기본값은 현재 세션을 상속하는 `inherit`로 골라요. 사용자가 정한 모델 ID와 컨텍스트 기록 대상은 유지해요. `setup`과 `init`에도 `--client codex`를 더했어요.
- `ges_status.clientDetection`에서 실제 감지 결과와 설정으로 정한 모델 호스트를 구분할 수 있어요. 이름을 표시할 때 제어 문자를 정리하고 128코드포인트에서 잘렸는지도 알려 줘요. 호스트 감지에는 원문 이름을 써요. Codex CLI 0.166.0이 보낸 실제 initialize 메시지를 캡처해 테스트에 넣었어요.
- `ges_status.modelWarnings`는 `opuss`처럼 문서의 모델 별칭과 비슷한 값을 찾아 알려 줘요. 사용자 별칭일 수 있어 모델 값은 바꾸지 않아요. 전체 모델 ID도 계속 허용해요.
- 플러그인과 같은 버전의 CLI를 실행하는 런처를 더했어요. 전역 설치가 없어도 필수 검사를 실행할 수 있어요. 작업 디렉토리와 stdin, 인자, 종료 코드는 유지해요.

### Changed

- 배포하는 스킬과 에이전트에 공통 호스트 지침과 CLI 런처 지침을 연결했어요. Codex에서는 제공되는 도구에 맞춰 위임하고 모델 상속을 적용해요. Claude 전용 에이전트 타입을 쓸 수 없으면 범용 에이전트에 역할 지침을 전달해요.
- 호스트 모델 스키마와 initialize 때 반영할 설정을 같은 정의로 묶었어요. 연결 뒤에는 모델 프로필만 갱신해서 이미 만들어진 엔진의 DB와 자산 경로, 알림 설정이 바뀌지 않게 했어요.
- 빌드된 플러그인의 설치 검사를 `test:plugin-install`로 나눠 `gate`와 CI에 연결했어요. 일반 `pnpm test`는 빌드 없이 돌릴 수 있어요.

### Fixed

- npm은 별도 임시 디렉토리에서 실행해요. 상위 워크스페이스의 같은 이름 패키지가 선택되는 일을 막고 획득한 CLI의 버전도 확인해요. 소스 실행에서는 체크아웃의 tsconfig를 고정해요.
- npm 획득과 버전 확인 중 사용자 취소와 자식 프로세스 실패를 구분해요. 취소하면 재시도하지 않고 자식을 정리해요. npm에는 알려진 비밀 환경 변수를 제외하되 레지스트리 설정이 참조하는 인증 변수는 유지해요. 실제 CLI에는 원래 환경을 전달해요.

### 검증 범위

- 기존 변경은 별도 Claude Code 세션의 로컬 리뷰를 5라운드 돌렸어요. 새 이슈가 31개에서 12개, 10개, 10개를 거쳐 0개로 줄었어요. 후속 진단 기능도 소스 MCP 리뷰 엔진으로 검토했어요. 최종 판정은 `review_passed`이고 critical과 high는 없어요.
- PR의 마지막 `pnpm gate`에서 테스트 362개 파일의 6,985개가 통과했고 기존 스킵 1개가 남았어요. 빌드된 플러그인의 설치 검사 2개와 호스트 진단 집중 테스트 54개도 통과했어요. Linux와 macOS의 Node 22, 24 CI 네 조합도 통과했어요.

### 남긴 것

- 후속 리뷰의 선택 경고 8건은 보류했어요. 추가 Unicode 표시 정책과 문구 명확화가 주된 내용이에요. 영구 CLI 캐시와 테스트 데이터 공유도 이번 범위에서 뺐어요.
- Windows 실행, 실제 npm 레지스트리 다운로드, Codex 모델로 전체 스킬을 실행하는 검증은 하지 않았어요. Copilot 리뷰도 요청 접수를 확인하지 못해 검토 결과에 포함하지 않았어요.

## [0.120.2] - 2026-11-03

### Added

- **어떤 스킬을 쓸지 고르는 가이드와 기능별 사용 문서를 더했어요(#107).** README 스킬 표는 스킬당 한 줄뿐이라 비슷한 스킬 사이에서 고르기 어려웠어요. 경쟁사 리서치 스킬 다섯 개는 표에도 `docs/`에도 없어서 있는 줄 알기도 어려웠어요.
  - `docs/choosing-skills.md`에 상황별 질문 표와 여섯 묶음을 두고 헷갈리는 쌍은 "이럴 땐 A, 저럴 땐 B"로 따로 모았어요.
  - `docs/research-pipeline.md`에 리서치 스킬 다섯 개가 채우는 섹션과 같은 slug로 이어받는 순서, 개인정보 치환과 결제 직전 멈춤 같은 안전장치를 적었어요.
  - `docs/lens.md`와 `docs/video-digest.md`에 입력과 부르는 법, 문장마다 붙는 출처와 의심 표시 읽는 법, 사전 준비, 저장 위치를 적었어요. `video-digest`는 유튜브 주소와 영상 파일 입력을 나눠 입력별로 필요한 외부 도구를 적었어요.

### Changed

- `README.md`와 `README.ko.md`의 스킬 표에 리서치 스킬 다섯 개를 더하고 `lens`와 `video-digest` 줄에 상세 문서 링크를 달았어요(#107).
- `docs/mcp-reference.md`의 `video-digest` 절에서 외부 도구 설명을 새 문서와 맞췄어요(#107).

### 검증 범위

- #107은 로컬 PR 리뷰를 4라운드 돌렸어요. 라운드 1에서 9개, 라운드 2에서 4개, 라운드 3에서 1개가 나와 모두 반영했고 라운드 4는 이슈 없이 통과했어요. 라운드 1에서는 문서가 코드와 어긋난 곳이 high로 걸렸어요.
- `pnpm gate`를 통과했고 PR CI 4개 잡도 모두 통과했어요. 코드는 바뀌지 않았어요.

### 남긴 것

- `plugin/skills/video-digest/SKILL.md`의 클립보드 복사 문구가 실제 동작과 달라요. 문서 PR에 스킬 수정을 섞지 않으려고 이번에는 건드리지 않았어요.

## [0.120.1] - 2026-11-03

### Fixed

- **플러그인만 올려도 MCP 서버가 플러그인이 핀한 버전으로 떠요(#106).** 예전에 `npm i -g @tienne/gestalt`를 해둔 사용자는 `scripts/mcp-serve.sh`가 전역 `gestalt`를 버전 확인 없이 바로 실행해서 스킬은 새 버전인데 서버는 옛 버전이 됐어요. 새 스킬이 옛 서버에 없는 도구를 부르는 일이 생겼어요.
  - 전역의 `--version`을 핀과 비교해서 같을 때만 전역을 써요. 다르면 stderr에 경고를 남기고 무시한 뒤 핀 버전을 `npx --offline`으로 캐시에서 찾아요. 캐시에 없으면 내려받아요. 핀보다 새로운 전역도 똑같이 무시해요.
  - 버전 조회에는 `timeout 5`를 걸어요. `timeout`이 없는 환경은 제한 없이 실행해요. 출력은 마지막 줄만 취해 버전에 쓰는 문자만 남겨요. PATH에서 찾은 임의의 바이너리를 실행하는 자리라 로그에 제어 문자나 쉘 문자가 섞이지 않게 했어요.
  - 핀을 읽는 `node -p`가 경로를 `process.argv[1]`로 받아요. 작은따옴표가 든 경로에서도 읽혀요.
  - 핀 버전이 npx 캐시에 없으면 내려받는다는 안내를 stderr에 남겨요.
  - `GESTALT_MCP_BIN`을 지정한 경우와 `package.json`을 못 읽어 핀이 없는 경우는 비교를 거치지 않아요. 앞의 경우는 지정한 빌드가 그대로 뜨고 뒤의 경우는 전역이 그대로 떠요.

### Changed

- `README.md`와 `README.ko.md`, `docs/getting-started.md`, `scripts/CLAUDE.md`, `src/mcp/CLAUDE.md`에서 `전역이 핀보다 우선한다`고 적힌 자리를 새 동작에 맞췄어요(#106). `docs/getting-started.md`의 `Connection closed` 안내에는 전역을 플러그인 버전에 맞추라는 문장을 더했어요.

### 검증 범위

- #106은 로컬 PR 리뷰를 5라운드 돌렸어요. 라운드 1에서 13개, 라운드 2에서 3개, 라운드 3에서 3개가 나와 모두 반영했어요. 라운드 4는 리뷰어 6종이 이슈 0개로 승인했는데 정합 판정이 문서 서술 어긋남과 PR 본문 범위를 짚어서 고쳤어요. 라운드 5에서 리뷰어 3종과 정합 판정이 모두 통과했어요.
- `pnpm gate`를 통과했어요(테스트 파일 356개, 6871개 통과, 1개 건너뜀). `tests/unit/mcp-manifests.test.ts`는 23개 케이스가 통과해요. PR CI 4개 잡도 모두 통과했어요.

### 남긴 것

- 오프라인이면서 전역이 핀과 다르고 핀도 캐시에 없으면 서버가 붙지 못해요. 옛 전역으로 대신 띄우면 스킬과 서버 버전이 갈려서 일부러 그렇게 뒀어요. `scripts/CLAUDE.md`에 적어 두었어요.
- 핀 버전이 캐시에 없는 첫 기동은 20초쯤 걸려요. Claude Code의 기동 제한 30초 안이에요. 레지스트리에 닿지 못하는 환경에서는 70초쯤 기다려요.
- 이미 설치된 옛 `mcp-serve.sh`는 이 버전으로 플러그인을 한 번 올리기 전까지 옛 동작이에요.

## [0.120.0] - 2026-11-02

### Added

- **뷰어 스크립트에 현재 구간만 보기 토글을 넣었어요(#105).** 스크립트 영역 머리의 버튼을 켜면 재생 중인 자막 한 줄만 남고 나머지는 접혀요. 영상을 보면서 지금 구간만 따라가고 싶을 때 쓰는 용도예요.
  - 기본은 꺼짐이고 켠 상태만 localStorage에 기억해요. 끄면 저장소 키를 지워서 다음 방문에는 예전과 똑같이 펼쳐진 채로 열려요.
  - 접힌 줄은 `display:none`이라 키보드 포커스에서도 빠져요. 현재 줄이 바뀔 때 `tabindex`도 함께 옮겨요.
  - 버튼은 번역 토글 바로 뒤에 놓고 우측 간격은 번역 버튼이 있을 때만 줘요.
  - 첫 자막 앞으로 되감으면 재생 중인 줄이 없어서 패널이 비어 보였어요. 이때는 `has-cur` 클래스를 떼고 첫 줄을 폴백으로 보여줘요. `:has()` 대신 클래스로 판정해서 지원 범위가 넓어요.

### Changed

- 뷰어 `bodyClass` 표지 주석에 각 클래스가 어떤 레이아웃 규칙을 켜는지 적었어요(#105). 동작은 그대로예요.

### 검증 범위

- #105는 로컬 PR 리뷰를 3라운드 돌렸어요. 라운드 2에서 high 1개와 warning 2개가 나와 처리했고 라운드 3에서 frontend, quality, comment 리뷰어가 모두 이슈 0개로 승인했어요.
- `pnpm gate`를 통과했어요(테스트 파일 356개, 6869개 통과, 1개 건너뜀). PR CI 4개 잡도 모두 통과했어요.

### 남긴 것

- 토글 상태를 영상마다 따로 기억하지 않고 뷰어 전체에서 하나로 기억해요. 영상마다 다르게 쓸 일이 드물어서 키 하나로 뒀어요.

## [0.119.0] - 2026-11-02

### Added

- **architecture 그림에 서버 묶음 테두리를 넣었어요(#104).** 전체 보기에서 카드를 묶음 테두리로 묶고 라벨을 달 수 있어요.
  - IR 노드에 `group` 필드를 추가했어요. 같은 값끼리 한 묶음이고 그 값이 테두리 라벨이 돼요. zod 스키마와 JSON 스키마에 같은 조건(문자열, 한 글자 이상)으로 넣었어요.
  - 열마다 같은 묶음 카드를 맨 위 멤버 자리에 이어 붙이고 나머지 카드는 elk 순서를 지키며 아래로 밀어요. 묶음 앞뒤로 테두리 여백과 라벨 줄만큼 더 띄워요.
  - 카드 하나짜리 묶음도 테두리와 라벨을 그려요. 열마다는 한 장짜리 테두리가 생기는데 묶음 전체가 한 장일 때만 빠져서 규칙이 엇갈렸어요.
  - `group`이 없으면 새 함수를 부르지 않아서 레이아웃과 HTML 바이트가 예전과 같아요.

### Fixed

- **제품 띠로 나뉜 그림에서 묶음 테두리가 틀어지던 걸 고쳤어요(#104).** 열을 `PIN_GAP`으로 다시 쌓으면서 묶음 여백이 사라지고 띠를 넘는 테두리가 다른 띠 카드까지 감쌌어요. 열 쌓기를 `stackRuns` 하나로 모아 두 곳이 같이 쓰고 테두리는 (묶음, 열, 띠)마다 따로 내요.
- **긴 묶음 라벨이 테두리 밖으로 넘치던 걸 고쳤어요(#104).** 라벨을 테두리 폭에 맞춰 자르고 전체 값은 `title`에 남겨요. 라벨 단 테두리는 카드의 `data-frame` 대상에서 빼서 노드 id와 겹쳐도 섞이지 않아요.
- **훅 런처 테스트가 macOS Node 22에서 간헐적으로 실패하던 걸 고쳤어요(#103).** 훅이 stdin을 읽기 전에 끝나면 `child.stdin` 쓰기가 EPIPE로 실패하는데 error 핸들러가 없어서 vitest가 unhandled error 1건을 집계하고 exit 1로 끝났어요. 테스트 코드만 바뀌었고 제품 동작은 그대로예요.

### 검증 범위

- #103은 해당 테스트 파일을 6회 반복해서 44 tests 통과에 Errors 0을 확인했고 PR CI 4개 잡이 모두 통과했어요.

### 남긴 것

- #103의 핸들러는 EPIPE 외의 stdin 에러도 그냥 넘겨요. 테스트 용도라 에러 코드를 좁히지 않았어요. 재현이 간헐적이라 6회 통과가 완전한 증명은 아니어서 main CI를 몇 차례 지켜볼 거예요.

## [0.118.1] - 2026-11-02

### Changed

- **digest와 lens 뷰어의 왼쪽 영상을 키웠어요(#102).** 사이드 폭 상한이 420px라 영상이 16:9로 236px 높이밖에 안 나와서 스크립트와 나란히 보기에 작았어요. 고정 420px를 화면 폭 40%로 바꾸고 상한을 580px로 올렸어요.
  - 1280px에서 512px, 1440px에서 576px가 돼서 영상 폭이 22~37% 커져요. 본문 열은 1280px에서 664px, 1440px에서 680px예요.
  - 420px 하한은 901~1049px 구간에서 예전보다 좁아지지 않게 폭 항에만 걸었어요.
  - 영상 폭이 (100vh - 300px) \* 16/9를 넘지 않게 해서 낮고 넓은 창에서도 스크립트 영역이 약 256px 밑으로 눌리지 않아요.
  - 영상이 없는 lens 문서형 뷰어와 팟캐스트 뷰어는 데스크톱에서 예전처럼 420px예요. 팟캐스트에는 `is-audio` 표지를 붙여 문서형과 같은 규칙을 받게 했어요.
  - 900px 이하 접힘과 플로팅 미니 플레이어(`--float-w`)는 그대로예요.

### 검증 범위

- 로컬 리뷰를 5라운드 돌렸어요. 문서형과 팟캐스트가 창 높이에 따라 좁아지는 문제가 라운드 중에 나와서 각각 420px 고정으로 고쳤고 마지막 라운드는 리뷰어 5종이 이슈 없이 승인했어요.
- 1280x720, 1440x900, 800x900에서 영상과 스크립트 영역 크기를 쟀어요. 1280x720은 영상 512x288에 스크립트 388px예요.

### 남긴 것

- 일기 테마의 자막과 스크린샷 2열(`has-shots`)은 글 폭이 640px 밑이라 데스크톱 전 구간에서 1열로 접혀요. 이전에는 화면 1293px 이상에서 2열이었어요. 영상 크기를 우선해서 받아들였어요.
- 창 높이가 약 536px 밑이면 높이 항이 영상 폭을 먼저 줄여요. 500px 창에서는 사이드가 355px, 영상 높이가 200px예요.
- 플로팅 모드와 오디오, 로컬 영상 렌더, 실제 lens 문서형과 팟캐스트 뷰어 화면은 브라우저로 확인하지 못했어요.

## [0.118.0] - 2026-11-02

### Added

- **digest 뷰어에 순차 등장 모션과 형광펜을 더했어요(#101).** 카카오 if(kakao)26 요약 영상처럼 한 화면에 메시지 하나를 올리고 키워드를 칠하며 도식을 순서대로 띄우고 싶었어요. 글과 논문, 웹, 팟캐스트 리포트에도 같은 표현이 나와요.
  - 카드가 화면에 35% 보이면 한 번 재생해요. 문장과 형광펜과 도식 순서로 나오고 노드 간격은 약 0.28초, 선 그리기는 0.55초예요. 도식이 있는 카드에는 다시 재생 버튼이 붙어요.
  - 모션은 CSS `animation-delay`로만 짰어요. `setInterval`과 무한 반복이 없어서 나중에 영상으로 렌더할 때 시간 함수로 옮길 수 있어요.
  - 스크립트가 없거나 `prefers-reduced-motion`이면 시작 상태 규칙이 걸리지 않아 최종 상태가 그대로 보여요.
  - 요약 문장의 `**굵게**`는 CSS만으로 형광펜 칠하기가 돼요. 스키마는 안 바뀌었어요. 다이어리 테마에서는 요약 문장과 도입과 리드의 굵은 글씨에만 칠해요.
- **도식 종류 세 개를 더했어요. 여덟 종류가 열한 종류가 됐어요.**
  - `hub`는 중심 하나에서 방사형으로 퍼져요. 위성 노드는 둘에서 여덟 개까지 받고 focus 노드 하나만 강조해요. 스키마 1.6.0이에요.
  - `stat`은 큰 숫자 하나와 설명을 내세워요. 값은 글자 그대로 그리고 세어 올리지 않아요. 출처가 없으면 `DIAGRAM_STAT_NO_CITE` 경고가 나요. 스키마 1.6.0이에요.
  - `pickGrid`는 후보 4~16칸에서 고른 칸을 보여 줘요. 열 수는 칸 수로 정해요. 고른 칸이 없거나 전부이면 막고 절반을 넘으면 경고해요. 마크다운에는 "(선택됨)"으로 적어요. 스키마 1.7.0이에요.
  - 모델은 구조만 넘기고 SVG는 렌더러가 그려요. 이 원칙은 그대로예요.
  - `video-digest` 스킬의 시각 유형 선택표와 `video-summarizer`, `lens-reader` 에이전트 문서에 세 종류를 반영했어요.

### 검증 범위

- 로컬 리뷰를 3라운드 돌렸어요. 첫 라운드에서 다이어리 형광펜의 특이도, stat 길이 경고의 기준, 모션 간격 값의 출처, hub 안내와 안내 문구의 어긋남까지 다섯 가지가 걸려서 모두 고쳤어요. 마지막 라운드는 리뷰어 여섯이 모두 승인했고 이슈가 없었어요.
- 크롬에서 hub, stat, flow, pickGrid 섹션으로 등장 순서와 다시 재생, 스크립트 없는 상태를 확인했어요. `prefers-reduced-motion`은 에뮬레이션이 막혀서 CSS를 읽어 확인했어요.

### 남긴 것

- `tree` 도식에는 아직 모션이 없어요.
- 스크립트가 돌기 전에 첫 화면이 최종 상태로 잠깐 보였다가 시작 상태로 바뀔 수 있어요.
- `DIAGRAM_STAT_NO_CITE`는 error가 아니라 warning이에요. 출처 없는 요약도 렌더되는 쪽을 택했어요.
- `svg.ts`의 SEQ_TAG 후처리는 그대로 뒀어요. 간격 값의 출처만 통일했고 후처리를 없애는 건 범위 밖이었어요.
- hyperframes로 mp4를 뽑는 시험은 했지만 레포에는 안 넣었어요. SVG 안쪽 CSS 모션은 장면 시작 시각만 `animation-delay`에 더하면 시킹이 됐어요. HTML 요소의 CSS 애니메이션은 delay가 0보다 크면 시킹이 안 돼서 GSAP로 옮겨야 해요.

## [0.117.0] - 2026-11-02

### Added

- **peer 데몬을 세션과 떨어진 프로세스로 띄우는 `gestalt peer daemon --detach`를 더했어요(#100).** Bash 도구로 그냥 띄우면 세션과 같이 죽어서 데몬은 늘 다른 터미널에서 띄워야 했어요.
  - 같은 Node와 실행 인자로 새 프로세스 세션에 띄우고 소켓이 답하면 pid와 로그 경로를 알려 줘요. 이미 떠 있으면 새로 안 띄우고 `already`로 알려요. 동시에 두 번 불러도 잠금이 하나라 데몬은 하나만 남아요.
  - 시한(기본 10초) 안에 안 뜨면 띄운 자식을 끄고 로그 끝 20줄을 보여 줘요.
  - 로그는 `daemon.log`(0600)에 쌓이고 1MB를 넘으면 `.1`로 복사한 뒤 비워요. 두 파일 다 심링크를 따라가지 않아요.
  - Windows에서는 지원하지 않는다고 실패해요.
- **`gestalt peer daemon --stop`을 더했어요.** 소켓이 답한 데몬 pid와 잠금 파일 pid가 같을 때만 SIGTERM을 보내요. 안 떠 있으면 0으로 끝나요.
- **`/gestalt:share`가 데몬을 띄워요.** `open`을 쳤는데 데몬이 없으면 한 번 묻고 `--detach`로 띄운 뒤 다시 열어요. 데몬이 뜨면 팀원 목록에 온라인으로 보여서 묻지 않고 띄우지는 않아요.
  - `daemon start`, `daemon stop`, `daemon status` action이 생겼어요.
  - `stop`, `list`, `approve`, `deny`, `kick`에서는 띄울지 묻지 않아요. 공유는 데몬 메모리에만 있어서 새로 띄운 데몬에는 다룰 공유가 없어요.

### Changed

- `ges_peer`는 데몬이 없을 때도 데몬을 띄우지 않아요. 실패 문구에 그 사실과 `/gestalt:share daemon start`만 싣고 셸 명령은 안 실어요.
- CLI의 데몬 없음 안내를 명령마다 나눴어요. 공유를 다루는 명령은 열린 공유가 없다고만 하고 나머지 명령만 `--detach`로 띄우라고 안내해요.

### 검증 범위

- 로컬 리뷰를 3라운드 돌렸고 이슈가 16건에서 4건, 1건으로 줄었어요. 데몬 없음 문구가 띄우라는 말과 띄우지 않는다는 말을 한 응답에 같이 싣던 것, 로그 회전의 심링크, `--stop` 경합이 걸렸어요.
- Claude Code 세션 안 Bash로 `--detach`를 띄워서 다음 도구 호출에서도 데몬이 살아 있는 걸 확인했어요. 부모가 launchd(PPID 1)로 바뀌고 데몬이 자기 세션의 리더였어요.

### 남긴 것

- Claude Code 세션을 끝낸 뒤에도 데몬이 남는지와 Codex 샌드박스에서 남는지는 아직 확인하지 못했어요.
- `--inspect-port 9229`처럼 값이 따로 붙는 Node 옵션은 옵션만 걸러져서 데몬이 뜨다가 실패할 수 있어요. 조용히 넘어가지 않고 실패로 알려요.
- 로그인할 때 데몬을 띄우는 launchd, systemd 설치는 이번에 안 넣었어요.

## [0.116.0] - 2026-11-02

### Added

- **뷰어 버튼이 serve를 띄운 세션에 요청을 바로 넣게 했어요(#99).** 쉽게 보기와 더 만들기 버튼을 누르면 명령을 복사해 붙여 넣던 걸 serve가 세션 인박스에 대신 써요.
  - 서버는 `POST /__request`에서 Origin과 기동 때 만든 토큰을 확인하고 정해 둔 동작만 받아요. 세션에 들어가는 글은 검증한 값으로 서버가 다시 만들고 자유 입력 칸은 없어요.
  - 세션 찾기는 `CLAUDE_PID`를 먼저 보고 없으면 부모 pid를 8대까지 따라 올라가요. 찾은 pid만 기억하고 세션 파일은 요청마다 다시 읽어서 `/clear` 뒤에도 따라가요.
  - 세션을 못 찾거나 요청이 실패하면 예전처럼 명령을 복사해요.
- **요청한 리포트가 만들어지면 새로고침 없이 그 자리만 바꿔 끼워요.** 뷰어가 ETag가 바뀌는지 보다가 새 페이지를 받아 새 탭과 바뀐 리포트 묶음만 옮겨 와요. 보던 탭과 스크롤은 그대로 남아요.
  - 만드는 동안 템플릿은 탭 줄에 빈 탭이 서고 쉬운 리포트는 칩이 붙어요. 넣은 요청은 sessionStorage에 둬서 새로고침해도 이어서 기다리고 30분이 지나면 버려요.
- **`digest serve`에 `--allow-host`를 더했어요.** 테일스케일 serve처럼 앞단 프록시 이름으로 들어오면 Host 검사에서 403이 났어요. 넘긴 이름만 더 받고 넘기지 않으면 예전처럼 127.0.0.1과 localhost만 받아요.
- **렌즈 스킬이 `difficulty`와 `templates`를 받아요.** 쉬운 리포트와 확장 리포트를 만들 수 있고 뷰어 버튼으로 들어온 요청이면 serve를 새로 띄우지 않아요.

### Fixed

- 글 자료(PDF, 웹, 팟캐스트) 마크다운의 목차와 뺀 구간이 전부 `0:00`으로 찍히던 걸 쪽이나 문단 번호로 바꿨어요.
- 글 자료 도식 노드를 눌러도 갈 곳이 없던 걸 고쳤어요. 이제 원문 창이 그 쪽과 문단을 열어요.

### 검증 범위

- 로컬 리뷰를 3라운드 돌렸고 이슈가 14건에서 3건, 0건으로 줄었어요. 속도 제한이 잘못 온 요청까지 세던 것과 부분 갱신이 예외로 멈추던 것, 스크린리더 안내와 포커스가 빠진 자리가 걸렸어요.
- 머지 전에 `pnpm gate`를 통과했고 헤드리스 Chrome으로 부분 갱신 뒤 스크롤이 남는지 확인했어요.

### 남긴 것

- 인박스로 들어간 글을 Claude Code가 어떻게 다루는지(승인 창이 뜨는지, 쉬던 세션이 새 턴을 여는지)는 아직 실제 세션에서 확인하지 못했어요. 문서에도 그렇게 적어 뒀어요.

## [0.115.0] - 2026-11-01

### Added

- **보는 쪽 에이전트가 `ges_peer send`로 주인 세션에 묻게 했어요(#97).** 메시지는 `origin="agent"`로 들어가고 답은 다음 `peek`의 `replies`로 받아요.
  - 보는 쪽 상한은 공유마다 10분에 4건이고 사람 몫과 따로 세요. 에이전트 몫은 사람 몫을 차감한 뒤에 차감해서 막힌 시도가 몫을 쓰지 않아요.
  - 주인 데몬은 `watch_ok`에 `agentPeek`을 실어 보는 쪽이 답을 `peek`으로 볼 수 있는지 알려 줘요.
- **`ges_peer`에 `status`와 `list`를 더했어요.** 둘 다 읽기만 해요. 원격에서 온 글자는 `plainLabel`을 거치고 링크와 뷰어 주소는 응답에 안 실어요. `list`는 남의 공유 목록을 새 요청 없이 알 길이 없어서 이 머신이 보는 공유로 좁혔어요.
- **세션 안에서 부르는 `/gestalt:share` 스킬을 넣었어요.** 공유를 열고 닫거나 사람을 받고 끊는 일을 `gestalt peer …` CLI로 해요.
  - 이 action들은 MCP에 일부러 안 넣었어요. 팀원 메시지나 도구 출력에 심긴 지시가 모델 판단을 끌고 가서 누가 대화를 보는지 바꾸면 안 되니까요.
  - 스킬은 `disable-model-invocation`과 Codex의 `allow_implicit_invocation: false`로 모델이 스스로 못 불러요.
  - CLI에 `--here`를 붙였어요. Bash 도구가 물려준 `CLAUDE_PID`와 `CLAUDE_CODE_SESSION_ID`로 지금 세션을 찾아요. 통제 IPC도 공유 여럿을 받게 넓혔어요.

### Fixed

- 에이전트 세션의 Bash가 친 `gestalt peer send`가 에이전트 상한을 안 타던 걸 고쳤어요. 환경 변수가 있으면 에이전트 메시지로 보내요. 환경에 따라 사람 메시지로 보일 수 있다는 점은 스킬 문서에 적었어요.
- `--here`의 세션 찾기는 세션 파일의 pid가 `CLAUDE_PID`와 같고 살아 있을 때만 믿어요. `unshare --here`는 못 닫은 공유를 모아 알려 줘요.
- 통제 IPC는 배열이 아닌 `shares`를 거절하고 MCP 오류 글자는 한 줄 라벨로 정리해요.

### 검증 범위

- 로컬 리뷰 1라운드를 돌려 위 Fixed 항목을 반영했어요. 머지 전에 `pnpm gate`(352개 파일, 6704개 테스트 통과)와 CI 4개(ubuntu와 macOS, Node 22와 24)를 통과했어요.

### 남긴 것

- 팀이 없는 상태에서 `peer share`를 열면 로컬 뷰어 주소만 나오고 팀원용 `gestalt://` 링크가 없다는 안내는 아직 출력에 안 넣었어요. 팀원이 못 여는 주소를 링크로 오해하기 쉬워서 다음에 손볼 만해요.

## [0.114.0] - 2026-10-31

### Added

- **humanize 룰북에 읽기 어려운 LLM 문장 패턴 셋을 새로 넣었어요(#98).** 문법은 맞는데 사람이 한 번에 못 읽는 문장을 윤문에서 풀게 하려고요.
  - H-5 연결어 생략은 "캐시를 껐다. 응답이 느려졌다."처럼 원인이나 반전, 예시 관계가 있는데 연결어 없이 나열한 문장을 봐요. 관계에 맞는 연결어미나 접속사를 넣게 해요.
  - D-10 사물의 지나친 의인화는 "함수가 에러를 삼켜버린다"처럼 코드나 사물에 생물의 몸짓 동사를 붙인 문장을 봐요. 업계에서 굳은 말이어도 대상이고 "프로세스가 죽었다"처럼 운영체제나 명세가 정한 상태 이름만 예외예요.
  - E-9 짝이 되는 말 띄워놓기는 주어와 서술어 사이에 절이 둘 이상 끼거나 15어절을 넘는 문장을 봐요. 끼어든 절을 빼거나 문장을 나누게 해요.
  - 셋 다 대화와 리뷰 말투에서는 S1이고 출력 스타일의 금지 목록에도 실었어요. D-10은 자가점검 게이트의 의인화 주어 항목에 D-5와 같이 묶였어요.

### Changed

- H-1(문두 접속사 남발) 처방을 "대량 제거"에서 "반복분만 빼고 원인, 반전, 예시로 이어지는 연결어는 남긴다"로 바꿨어요. H-5와 방향이 반대라서 그대로 두면 같은 글에서 두 처방이 부딪쳐요. 출력 스타일에서 처방이 앞부분만 잘려 실리지 않게 HOIST에 그 문장을 올렸어요.
- F-6(복합명사 압축)은 명사를 조사나 동사 없이 3개 이상 이어 붙인 경우로 기준을 좁혔어요. "공포 영화 배경음악 생성기" 예시와 처방을 넣었고 "배경음악"처럼 두 개짜리 굳은 합성어는 대상에서 뺐어요.

### 남긴 것

- H-5, D-10, E-9, F-6에는 정규식 탐지기를 안 넣었어요. 없는 걸 찾아야 하거나 문장 구조를 봐야 하거나 예외가 문맥에 달려 있어서 잘못 걸리는 문장이 많을 것 같았어요. 그래서 `humanize-scan`에는 안 걸리고 윤문 에이전트와 출력 스타일 게이트로만 걸려요.

## [0.113.0] - 2026-10-30

### Added

- **`gestalt peer share --agent-peek`으로 연 공유에서는 보는 쪽 에이전트가 `ges_peer`의 `peek`으로 주인 세션 요약을 받아요.** `docs/proposals/peer-network.md` 단계 표의 마지막인 PR 6이에요(#96). 대화 전체를 넘기면 토큰이 쌓이고 남의 도구 출력에 든 지시문이 내 에이전트에 먹혀서 주인이 허락한 요약과 사람이 고른 발췌 두 길만 열었어요.
  - 기본은 꺼짐이에요. 꺼진 공유는 `peek_off`로 거절하고 `peer shares`에 켜짐 여부와 최근 가져간 사람을 보여요. Codex 공유도 같은 규칙으로 켜요.
  - 요약은 최근 프롬프트 5개와 답 5개, 고친 파일 20개, 할 일 20개를 담고 전체가 8KB 안이에요. `<`를 `<`로 적은 JSON이라 본문에 `<`가 안 남고 `</peer-peek>`를 흉내 낼 수 없어요. 상한에 밀려 빠진 게 있으면 `truncated`, `since` 뒤 구간을 주인 데몬이 이미 버렸으면 `gap`을 켜요.
  - 주인 데몬은 뷰어로 내보낸 이벤트에서만 요약을 다시 추려요. 도구 결과와 Bash 명령은 읽지 않고 도구 입력은 `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `TodoWrite`, Codex `apply_patch`일 때만 열어요.
  - 주인 쪽은 링크 공유 키 증명과 재전송, 승인과 kick 기록, `--agent-peek`, 횟수(`공유|기기`마다 10분 36번)를 차례로 봐요. 요약을 가져가면 주인 세션의 보는 중 표시 훅에 "alice 님의 에이전트가 이 세션의 요약을 가져갔다" 한 줄이 10분 동안 붙어요.
  - 요약을 받은 세션을 그 사람이 공유하면 그 도구 결과는 `--tools` 수준과 상관없이 숨겨요.
- **원격 공유 뷰어에서 줄을 골라 내 세션으로 보낼 수 있어요.** 뷰어는 줄 번호와 펼쳤는지만 보내고 보는 쪽 데몬이 들고 있는 이벤트에서 `<peer-excerpt>` 본문을 다시 만들어 내 세션 인박스에 넣어요. 접힌 도구는 이름만 들어가고 32KB를 넘으면 뷰어와 데몬 둘 다 막아요. 주인 세션에는 아무것도 안 가요.

### Changed

- 메시지와 답의 인박스 넣기 흐름을 `insertInbound` 하나로 합쳤고 질문과 답 로직은 `src/peer/questions.ts`의 `QuestionDesk`로 옮겼어요. 옮기면서 답 감사 기록이 실패하면 질문을 다시 여는 순서도 고쳤어요.
- Codex rollout을 연/월/일 디렉토리 최신순으로 찾아요. 숫자가 아닌 디렉토리가 있을 때만 전체를 훑어요.

### 검증 범위

- 로컬 PR에서 다섯 라운드를 돌았어요. 이슈는 28건(high 8)에서 6건, 5건, 4건으로 줄었고 5라운드에서 새 이슈 없이 승인됐어요. 3~4라운드는 할 일 칸의 `truncated`가 빠진 자리와 건너뛰기 테스트가 실제 분기를 안 타던 자리였어요.

### 남긴 것

- `ges_peer`에는 `ask_user`와 `peek`만 있어요. `share`, `list`, `send`, `inbox`, `status`와 `/gestalt:share`는 아직 없어서 보는 쪽 에이전트가 주인 세션에 묻는 길도 막혀 있어요.
- 이전 버전 주인 데몬은 `peek`을 모르는 종류로 버려요. 보는 쪽은 10초 뒤 "요약을 모르는 이전 버전일 수 있어요"로 실패해요.
- `peer-peek share=` 글자가 든 도구 결과는 무엇이든 숨겨서 peer 문서나 소스를 읽은 결과도 내 공유 뷰어에서 숨겨져요. 이스케이프된 틀까지 잡으려고 넓게 잡았어요.
- 발췌는 인박스 소켓에 쓰기까지만 확인해요. 할 일은 `TodoWrite`만 봐서 Codex 공유는 할 일 칸이 비어요.

## [0.112.0] - 2026-10-30

### Added

- **`peer send`나 뷰어 입력창으로 원격 공유의 주인 세션에 메시지를 넣을 수 있어요.** 공유를 보는 팀원이 주인 세션에 한마디 건네는 길이고 `docs/proposals/peer-network.md` 단계 표의 PR 3이에요(#90). 주인 데몬이 주인 세션의 인박스 소켓(`messagingSocketPath`)에 한 줄을 써요. 데몬은 세션의 자식이 아니고 세션 토큰도 보내지 않아서 Claude Code가 다른 세션이 보낸 것으로 다루고 `crossSessionInbound`를 그대로 적용해요.
  - 본문은 NFKC로 바꾼 뒤 보이지 않는 글자와 제어 문자를 지워요. `peer-message`와 `system-reminder` 틀을 여닫는 꼴의 `<`는 `&lt;`로 바꿔요. 길이는 16KB까지고 보낸 사람마다 10분에 12건으로 막아요.
  - 상태는 보냄, 주인 데몬이 받음, 주인 세션에 넣음, 들어감, 거절로 나뉘어요. 인박스 소켓은 답을 주지 않아서 들어감은 주인 대화 기록의 `queue-operation`과 `attachment` 줄에서 메시지 id를 찾아 판정해요. 들어간 메시지는 `peer_message` 이벤트로 대화 흐름에 끼워 모든 뷰어가 봐요.
  - 주인 데몬이 오프라인이면 릴레이가 봉인된 메시지를 메모리에 7일까지 들고 있다가 데몬이 붙을 때 넘겨요. 메시지 증명에 본문까지 넣어서 릴레이가 내용을 못 바꾸고 주인 데몬은 같은 메시지 id를 한 번만 넣어요.
  - 감사 로그에 `message_receive`, `message_insert`, `message_deliver`, `message_reject`를 남기고 본문은 남기지 않아요.
- **`peer share --no-messages`로 공유마다 메시지를 끌 수 있어요.** 끈 공유는 `messages_off`로 거절하고 보는 쪽 입력창도 안 떠요. 기본값은 설계대로 켜 둬요. `--transcript`로 연 공유는 인박스 소켓을 찾을 세션 id가 없어서 메시지를 받지 못한다고 알려요.
- **주인이 받아 주기 전에는 처음 붙는 팀원이 대화를 받지 못해요.** 0.110.0의 남긴 것이었던 첫 접속 승인이에요(#92). 주인 데몬은 증명을 확인한 뒤 승인 대기에 올리고 `watch_wait`로 답해요. salt와 공유 세션 키는 받아 준 뒤에야 정해요. 받아 준 기기는 공유가 열린 동안 메모리에만 기억해요.
  - 기본은 물어보기예요. `peer config --first-watch team`이면 명단의 팀원을 바로 받아요.
  - 팀 설정으로 붙은 사람도 `ask`로 조이면 승인을 거두고 다시 대기에 올려요.
  - 승인을 기다리던 보기를 그만두면 보는 쪽 데몬이 `watch_cancel`로 주인 쪽 대기를 치워요. 취소와 승인이 엇갈려 열린 구독은 `unwatch`로 돌려보내요.
  - 보는 쪽은 답이 없거나 다시 청하면 되는 거절을 받으면 간격을 늘려 가며 다시 청해요. 횟수는 `watch_ok`로 구독이 열릴 때만 지우고 6번에서 멈춰요.
- **`peer kick`으로 보는 사람을 공유에서 내보낼 수 있어요.** 그 사람 기기의 구독을 끝내고 그 구독 몫의 세션 키를 지워요. 공유가 열린 동안은 다시 붙지 못해요. 메시지는 링크 증명으로 받으므로 끊거나 거절한 사람과 아직 안 받아 준 사람의 메시지는 `kicked`, `denied`, `not_approved`로 거절해요. 명단에서 빠진 기기의 승인은 지우고 막은 목록은 공유가 닫힐 때까지 둬요.
- **누가 내 세션을 보고 있는지 프롬프트마다 한 줄로 알려 줘요.** 보는 사람이 있으면 주인 데몬이 `watching/<세션 id>`에 상태 파일을 쓰고 `UserPromptSubmit` 훅(`scripts/peer-watching-hook.sh`)이 그 파일만 읽어 한 줄을 붙여요. 훅은 bash와 cat, ps로만 돌고 공유가 없으면 Node를 띄우지 않아요. 보는 쪽 뷰어와 CLI는 승인 대기, 거절, 끊김, 시한 지남을 나눠 보여 줘요.
  - 상태 파일에 데몬 시작 시각을 넣어서 죽은 데몬의 pid를 다른 프로세스가 받아도 믿지 않아요.
  - 승인 대기 안내는 1분 뒤 짧은 한 줄로 줄어요.
- **주인 세션 모델이 `ges_peer`의 `ask_user`로 공유를 보는 팀원에게 물을 수 있어요.** 팀원이 뷰어에서 단 답은 그 기기의 Ed25519 키로 서명해 받아요(#93). 주인 데몬은 명단과 승인, kick 기록, 질문 id, 보낸 자리, 서명, 시각을 확인한 답만 `<peer-answer … verified>` 틀로 인박스 소켓에 넣어요. 설계는 `docs/proposals/peer-network.md`의 "ask_user 서명 답" 절에 적었어요.
  - 답은 질문 하나에 하나만 받아요. `--no-messages` 공유에서는 질문을 못 내요.
  - 질문은 2KB를 넘으면 자르지 않고 거절해요. 보이지 않는 글자를 먼저 지우고 가려서 토큰 사이에 폭 없는 공백을 끼워도 가려져요.
  - 답은 서명을 검증하기 전에 본문과 서명 길이부터 봐요. 같은 질문 자리로 넣기를 시도하는 수는 10분에 36번으로 막고 보는 쪽은 주인 기기마다 받는 새 질문 수에 상한을 둬요.
  - 도구는 `ask_user` action 하나로만 만들었어요. Bash로 치는 `gestalt peer ask`는 만들지 않아서 모델이 공유 통제 명령을 치는 길을 넓히지 않았어요.
- **`gestalt peer share --codex <thread id 또는 rollout 경로>`로 Codex 세션을 읽기만 하는 공유로 열 수 있어요.** codex-cli 0.147.0의 rollout jsonl에서 확인한 줄 종류로 허용 목록을 잡았어요. 시스템 프롬프트, `AGENTS.md`, 환경 정보, 추론은 보내지 않아요. Codex 공유는 메시지와 답을 `messages_off`로 거절해요. 쓰는 법은 `docs/peer.md`에 적었어요.
- **읽기 렌즈가 방향 주장과 표 부호가 어긋난 자리도 의심 표시로 짚어요.** FlavorDiffusion 표 4에서 노드 50개는 CSP를 켜면 NMI가 0.3236에서 0.2862로 떨어지는데 본문은 CSP가 임베딩을 크게 개선한다고 써요. 문장 쪽이 숫자가 아니라 "개선한다"라는 방향이라 숫자끼리 견주던 기준으로는 못 잡았어요. 의심 표시에 `direction: { from, to, claim, better }`를 선택 칸으로 더했어요.
  - 모델은 두 칸 자리와 본문이 말하는 성능 방향(`claim`), 지표가 좋아지는 쪽(`better`)만 적고 부호는 lint가 두 칸 값으로 계산해요. "계산한 숫자는 받지 않는다"는 원칙은 그대로예요.
  - 표가 주장대로 움직였으면 `DOUBT_DIRECTION_AGREES`로 막아요. 숫자 하나만 든 칸이 아니면 `DOUBT_DIRECTION_NOT_NUMERIC`, 다른 표끼리는 `DOUBT_DIRECTION_TABLE_MISMATCH`, 칸 경계를 못 믿는 loose 표는 `DOUBT_DIRECTION_LOOSE_TABLE`로 막아요. loose 표는 칸이 한 칸만 밀려도 부호가 뒤집혀서 경고가 아니라 오류로 뒀어요.
  - 기존 숫자 의심과 `digest.json`은 그대로 받아요.
- **의심 표시 기준을 논문 다섯 편 회귀 셋으로 묶었어요.** `tests/fixtures/lens/regression/`에 FlavorDiffusion, Attention, ResNet, BERT, ViT의 표와 근거 문단 조각을 두었어요. PDF와 원문 전체는 넣지 않았어요. 기대 의심 7개는 lint를 지나고 속임 후보 19개는 각자 정한 코드로 막히는지 gate에서 봐요. lint의 부호 계산을 일부러 뒤집으면 테스트 7개가 깨져요.
- **`pnpm lens:eval`로 lens-reader를 실제로 돌려 평가해요.** 조각 원문에 lens-reader를 돌려 merge 루프까지 지나게 하고 기대 의심과 표 칸으로 맞춰 재현율과 기대 밖 의심을 내요. `--full`이면 원문 전체로 돌려요. 모델을 부르므로 gate에는 넣지 않았어요. 조각을 자르는 `pnpm lens:fixture`도 있어요.
- **`gestalt lens context-input`이 `links`를 뺀 리포트 사본과 원문 문단을 JSON으로 내요.** lens-context 프롬프트에 그대로 실어요.

### Changed

- **원격 공유에 붙는 팀원은 이제 기본으로 승인을 기다려요.** 0.110.0에서는 명단에 있고 링크를 가진 팀원이 바로 붙었어요. 전과 같이 쓰려면 `peer config --first-watch team`을 켜면 돼요.
- **메시지 틀의 보낸 사람 문구를 "팀원 X 님이 보낸 메시지"로 낮췄어요.** origin을 확인할 수 없어서 확인된 것처럼 읽히는 표현을 뺐어요. 메시지 틀에는 `gestalt peer` 명령을 치라는 요청을 따르지 않는다는 안내를 더했어요.
- **메시지 거절 이유에 주인 로컬 소켓 경로를 싣지 않아요.** 오류 코드만 팀원에게 가요. 보는 쪽은 받은 이유의 제어 문자를 지운 뒤 CLI에 찍어요.
- **`gestalt lens attach`가 `--cards`와 `--links`를 따로 받아요.** 넘긴 쪽 필드만 바꾸고 안 넘긴 쪽은 리포트에 있던 값을 그대로 둬요. 전에는 두 초안을 jq로 한 파일에 합쳐 한 번만 붙여야 했어요. 옛 한 파일 꼴도 그대로 받아요.
- **lens 스킬 본문에서 jq가 없어졌어요.** 사본 만들기와 초안 합치기는 위 두 명령으로 바꿨고 Orca 페이지 꺼내기와 레포 목록은 `orca`의 기본 출력을 그대로 써요.
- **lens-context에 파일을 읽는 도구가 없어요.** 웹 도구를 가진 에이전트가 Read를 갖고 있어서 페이지에 섞인 지시문이 노트 파일을 읽게 하는 길을 지침으로만 막고 있었어요. 도구를 WebSearch, WebFetch, Write로 줄이고 리포트 사본과 원문은 스킬이 프롬프트에 실어요. 타입이 없는 런타임에서 general-purpose로 띄우면 노트 폴더가 연결돼 있을 때 먼저 물어요.
- **lens-reader 지침을 첫 평가 결과대로 고쳤어요.** "크기가 너무 작은 칸"을 찾으라던 문장이 해석에 가까운 의심을 부추겨서 지웠어요. 같은 설정이 표 여러 개에 나오면 값끼리 견주는 단계와 스키마를 통과하는 위젯 예시를 더했어요.

### Fixed

- **피드 오디오를 검사한 IP로만 받아요.** 사설 주소를 검사한 뒤 fetch가 DNS를 다시 풀어서 그 사이에 답이 바뀌면(DNS rebinding) 검사를 지나갔어요. 검사한 IP로 `node:http`와 `node:https` 연결을 고정하고 Host 헤더와 TLS SNI는 원래 호스트 이름으로 둬요. 리다이렉트 홉마다 다시 검사하고 첫 주소로 연결이 안 되면 다음 주소로 넘어가요.
- **PDF 제목을 첫 쪽에서 글자가 가장 큰 줄로 잡아요.** 메타데이터 제목이 없는 arXiv 논문에서 Attention은 제목 위 저작권 안내문이, ViT는 작은 대문자 제목이 조각나 "A"가 제목이 됐어요. 본문에 `41 . 0`처럼 띄어 뽑힌 소수점도 붙여요.
- **모델 이름 속 숫자를 원문 숫자로 세지 않아요.** `ResNet-34`, `ViT-L/16`을 옮긴 한계 줄이 근거에 없는 숫자로 막혔어요.
- **`99.68 ± 0.02` 같은 칸의 숫자도 숫자 의심의 근거로 쳐요.** lens-reader가 ViT Flowers-102 의심을 달려다 이 칸 때문에 막혀 포기했어요. 방향 의심은 여전히 이런 칸을 받지 않아요.
- **ffmpeg 9에서도 영상 요약의 OCR 장면 추출이 돌아요.** 옛 ffmpeg까지 받으려고 `-vsync vfr`을 썼는데 ffmpeg 9.0에서 이 옵션이 없어져서 추출이 바로 실패했어요. 이제 `-fps_mode vfr`로 먼저 돌리고 그 옵션을 모르는 ffmpeg 5.1 미만만 `-vsync`로 다시 돌려요. 배포 전 검증에서 이 머신의 ffmpeg가 9.0.2로 바뀌면서 드러났어요.
- **git 2.28 미만에서도 테스트와 문서 신선도 검사가 돌아요.** `git init -b`를 `init` 뒤 `symbolic-ref`로, `git log --format=%cs`를 `%cd --date=short`로 바꿨어요. 출력은 같아요.

### 검증 범위

- 메시지 PR(#90)은 독립 리뷰에서 나온 결함을 먼저 고친 뒤 로컬 리뷰를 네 라운드 돌렸어요. 코멘트가 20건에서 4건, 3건, 1건으로 줄었고 4라운드에서는 정합 판정이 짚은 두 자리를 더 고쳤어요.
  - 독립 리뷰가 찾은 것은 새 턴을 시작한 메시지의 뒤따르는 `user` 줄이 주인 프롬프트로 뷰어에 나가던 것과 메시지 id 글자만 적어도 보류된 메시지가 들어감으로 바뀌던 것이에요. 오프라인 동안 쌓인 메시지가 수신 한도에 걸려 거절되던 것도 있어요.
  - 1라운드에서는 꼴이 틀린 공유 id가 감사 로그와 `peer messages` 출력으로 흘러 터미널 제어 문자가 찍히던 길을 막았어요. 증명 없는 가짜 id로 중복 기록 칸을 밀어내던 길도 막았어요.
  - 2라운드에서는 한도로 거절한 메시지 id를 `공유|기기`마다 따로 기억해서 릴레이가 창이 지난 뒤 같은 봉인을 다시 보내도 넣지 않게 했어요. 공용 기록에 넣으면 다른 팀원의 기억을 밀어낼 수 있어서 나눴어요.
  - 릴레이 큐 상한(보낸 사람별 144건과 16MB)은 테스트에서만 작게 줄 수 있게 `queueLimits` 선택 필드를 뒀어요.
- 승인과 kick PR(#92)은 로컬 리뷰를 네 라운드 돌렸어요. 1라운드는 승인 대기의 취소와 정리 경로, 2라운드는 재청 횟수를 지우는 위치를 고쳤어요. 거절 답에서 지우던 탓에 1초마다 끝없이 청하던 경로예요. 3라운드에서는 재가입을 같은 팀, 같은 관리자의 초대로 좁혔어요. `removed`는 릴레이가 정하는 값이라 다른 팀으로 옮겨 가는 길까지 열지 않았어요.
  - 거절 기록 상한, 옛 nonce 취소, 빠졌다 다시 들어온 기기의 승인과 막음, 재청 간격을 테스트로 고정했어요. 승인 대기 안내가 줄어드는 시간은 옵션으로 열어 통합 테스트에서 훅 파일이 짧은 한 줄로 바뀌는지 봐요.
- `ask_user` PR(#93)은 로컬 리뷰를 다섯 라운드 돌렸어요. 인박스 소켓에 붙은 뒤 실패한 답과 메시지는 줄이 들어갔을 수 있어서 거절이 아니라 넣음으로 알려요.
  - 답은 그때 질문을 끝내요. 붙기 전에 실패했거나 `deliver`가 던진 경우에만 질문을 다시 열고 보는 쪽 뷰어는 그 질문을 답 입력으로 되돌려요.
  - 붙은 뒤 실패한 `message_insert`와 `answer_insert` 감사 행에는 `maybeWritten`을 남겨서 정상으로 넣은 것과 가를 수 있어요.
  - 리뷰가 짚은 테스트 공백을 채웠어요. 서명 시각 범위, 서명한 본문과 다른 답, 시한 지난 답, 동시에 두 번 답하기, kick된 기기, IPC와 MCP에 답을 서명하는 길이 없는지, 뷰어 답 입력의 Origin과 토큰 검사를 봐요.
  - 뷰어 질문 상자의 답 입력이 `hidden` 속성으로 실제로 숨게 CSS 규칙을 더했어요.
- 읽기 렌즈(#94)는 lens-reader를 sonnet, effort high로 실제로 돌려 평가했어요. 첫 평가는 조각 원문에서 기대 의심 6개 중 5개를 찾았고 기대 밖 의심이 3개, 위젯 형식 오류가 4편이었어요. 지침과 lint를 고친 뒤에는 7개 중 6개를 찾았고 기대 밖 의심과 위젯 형식 오류가 0이 됐어요. 비용은 $5.10에서 $3.04로 내렸어요. 놓친 ViT Flowers-102는 ± 칸 수정 뒤 다시 돌려 찾았어요. 수치는 `docs/proposals/reading-lens.md`의 6차와 6차 후속 절에 적었어요.

### 남긴 것

- Codex 허용 목록 가운데 `function_call`, `local_shell_call`, `function_call_output`은 기록으로 확인하지 못했어요. 바이너리 이름에서 온 것이라고 문서와 픽스처에 밝혀 뒀어요.
- 메시지 상태의 들어감은 주인 대화 기록에서 메시지 id를 찾아 판정해요. `spot()`의 숨기기 범위는 포함 검사 그대로예요. 새 턴 `user` 줄 앞에 무엇이 붙는지 확인하지 못해서 맨 앞만 보면 새는 쪽으로 깨지기 때문이에요.
- 읽기 렌즈에 원문 전체를 주면 첫 merge가 `SECTION_OVERLAP`(대섹션 출처 범위가 겹침)으로 자주 막혀요. 다섯 편 중 넷이 그랬어요. 원문 전체 평가에서 찾은 맞는 어긋남 셋은 조각을 다시 잘라야 기대 의심으로 옮길 수 있어서 남겼어요.
- 해석에 가까운 의심도 숫자를 원문 꼴로 적으면 lint를 지나요. 지침으로 줄였지만 코드로는 못 막아요.
- TLS 이름 검증 테스트에 쓰는 자체 서명 인증서와 키를 `tests/fixtures/lens/tls`에 커밋했어요. 테스트 전용이지만 비밀 탐지 도구가 키 파일을 잡을 수 있어요.

## [0.111.0] - 2026-10-29

### Added

- **읽기 렌즈 리포트와 영상 요약 뷰어가 줄 노트 다이어리처럼 보여요.** 회색 바탕에 파랑 포인트 하나뿐이라 밋밋하다는 의견이 있어서 바꿨어요. 본문을 노트 한 장으로 그리고 제목은 손글씨(Nanum Pen Script), 핵심 한 줄은 포스트잇, 원문 표와 그림, 장면 사진에는 마스킹 테이프를 붙였어요. 포인트색은 청록 잉크예요. 테마 CSS는 `src/digest/theme-diary.ts` 한 곳에 있고 body에 `is-diary`를 붙여 모든 요약에 걸어요.
  - 한눈에 보기는 칸 수가 바뀌면 3+1로 깨지던 격자 대신 라벨과 내용을 줄로 쌓아요. 라벨은 칸마다 펜 색이 달라요(문제 빨강, 방법 파랑, 결과 초록, 한계 주황).
  - 영상 요약의 장면 사진은 테이프 붙인 폴라로이드로, 제목 옆 시각은 작은 칩으로 바꿨어요. 도장은 렌즈면 "읽기 렌즈", 영상이면 "영상 요약"으로 찍혀요.
- **상단 도구 줄에서 자동, 라이트, 다크를 고를 수 있어요.** 고른 값은 localStorage에 기억해요. 첫 화면이 잘못된 테마로 깜빡이지 않게 head에서 저장값을 먼저 붙이는 짧은 스크립트(`THEME_BOOT_JS`)를 두고 그 해시를 뷰어 CSP의 `script-src`에 더했어요. `unsafe-inline`은 여전히 없어요. 다크는 무채색 회색 노트예요.
- **좁은 화면(900px 이하)에서 렌즈의 원문 창이 아래에서 올라오는 시트로 접혀요.** 전에는 쪽 그림이 본문보다 먼저 나와 첫 화면을 다 차지했어요. "원문 보기" 버튼이나 쪽 칩으로 열면 포커스가 닫기 버튼으로 가고 닫기나 Esc로 닫으면 연 자리로 돌아와요. 자바스크립트가 꺼지면 시트를 펼쳐 둬요.
- **`GESTALT_DIGEST_EXTERNAL_FONTS=0`으로 손글씨 글꼴을 끌 수 있어요.** 손글씨 글꼴은 구글 폰트에서 받아서 요약을 열 때마다 밖으로 요청이 나가요. 끄면 렌더가 링크를 빼고 제목이 명조로 보여요. 렌더 시점에 빼는 방식이라 이미 만든 `digest.html`은 다시 렌더해야 해요. 렌더 옵션 `externalFonts`로도 끌 수 있어요.

### Changed

- **뷰어 CSP가 구글 폰트 두 주소를 열어요.** `style-src`에 `https://fonts.googleapis.com`, `font-src`에 `https://fonts.gstatic.com`을 더했어요. 글꼴 스위치를 꺼도 CSP는 그대로 둬서 이미 렌더한 HTML의 링크가 막히지 않아요. 글꼴 파일을 뷰어 폴더에 넣는 방법도 봤지만 한글 글꼴이라 용량이 커서 이번엔 링크로 뒀어요.

### 검증 범위

- 로컬 PR에서 리뷰를 세 라운드 돌렸고 이슈가 13건에서 3건, 0건으로 줄었어요. 리뷰어 여섯이 못 본 회귀를 정합 심급이 하나 찾았어요. 다이어리 CSS가 버튼 배경을 지우면서 "쉽게 보기"를 눌러 둔 상태의 글자가 배경과 같은 색이 되던 거예요.
- 리뷰 반영으로 시트 포커스 이동과 복귀, 시트 Esc를 기존 "Escape 한 번에 하나씩 닫는다" 체인에 합치기, 출처 번호 대비, 도장 문구가 제목 이름에 섞이던 문제, `color-scheme` 누락을 고쳤어요. 테마 저장 키 일치와 글꼴 CSP 출처, noscript 블록, 글꼴 스위치를 테스트로 묶었어요.
- FlavorDiffusion 논문으로 렌즈를 돌려 데스크톱과 모바일, 라이트와 다크를 headless Chrome에서 확인했어요. 시트 포커스는 스크립트로 열고 닫아 확인했어요.

### 남긴 것

- Copilot 리뷰는 받지 못했어요. 요청은 성공으로 끝났는데 리뷰가 붙지 않았고 최근 PR에도 Copilot 리뷰가 없어서 레포나 계정에서 꺼져 있는 것으로 봤어요.
- 영상 요약은 테스트 픽스처로만 봤어요. 실제 영상 프레임과 퀴즈, 회의록 같은 다른 확장 탭, 떠 있는 미니 플레이어 상태는 화면으로 못 봤어요.
- `render-html.ts`의 `bodyClass ? … : ''` 분기는 이제 늘 참이에요. 동작에 영향이 없어서 정리만 남겨 뒀어요.

## [0.110.0] - 2026-10-28

### Added

- **`gestalt peer`로 연 세션 공유를 팀원 머신에서도 볼 수 있어요.** 같은 머신에서만 보던 0.109.0의 다음 단계로, `docs/proposals/peer-network.md`의 PR 2예요. 팀원 머신 하나에 릴레이를 띄우고 관리자가 초대한 팀원이 `peer watch <링크>`로 자기 머신의 로컬 뷰어에서 봐요. 쓰는 법과 동작은 `docs/peer.md`의 "팀원에게 공유하기"에 적었어요. 새 의존성은 없어요.
  - 새 명령은 `init`, `invite`, `join`, `remove`, `members`, `watch`, `watches`, `unwatch`, `relay`예요. 팀에 들었으면 `peer share`가 `gestalt://peer/<릴레이 호스트>/<공유 id>#<공유 키>` 링크를 같이 출력해요.
  - 릴레이는 `gestalt peer relay --team <팀 id> --port <n>`으로 아무 머신에서나 떠요. WebSocket은 Node 내장 `http`의 upgrade 위에 직접 짰어요. Node 22에 서버가 없어서 프레임 해석은 어차피 짜야 했어요.
- **기기 키와 관리자가 서명한 명단으로 누가 붙는지 정해요.** 기기마다 Ed25519 서명 키와 X25519 봉인 키를 만들어 `machine.key`에 만드는 순간부터 0600으로 둬요. 명단은 판(epoch) 번호가 있는 문서이고 데몬과 릴레이 모두 판이 더 높고 지금 명단의 관리자가 서명한 것만 받아요. 못 받은 명단은 버리고 감사 로그에 이유를 남겨요.
- **릴레이는 내용을 못 봐요.** 보기 요청과 응답은 받는 기기의 X25519 키로 봉인하고 보낸 기기 키로 서명해요. 공유 스트림은 보는 사람마다 따로 정한 공유 세션 키(AES-256-GCM)로 봉인해요. 세션 키는 링크의 공유 키와 주인이 고른 salt로 만들고 salt는 보는 사람 기기 키에 봉인해 보내서 링크만 가진 사람도 못 열어요. 릴레이에 보이는 건 보낸 기기, 받는 기기, 공유 id, 크기, 시각이에요.
- **명단에서 뺀 기기는 바로 끊겨요.** `peer remove`를 치면 릴레이가 그 기기 연결을 닫고 다시 붙어도 안 받아요. 주인 데몬도 새 명단을 받는 즉시 그 기기로 흘리던 구독을 끊어서 릴레이가 말을 안 들어도 주인 쪽에서 막혀요.

### Fixed

- **데몬 둘이 거의 동시에 뜰 때 소켓을 지우던 틈을 막았어요.** 0.109.0에서 넘긴 문제예요. 잠금 파일(`peer.lock`)을 쥔 데몬만 소켓을 확인하고 치워요. 남은 잠금은 지우지 않고 옮긴 뒤 내가 읽은 그 파일인지 확인해요. inode는 지운 파일 것을 새 파일이 다시 받을 수 있어서 잠금에 적은 pid와 시각, 난수까지 맞춰 봐요.

### Changed

- **가리기는 0.109.0 그대로 두기로 정했어요.** 이름만 보고 가려서 설정 값이 좀 가려지는 건 새는 것보다 낫다고 봤어요. 가리기 목록도 넓히지 않았어요.

### 검증 범위

- 보안 리뷰 에이전트에게 결론 없이 한 번 맡겼고 실제로 깨지는 결함 6건이 나왔어요. 그중 5건을 고쳤어요. 뺀 기기가 쓰던 join 요청을 다시 보내면 명단에 다시 오르던 것, 꼴이 틀린 릴레이 프레임 하나에 데몬이 죽던 것, 릴레이가 옛 보기 요청을 다시 보내면 구독이 조용히 바뀌던 것, 다시 join한 데몬이 옛 통로를 쓰던 것, pid를 아직 안 적은 잠금 파일을 치우던 것이에요. 재전송 관련 테스트 둘은 고친 줄을 빼면 실패하는 걸 확인했어요.
- 첫 CI에서 잠금 파일 inode 재사용 결함이 한 번 더 드러나서 고쳤어요.
- peer 단위 테스트가 257개에서 291개로 늘었어요. 데몬 둘과 릴레이를 한 프로세스에 띄운 통합 테스트로 원격 공유, 릴레이를 지난 프레임에 평문과 공유 키가 없는지, 제거된 기기가 끊기는지, 위조하거나 판이 낮은 명단을 버리는지 봐요.

### 남긴 것

- 메시지 넣기와 메시지 상태는 다음 PR에서 다뤄요. 릴레이는 아직 아무것도 쌓지 않아서 주인이 오프라인이면 볼 수 없어요.
- 보는 중 표시, kick, 첫 접속 승인은 아직 없어요. 지금은 명단에 있고 링크를 가진 팀원이면 바로 붙어요. 첫 접속 승인의 기본값은 "물어보기"로 정해 뒀어요.
- 릴레이를 상주시키는 서비스 등록이 없어서 tmux나 `nohup`으로 띄워야 해요. 릴레이 주소는 서명된 명단에 들어 있고 바꾸는 명령이 없어서 주소가 바뀌면 팀을 다시 만들어야 해요.
- 관리자가 오프라인일 때 릴레이가 들고 있는 join 요청은 64개까지라 명단 밖 키가 채우면 정상 요청이 밀려나요. 같은 코드로 다시 join하면 돼서 가용성 문제로만 남겼어요.

## [0.109.0] - 2026-10-28

### Added

- **`gestalt peer`로 내 Claude Code 세션 대화를 로컬 뷰어에서 실시간으로 볼 수 있어요.** `peer daemon`을 띄우고 `peer share --session <id>`를 하면 `127.0.0.1` 주소가 나와요. 같은 머신에서 내 세션 하나만 보는 첫 단계예요. 설계는 `docs/proposals/peer-network.md`에 있고 이 버전이 그 문서의 PR 1이에요. 쓰는 법과 한계는 `docs/peer.md`에 적었어요. 새 의존성은 없어요.
  - 명령은 `daemon`, `share`, `shares`, `unshare`, `status`예요. CLI와 데몬은 유닉스 소켓(파일 0600, 디렉토리 0700)으로 주고받고 바깥으로 나가는 연결은 없어요. 데몬이 없으면 종료 코드 3으로 끝나고 먼저 띄우라고 안내해요.
  - 대화 기록은 `CLAUDE_CONFIG_DIR`(없으면 `~/.claude`)의 `sessions/*.json`에서 세션을 찾고 `projects/<슬러그>/<sessionId>.jsonl`을 열어요. 슬러그로 못 찾으면 `projects/*`를 훑어요.
  - 개행이 붙은 줄만 완성된 줄로 보고 쓰는 중인 마지막 줄은 다음 읽기까지 들고 있어요. 파일이 줄거나 inode가 바뀌면 처음부터 다시 읽지 않고 멈춘 뒤 뷰어에 상태를 띄워요. 이미 보낸 줄이 두 번 나가지 않게 하려는 거예요.
  - 상태 DB(`~/.gestalt/peer/state.db`, `GESTALT_PEER_HOME`으로 옮겨요)에는 공유 목록과 감사 로그만 남고 대화 내용은 안 들어가요. 공유 토큰은 메모리에만 있어서 데몬이 다시 뜨면 이전 공유는 `daemon_restart`로 끝나요.
- **뷰어에는 명시적으로 꺼낸 것만 나가요.** 주인 프롬프트(`<system-reminder>` 블록은 뺀 것)와 모델 답, 도구 이름과 입력 요약, 도구 결과 앞 4KB, 세션 제목이에요. `thinking`, `attachment`, `api-request` 계열, 하네스가 끼운 줄, 압축 요약 본문, 서브에이전트 대화는 안 나가요. Claude Code가 새 줄 종류를 만들어도 새지 않고 "모르는 줄 N개 건너뜀" 숫자만 늘어요.
- **비밀값을 `[가림]`으로 바꿔서 내보내요.** 형식이 정해진 토큰(AWS 액세스 키, GitHub와 GitLab 토큰, JWT, PEM 개인키, `sk-ant-`와 `sk-`, Google API 키, Stripe, npm, Slack)과 `Bearer` 값, `Basic` 뒤 base64 꼴 값, URL 안 비밀번호, 인증 관련 헤더가 대상이에요. 값만 가리고 줄은 남겨요. 줄을 통째로 지우면 무엇이 가려졌는지 안 읽혀서요.
- **뷰어 접근을 좁게 잡았어요.** 주소의 토큰이 없거나 틀리면 401이고 모르는 공유 id도 401이라 id가 살아 있는지 떠볼 수 없어요. Host 헤더가 `127.0.0.1:<포트>`나 `localhost:<포트>`가 아니면 403이고 공유 하나에 붙는 뷰어는 16개까지예요. 마크다운은 그리지 않고 `textContent`로만 넣어요. CSP는 `default-src 'none'`에 nonce 기반이에요.
- **공유 수명과 메모리에 상한을 뒀어요.** 만료는 기본 480분에 상한 7일이에요. 한 번에 읽는 양은 4MB고 한 줄은 64MB까지예요. 공유마다 쌓는 이벤트는 32MB를 넘으면 앞에서부터 덜어내고 뷰어에 생략한 개수를 띄워요. 읽지 않는 뷰어는 밀린 양이 상한을 넘으면 끊어요. 한 줄에서 예외가 나도 그 공유만 `error`로 끝나고 다른 공유와 데몬은 계속 돌아요.

### 검증 범위

- 로컬 리뷰를 8라운드 돌렸어요. 상한 5라운드를 넘겨서 돌렸어요. 이슈는 22건에서 시작해 17, 12, 6, 4건으로 줄었고 7라운드에 4건이 다시 나왔다가 8라운드에 0건이었어요. 6라운드는 고친 쪽 에이전트가 자기 변경을 본 것이라 세지 않았어요. 8라운드는 문서만 바뀌어서 보안, 라이팅, 하네스 리뷰어만 돌렸어요.
- peer 단위 테스트 257개가 있어요. 가리기가 186개로 제일 많고 데몬 27개, 변환 14개, 따라 읽기 9개, 뷰어와 위치 찾기가 각 7개예요.
- 실제 세션 jsonl로 공유를 열어서 시스템 리마인더, 이메일, 홈 경로, MCP 안내문이 뷰어 스트림에 하나도 안 나오는 걸 확인했어요. 세션에 줄이 추가되면 뷰어에 바로 오고 토큰 문자열은 `[가림]`으로 나왔어요.
- 200MB, 600MB, 1200MB 대화 기록을 `ShareStream` 하나로 읽혀 봤어요. RSS 최댓값은 362MB, 484MB, 483MB로 600MB부터 그대로였어요. 공유 여러 개와 뷰어를 붙인 상태는 안 쟀어요.

### 남긴 것

- 이 버전은 네트워크가 없어요. 릴레이와 키, 명단, `ges_peer` MCP 도구는 다음 PR에서 다뤄요.
- 패턴 가리기는 형식이 없는 비밀번호나 고객 데이터를 못 잡아요. 가리기 목록은 이 버전에서 더 늘리지 않기로 했고 알려진 빈자리는 `docs/peer.md`에 적었어요. 목록을 넓히면 설정 줄이 과하게 가려지는 쪽도 같이 재야 해서 PR 2 앞에서 한 번에 해요.
- 이름만 보고 가려서 `COOKIE_SECURE=true` 같은 설정 값도 가려져요. 가리기 정책은 PR 2 전에 정해요.
- 로컬이라 `--tools full`을 열어 뒀어요. 네트워크 단계에서 기본값과 허용 범위를 다시 봐요.
- 두 데몬이 거의 동시에 뜨면 남은 소켓을 치우는 사이에 다른 데몬의 새 소켓을 지울 틈이 조금 남아 있어요. 지우기 직전에 다시 확인해서 좁혔고 같은 이름을 둘이 차지하는 일은 하드 링크로 막았어요. 잠금 파일은 남았을 때 치우는 규칙과 같이 설계해야 해서 PR 2에서 데몬을 손볼 때 같이 봐요.
- 대화 기록 jsonl은 문서화되지 않은 형식이에요. 바뀌면 덜 보이는 쪽으로 깨지게 짰고 `unknown_lines` 감사 로그로 확인할 수 있어요.

## [0.108.0] - 2026-10-28

### Added

- **`/lens` 스킬로 논문 PDF와 웹 글, 팟캐스트를 출처가 달린 뷰어로 읽어요.** 문장마다 원문 쪽과 문단 출처가 달리고 출처 칩을 누르면 원문 창이 그 자리로 가요. 슬로건은 "믿을 데와 의심할 데를 같이 짚어주는 읽기"이고 설계와 결정 기록은 `docs/proposals/reading-lens.md`에 남겼어요.
  - `gestalt lens ingest`가 PDF(pdfplumber로 문단 좌표, 표 칸, 그림, 쪽 그림), 웹 글(trafilatura), 팟캐스트(faster-whisper 받아쓰기와 sherpa-onnx 화자 구분)를 문단 단위로 받아요. 유튜브 주소는 video-digest로 돌려보내요.
  - 리포트에 한눈에 보기, 장 도입, 원문 표와 그림 참조, 불릿의 의심 표시, 검증 안 된 부분, 맥락 카드, 노트 연결 카드, 눌러 보면 바뀌는 그림이 붙어요.
- **리포트 숫자를 원문과 대조하는 lint를 더했어요.** 참고 서비스를 시험해 보니 본문은 원문을 그대로 믿었고 그림은 난수로 지어냈어요. 의심 표시와 한계 줄의 숫자는 근거 표 칸과 문단에 있어야 하고 계산한 숫자는 막아요. 그림 값은 원문 칸과 같아야 하고 배지(A 원문 데이터, B 설명용, C 재구성)는 렌더러가 붙여서 모델이 끌 수 없어요.
- **에이전트 셋을 더했어요.** `lens-reader`는 리포트를, `lens-context`는 웹 검색으로 맥락 카드를, `lens-link`는 내 노트 연결 카드를 써요. 웹 도구는 `lens-context`만 받고 노트는 웹 도구 없는 `lens-link`만 읽어요.
- **노트 폴더를 처음 쓸 때 찾아서 묻고 연결해요.** Obsidian, Logseq, notes 폴더, 노션 내보내기를 Orca 없이 찾고 고른 폴더를 `~/.gestalt/lens.json`에 적어요. `gestalt lens notes` 명령으로 고칠 수 있어요.
- **공유용 렌더를 더했어요.** `gestalt digest render --no-crops`(MCP `omitCrops`)가 원문에서 잘라낸 그림과 노트 연결 카드를 빼고 그려요.

### Changed

- **digest 스키마가 1.5.0이 됐어요.** `source.kind`로 영상과 읽을거리를 가르고 `frameSec`은 선택 칸이 됐어요. 영상 리포트에서 `frameSec`이 빠지면 `FRAME_SEC_MISSING`으로 막고 영상 리포트에 렌즈 칸이 오면 `LENS_FIELD_ON_VIDEO`로 막아요.
- **`WebFetch`를 `lens-context`에만 열었어요.** 전에는 어느 에이전트에도 열지 않는다는 테스트가 있었어요. 맥락 카드는 웹 페이지를 직접 열어 확인해야 해서 바꿨고 그 에이전트에는 셸을 주지 않아요.
- **`isPrivateAddress`가 IPv6 주소를 여덟 칸으로 풀어 검사해요.** `::ffff:a9fe:a9fe`처럼 16진으로 쓴 IPv4-mapped 주소와 NAT64 안의 IPv4를 다시 검사해요. NAT64 대역을 통째로 막으면 IPv6 전용망에서 공개 주소가 다 막혀서 대역째 막지는 않아요. 리서치 출처 검사도 같은 함수를 써서 함께 강화돼요.
- **CLI `digest validate`가 렌즈 리포트를 원문과 대조해요.** 전에는 source를 안 넘겨서 표와 그림 출처가 전부 `TABLE_REF_UNKNOWN`으로 나왔어요.

### 검증 범위

- 로컬 PR에서 리뷰를 6라운드 돌렸어요. 1라운드는 high 10개와 warning 15개였고 라운드마다 9개, 3개, 3개, 1개로 줄어 6라운드에서 이슈 0개로 수렴했어요. 코멘트 50개를 반영했고 결정은 설계 문서의 "리뷰 라운드 N에서 정한 것" 절에 남겼어요.
- 리뷰에서 걸린 것 가운데 큰 건 노트와 웹 도구가 한 에이전트에 같이 있던 것, 레포 `gestalt.json`이 개인 노트 폴더를 가리킬 수 있던 것, lint를 피해 가는 자리 넷(영상 리포트의 렌즈 칸, 카드를 단 한계 줄, B 그림 라벨의 숫자, 값 없는 A 그림)이에요.
- FlavorDiffusion으로 수용 시험 6개를 통과했고 Attention Is All You Need로 의심 표시 오탐을 확인했어요(2개 모두 원문 안의 실제 어긋남). 웹 글(위키백과 Food pairing)과 팟캐스트(NPR News Now)로도 돌려 봤어요.
- 머지한 `main`과 같은 트리에서 `pnpm gate`가 331개 파일, 6133개 테스트로 통과했어요.

### 남긴 것

- `lens-context`는 Read 경로를 제한할 수 없어서 노트 폴더를 안 읽는 건 지침으로만 지켜요. 노트 경로와 내용은 넘기지 않아요.
- 피드 주소의 사설 주소 검사는 검사와 연결이 DNS를 따로 풀어서 rebinding은 막지 못해요.
- 노션 MCP로 실제 노션 페이지를 연결하는 흐름은 이 세션에 커넥터가 인증되지 않아 시험하지 못했어요.
- 코드와 PR을 렌즈로 읽는 건 다음으로 미뤘어요.
- macOS CI에서 `tests/unit/execute/execution-evaluate.test.ts`의 `submitTaskResult` 테스트 두 개가 5초 제한을 넘겨 한 번 실패했어요. 다시 돌리면 통과하고 이번 변경과 상관없는 테스트라 그대로 뒀어요.

## [0.107.0] - 2026-10-28

### Added

- **해상도 점수 옆에 서버가 직접 센 신호를 남겨요.** 점수는 호스트 LLM이 쓴 0~1 숫자라 같은 질문을 다시 해도 값이 바뀌고 결과와 맞춰본 기록도 없었어요. 안 물은 차원, 빈 라운드, 위임 답변, 점수 점프를 세서 채점 이벤트와 `ges_status`에 남기고 `specHistory`에도 해상도 점수를 기록해요. 판정에 쓴 기준값과 판정 규칙 버전(`READINESS_RULE_VERSION = 1`)도 같이 남아요.
- **기준값을 처음 넘은 채점을 한 번 더 받아요.** `score`와 `respond` 응답이 `nextAction: "rescore"`를 돌려주고 두 점수 차이를 `interview.resolution.rescored` 이벤트로 남겨요. `interview.rescore` 설정의 `gate` 모드는 다시 채점을 받기 전까지 판정을 보류해요. 기본은 `record`라 판정은 그대로예요. API 키 경로는 같은 채점기를 한 번 더 부르고 실패하면 `interview.rescore.failed` 경고만 남기고 인터뷰를 이어가요.
- **결과 표 스크립트를 더했어요.** `benchmarks/resolution-calibration.ts`가 outcome CSV로 점수 구간별, 신호별 비율 표를 만들어요. 표본이 20개 미만인 칸은 표본 부족으로 적어요.

### Changed

- **`interview.resolutionThreshold`와 `GESTALT_RESOLUTION_THRESHOLD`가 실제 판정에 반영돼요.** 전에는 판정 코드가 상수 0.8을 직접 읽어서 설정을 바꿔도 무시됐어요. 이 환경변수를 이미 걸어둔 환경은 이번 버전부터 판정이 달라질 수 있어요. 인터뷰 판정과 스펙 생성, 평가 종료 판정이 설정값을 써요. 완료를 거절할 때 `threshold`가 안 남은 예전 점수는 안내 문구에 예전 상수 0.8을 그대로 보여줘요.
- **합의 프롬프트에서 관점별 확신도 숫자를 뺐어요.** 스펙 파서가 빠진 확신도를 0.5로 채우던 것도 없앴어요. `confidence` 필드는 선택값이고 `ges_execute` 입력의 `perspectives[].confidence`도 선택값이에요.
- **문구의 임계값을 기준값으로 맞췄어요.** interview, spec, solve 스킬과 설정 문서, MCP 레퍼런스가 같은 말을 써요. `force` 설명에는 gate가 보류한 세션도 `force: true`로 완료할 수 있다고 적었어요.

### Fixed

- **passthrough 경로에서 라운드의 `gestaltFocus`가 늘 closure로 남던 문제를 고쳤어요.** 안 물은 차원 신호가 이 값에 기대서 `GESTALT_PRINCIPLE_APPLIED` 이벤트의 `appliedPrinciple`로 채워요.
- **숫자 환경변수의 빈 값이 0으로 읽히던 문제를 고쳤어요.** 빈 값은 무시하고 기본값을 써요. `GESTALT_RESOLUTION_THRESHOLD`를 비워 두면 기준값이 0이 돼서 gate가 꺼지는 경로였어요.

### 검증 범위

- 로컬 리뷰를 7라운드 돌렸어요. 상한 5라운드를 넘겨 6, 7라운드는 승인받아 진행했어요. 첫 라운드는 코멘트 8개에 high 2개였고 6라운드에서 high 3개가 나왔어요. 7라운드는 high 0개에 문구 어긋남 3개만 남았어요. 수정 커밋은 48개예요.
- 6, 7라운드 수정분은 리뷰를 다시 안 돌리고 `pnpm gate`만 거쳤어요. 4라운드부터 보안과 성능 리뷰어는 뺐어요.
- 머지한 `main`에서 `pnpm gate`가 321개 파일, 5976개 테스트로 통과했어요.

### 남긴 것

- README, `CLAUDE.md`, screen-chain의 "≥ 0.8" 표기는 기준값을 바꿔 쓰는 환경에서 어긋나 보여요. 범위가 넓어서 후속으로 남겼어요.
- CLI `belowThresholdPrompt`는 `isReady`가 아니면 전부 "Resolution is below N"이라고 물어요. gate가 보류한 세션에도 같은 문구가 나가요.
- `rescoreState`가 `threshold` 없는 이벤트를 repository 기준값으로 읽는 부분은 그대로 뒀어요.
- 실제 호스트에서 `nextAction: "rescore"`를 받아 서브에이전트로 다시 채점하는 흐름과 gate 보류 중 사용자 화면은 단위 테스트로만 확인했어요.
- 부하가 큰 머신에서 `tests/unit/harness-review`의 clone 테스트나 vitest 워커 응답이 5초 타임아웃으로 가끔 흔들려요. 단독으로 돌리면 통과해요.

## [0.106.0] - 2026-10-28

### Added

- **handoff 스킬로 원격 머신(페어링된 Orca 서버)에 일을 맡길 수 있어요.** 전에는 두 스킬 어디에도 `--environment`나 `--on`이 없어서 원격에 맡기려면 orca 명령을 손으로 불러야 했어요.
  - 1단계 표에 원격 머신 행을 넣었어요. 오래 걸리거나 이 머신 자원을 많이 쓰는 일, 저쪽에만 있는 레포나 환경이 필요한 일에 써요. 원격에서는 하위 워크트리가 안 돼서 독립 워크트리로 떠요.
  - 4단계에 원격 소절을 넣었어요. 감독형은 `worker-start --on <서버>`에 원격 레포 선택자를 정확히 넣고 띄운 뒤에는 Dispatch ID로만 따라가요. full handoff는 모든 명령에 `--environment`를 붙여요.
  - 대상 종류를 헷갈리지 않게 SSH 대상(`--host ssh:<id>`)과 페어링된 서버(`--environment <이름>`)를 나눠 적었어요. 둘을 바꿔 넣는 게 가장 흔한 실수예요.
  - 에러 표에 `nested_worker_depth_exceeded`(디스패치된 워커는 하위 워커를 못 띄워요), `consumer_fenced`(자기 Run에만 띄울 수 있어요), 원격이 안 닿을 때, `unverifiable`, 오래된 원격 클론을 더했어요.
- **dispatch 스킬은 원격 서버로 태스크를 뿌리지 않아요.** dispatch는 같은 브랜치 안의 병렬이라 원격 워크트리와 맞지 않아요. 원격에 맡길 일은 handoff로 보내라고 적었어요.

### Changed

- **읽기 렌즈 제안 문서를 더했어요.** 논문과 웹 글, 팟캐스트를 문장마다 출처가 달린 뷰어로 읽게 하는 `/lens` 설계예요. 모델이 쓴 그림을 받지 않고 렌더러가 구조 JSON으로 그리며 원문 데이터 그림과 재구성 그림을 배지로 나눠요. 영상 요약 제안 문서에서는 참고 서비스 이름을 뺐어요.
- **검증 루프와 기존 버그 제안 문서를 더하고 evolve 회귀 테스트를 채웠어요(#83, #84).** evolve 뒤 재평가 점수가 실행 기록에 남는지, 영향 태스크를 고를 때 설정한 드리프트 임계값이 쓰이는지 확인해요.

### 검증 범위

- 원격 서버 `윤학 home`에 haiku 워커를 하나 띄워 원격 경로를 돌려봤어요. 워크트리가 원격 origin main 최신에서 만들어졌고 접수증의 requested와 effective가 같았어요.
- `pnpm gate`가 315개 파일, 5913개 테스트로 통과했어요.

### 남긴 것

- 원격에서 effort가 전달되는지는 haiku가 effort를 안 받아서 확인 못 했어요.
- full handoff 원격 경로(`worktree create`부터 `terminal send`까지 `--environment`를 붙이는 흐름)는 직접 돌려보지 않았어요. 문서에는 오르카 가이드 기준으로 적었어요.

## [0.105.0] - 2026-10-27

### Changed

- **digest 뷰어가 재생 상태를 보고 따라가요.** 영상이 멈춰 있어도 스크립트 패널이 움직이고 재생 중에 요약을 스크롤하면 영상이 따라 튀던 걸 나눴어요.
  - 스크립트 패널은 재생 중(버퍼링 포함)일 때만 재생 중인 문장으로 스크롤해요. 일시정지 중엔 하이라이트만 옮겨요. 현재 줄이 패널 밖에 있으면 문장이 안 바뀌어도 다시 보여줘요.
  - 요약 본문을 스크롤할 때 영상이 그 소섹션으로 옮겨 가는 건 재생 중이 아닐 때만이에요.
  - 시각을 누른 직후 버퍼링이 덜 끝나 재생 중으로 읽히면 잠깐 뒤 몇 번 다시 보고 판정해요. 전에는 이때 소섹션 따라가기를 놓칠 수 있었어요.
- **새 리포트는 길게 분량으로만 만들고 보통과 쉬운 리포트를 함께 만들어요.** `video-digest` 스킬에서 입력 `length`를 뺐어요. 보통 리포트를 먼저 쓰고 그걸 바탕으로 쉬운 리포트를 풀어 써요. 쉬운 리포트는 대섹션과 소섹션 id, 출처, 프레임 시각을 그대로 옮겨서 프레임을 따로 뽑지 않아도 돼요. 이미 있는 난이도는 건너뛰어요.
- **뷰어 툴바를 "쉽게 보기" 토글 하나로 줄였어요.** 분량 버튼 셋과 난이도 버튼 둘을 뺐어요. "난이도"라는 말이 어색하다는 의견이 있어서 화면에서 지웠어요.
  - 첫 화면은 길게 보통 리포트예요. 없으면 첫 리포트를 열어요.
  - 토글은 리포트 키로 난이도만 반대인 짝을 찾아요. 그래서 구간, 요청, 다른 언어 리포트에서 눌러도 자기 짝으로 가요.
  - 짝이 없으면 만들 명령을 클립보드로 복사해요. 구간 리포트면 `range`가 붙고 요청 리포트는 요청문을 명령에 못 실어서 안내만 띄워요.
  - 옛 digest에 남은 짧게, 기본 리포트는 "다른 리포트" 목록에서 골라요. 길게 보통과 쉬운 두 벌뿐이면 목록이 안 나와요.

### 검증 범위

- Figma Config India 2026 키노트(1시간 14분)로 새 흐름을 끝까지 돌렸어요. 길게 보통과 길게 쉬운 리포트 둘 다 첫 merge에서 오류 없이 합쳐졌고 뷰어 토글로 두 리포트를 오가는 것까지 봤어요.
- 로컬 리뷰를 다섯 라운드 돌렸어요. 1라운드 9건, 2라운드 5건을 반영했고 이후 라운드는 주석 문장 한 건씩이었어요. 마지막 라운드는 리뷰어 셋이 모두 승인했어요.
- PR #82가 CI 네 칸(ubuntu와 macOS, Node 22와 24)을 통과했어요.

### 남긴 것

- `pickReport` JSDoc과 다른 리포트 목록의 중복된 리포트 수 가드, 옛 셀렉트 라벨의 '길게' 표기는 동작에 영향이 없어 그대로 뒀어요.
- `viewer-js.ts`의 DOM 쪽(현재 줄이 패널 안에 보이는지 계산하는 부분과 호출 경로)은 테스트가 안 닿아요. 판단은 순수 함수로 빼서 테스트했어요.

## [0.104.0] - 2026-10-25

### Added

- **영상 요약에 도식이 더 자주 붙어요.** 단계, 고리, 견주기, 시간 흐름, 원인과 결과가 있는 대섹션이면 붙이도록 `video-summarizer` 지침을 바꿨어요. 리포트마다 권하는 개수(기본은 대섹션 수의 절반, 짧게는 하나, 쉬운 난이도는 대섹션마다 하나)보다 적으면 merge가 `DIAGRAM_TOO_FEW` 경고를 내요. 그릴 구조가 없는 영상도 있어서 막지는 않아요.
- **도식 종류가 네 개 늘었어요.** 타임라인(`timeline`), 2×2 매트릭스(`matrix`), 인과도(`causal`), 전후 비교(`beforeAfter`)예요. 그림은 이번에도 코드가 그리고 마크다운에서는 목록이나 표로 바뀌어요. 데이터 스키마 버전을 1.4.0으로 올렸어요.
- **확장 템플릿 `visual`(그림 해설)을 더했어요.** 핵심 개념마다 그림 하나와 짧은 설명을 짝지은 `figure` 블록으로 보여줘요. 설명이 어디서 나왔는지 따라갈 수 있게 `figure`에는 출처가 꼭 붙어요.
- **슬라이드 같은 영상 화면을 소섹션 옆에 크게 실어요.** `gestalt digest scenes`가 후보 장면을 `scenes.json`에 골라 두고 요약 작성자가 소섹션마다 0~2개를 `shots`로 골라요. 후보에 없거나 소섹션 시간 범위를 벗어난 장면은 lint가 막아요.
  - 후보는 `ocr.json`이 있으면 글자가 넉넉하고 앞 화면과 글자가 절반 넘게 다른 시각으로 고르고 없으면 ffmpeg 장면 전환으로 골라요.
  - `gestalt digest frames`가 720p 영상을 따로 받아 `shots` 장면을 뽑아서 슬라이드 글자가 읽혀요. 720p 영상을 못 받으면 낮은 화질 영상에서 뽑아요.
  - 뷰어에서 장면 사진을 누르면 크게 볼 수 있고 아래 시각 링크를 누르면 영상이 그 장면으로 가요. 마크다운에는 이미지로 실려요.
- **도식과 그림 안 글자도 윤문해요.** `prose_extract`가 도식 라벨과 설명, 장면 설명, 마인드맵 라벨을 `kind: "label"`로 따로 내고 같은 그림끼리 `group`으로 묶어요. 라벨은 명사구로 두고 번역투와 '의'가 이어지는 꼴만 고쳐요. 칸이 좁아서 원문보다 길어진 라벨은 `prose_apply`가 `LABEL_TOO_LONG`으로 돌려보내요.

### Fixed

- **`gestalt digest ocr`가 적힌 시각의 화면을 읽어요.** 두 번째 프레임부터 간격의 절반만큼 늦은 화면을 읽고 있었어요. 10초 간격이면 150초라고 적힌 글자가 실제로는 155초 화면이었어요. 예전에 만든 `ocr.json`은 다시 뽑아야 시각이 맞아요.

### 검증 범위

- Lenny's Podcast 영상 셋(17분 슬라이드 발표, 37분 대담, 72분 대담)으로 수집부터 뷰어까지 끝까지 돌려봤어요. 슬라이드 영상은 장면 6개를 720p로 실었고 광고만 슬라이드처럼 보이던 대담은 장면을 하나도 안 골랐어요. OCR 시각이 밀리던 문제도 이때 찾았어요.
- 로컬 리뷰를 일곱 라운드 돌렸어요. 그림 글자 윤문을 더하기 전 네 라운드에서 의견 34개를 반영했고 뒤 세 라운드에서 지침과 주석이 윤문 범위를 다르게 적은 자리와 빠진 테스트를 채웠어요. 마지막 라운드는 리뷰어 넷이 모두 승인했어요.
- PR #81이 CI 네 칸(ubuntu와 macOS, Node 22와 24)을 통과했어요.

## [0.103.0] - 2026-10-25

### Added

- **유튜브 영상을 출처가 달린 요약 뷰어로 볼 수 있어요.** `video-digest` 스킬과 `ges_digest` 도구, `gestalt digest` 명령을 더했어요. 요약의 모든 불릿에 문장 번호 출처가 붙고 `[n]`을 누르면 그 장면으로 이동해요.
  - `gestalt digest ingest`가 유튜브 자막을 받아 문장 단위 `transcript.json`으로 합쳐요. 수동 자막, 자동 자막, faster-whisper 순으로 찾아요. 자동 자막은 끝 부호가 없어서 쉼 간격과 길이로 끊어요.
  - 요약은 `video-summarizer`가 `digest.json` 하나로 써요. 대섹션과 소섹션, 2단 불릿, 키워드가 있고 출처는 `{ key, from, to }` 문장 번호예요. 렌더는 코드가 해서 LLM을 부르지 않아요.
  - `ges_digest validate`가 출처 범위가 스크립트를 빈틈없이 덮는지, 대표 문장이 범위 안인지, 프레임 시각이 첫 문장과 맞는지 봐요. lint 오류가 남으면 렌더가 막혀요.
  - 뷰어는 HTML 한 장이에요. 목차, 플레이어, 출처 툴팁, 키워드 팝업이 있고 스크립트 하이라이트가 재생 위치를 따라가요. `gestalt digest serve`로 127.0.0.1에 띄워야 유튜브 재생이 돼요. 파일로 열면 "유튜브에서 열기" 링크로 바뀌어요.
  - `prose_extract`와 `prose_apply`로 본문 문장만 윤문해요. 굵게와 키워드 마커, 숫자, 링크가 그대로인지 코드로 봐요.
  - `gestalt digest export --md`로 마크다운만 낼 수 있어요.
- **한 영상에 분량과 난이도가 다른 리포트를 여러 벌 붙여요.** `gestalt digest merge`가 리포트를 `digest.json`의 `reports[]`에 합치고 뷰어 툴바에서 고를 수 있어요. 없는 조합을 고르면 만들 명령을 클립보드로 복사해요.
- **구간과 결과 언어, 요청 문장을 리포트 옵션으로 줄 수 있어요.** `gestalt digest slice --range`가 그 구간 문장만 번호를 그대로 둔 채 잘라요. 구간 리포트의 출처가 구간을 벗어나면 lint가 막아요.
- **스크립트에 번역 줄을 붙이고 뷰어에서 켜고 끌 수 있어요.** `gestalt digest translate-apply`가 번역을 문장 번호로 붙여요.
- **로컬 영상 파일도 뷰어에서 재생돼요.** `serve`가 원본 파일 하나만 같은 출처로 내줘요.
- **화면 글자를 읽어 요약 보조 자료로 넘길 수 있어요.** `gestalt digest ocr`나 `ingest --ocr`가 일정 간격 프레임을 tesseract로 읽어 `ocr.json`에 둬요.
- **요약 옆에 템플릿으로 만든 확장 리포트를 붙여요.** `digest.json`에 `extensions`가 생겼고 뷰어는 확장이 있을 때만 탭 줄과 "+ 더 만들기" 메뉴를 그려요. 확장이 없으면 예전 출력과 같아요.
  - 기본 템플릿은 회의록, 타임스탬프, 중요 인용구, 반대 시각, 블로그 글, 인터뷰 Q&A, 언급된 리소스, 플래시카드, 퀴즈, 마인드맵, 댓글 분석이에요. `gestalt digest templates`로 목록을 보고 `merge --extension`으로 합쳐요.
  - 사용자 템플릿은 `.gestalt/digest/templates/`에서 읽고 같은 id면 사용자 것을 써요. 심링크는 따라가지 않고 64KB를 넘는 파일은 읽기 전에 걸러요. 레포 밖 파일이 템플릿 지시로 실리지 않게 하려고요.
  - 인용 블록은 자막 원문을 그대로 옮기고 번역을 따로 둬요. 출처 문장에 원문이 없으면 lint가 경고해요.
  - 댓글은 `gestalt digest comments`로 받아요. 최상위 댓글만 좋아요 순으로 남기고 작성자 이름과 채널 id는 저장하지 않아요. merge는 원문에 없는 댓글 예시를 거절해요. 지어낸 문장이 저장되던 걸 막으려고 정규화한 뒤 4자 이상 일치할 때만 부분 일치로 인정해요.
- **대섹션에 도식을 붙일 수 있어요.** 흐름, 순환, 비교, 구조 네 종류예요. 요약 에이전트는 노드 라벨과 출처만 JSON으로 쓰고 SVG는 코드가 그려요. 모델이 쓴 SVG를 그대로 실으면 스크립트와 외부 링크가 뷰어에 들어올 수 있어서요. 데이터 스키마 버전을 1.3.0으로 올렸어요.

### Changed

- **`video-summarizer`가 마크다운 대신 `digest.json`을 써요.** 수집과 OCR, 렌더는 빼고 요약 본문만 맡아요. 마크다운이 필요하면 `gestalt digest export --md`를 써요. 화면 글자는 `ocr.json`을 보조 자료로 받아요.
- 영상 요약 요청은 라우팅 표에서 `video-digest` 스킬로 가요.

### Fixed

- **자동 더빙 영상에서 원어 자막을 골라요.** 더빙 언어마다 `-orig` 자동 자막이 생기는데 목록에서 처음 나온 트랙을 집어서 더빙 언어 자막을 받을 수 있었어요. 선호 언어와 메타 원어 순으로 맞추고 `en-US`처럼 지역 태그가 붙은 원어는 주 언어로 한 번 더 맞춰요.
- **마크다운 내보내기가 자막과 댓글의 문법 글자를 이스케이프해요.** 칸에 섞인 링크나 HTML이 내보낸 `.md`에서 살아나고 개행이 섞이면 목록이나 인용 밖으로 빠져나갔어요. HTML은 같은 칸을 평문 한 줄로 보여줘서 두 출력이 어긋났어요.
  - 인용 원문의 `1~2개와 3~4개` 같은 범위 표기가 취소선으로 바뀌던 것도 고쳤어요.
  - 반대로 `3.5배`, `-5도`처럼 문법으로 안 읽히는 줄 머리는 막지 않아요. 원문이 지저분해져서요.
- **도식과 마인드맵, 퀴즈를 키보드와 스크린리더로 쓸 수 있어요.** 근거 시각이 있는 노드에 Tab과 Enter로 들어가고 퀴즈 채점 결과는 `role="status"`로 읽혀요. 포커스할 요소가 없는 탭 패널에도 Tab으로 들어가요.
- `serve`로 띄운 뷰어에서 "+ 더 만들기" 메뉴가 사라지던 문제와 `--report`가 `quiz.ko` 같은 확장 키를 막던 문제를 고쳤어요.

## [0.102.0] - 2026-10-21

### Added

- **리서치 결과의 문장만 골라 윤문할 수 있어요.** `ges_research`에 `prose_extract`와 `prose_apply`를 더했어요. research.json을 통째로 윤문에 넘기면 id와 수치 칸까지 고쳐서 스키마가 깨지니까 산문 필드만 path와 함께 뽑고 다듬은 문장을 같은 자리에 되돌려 넣어요.
  - 와우와 페인 불릿은 해요체(`chat`), 나머지 섹션 본문은 평서체(`report`)로 나눠서 줘요. 섹션 0 전제와 이름 칸, 회사 발언, 12자보다 짧은 비교표 칸은 꺼내지 않아요.
  - 되돌려 넣을 때 `(해석)` 태그, 출처와 날짜 괄호, 근거 위치 괄호, ◎○△ 기호, 숫자, URL이 원문과 같은지 코드로 봐요. 하나라도 빠지거나 바뀌면 그 항목은 원문을 두고 경고해요. 뽑은 뒤 원문이 바뀐 항목도 hash로 걸러요.
  - research 스킬에 Step 6.5 윤문이 생겼고 `humanizeOnly`로 이미 있는 slug의 문장만 다시 다듬을 수 있어요. ux-research와 reverse-plan도 섹션을 쓴 뒤 같은 절차를 따라요. 절차는 `plugin/skills/_shared/research-humanize.md`에 한 번만 적었어요.
  - 윤문 에이전트에 넘기기 전에 묶음마다 `gestalt humanize-scan`을 돌려 걸린 룰과 처방을 같이 실어요. 문장만 넘겼더니 에이전트가 룰북을 열지 않고 기억으로 고쳐서 번역투가 남았거든요. 넣은 뒤에도 한 번 더 스캔해서 남은 S1을 보고에 적어요.

### Changed

- **탐지기가 해요체 `가지고 있어요`와 hype 어휘 `강력한`도 잡아요.** A-7은 `~다` 꼴만, D-4는 `강력한`을 빼고 보고 있어서 룰북과 어긋나 있었어요. `치명적`은 리뷰에서 심각도를 말할 때 정당하게 쓰는 자리가 많아 이번엔 넣지 않았어요. 넓어진 탐지 범위 때문에 옛 CHANGELOG 항목이 1건 더 걸려서 S1 기준을 27에서 28로 올렸어요.

## [0.101.1] - 2026-10-20

### Changed

- **윤문 룰북 B-5 대체어 표에 "못 본"을 넣었어요.** 할 일이 어디까지 진행됐는지 말하는 자리에서 "아직 못 본 건 3가지"를 "확인 못한 게 3가지"로 바꿔요. "못 봤다"는 "놓쳤다"로도 읽혀 실수를 털어놓는 말처럼 들려서요.
  - 부정형("못 본", "안 본")만 대상이에요. 화면이나 영상을 실제로 못 본 자리, 긍정형 "다 봤어요", 판단을 말하는 "제가 봤을 때는"은 그대로 둬요.
  - 탐지기는 안 붙였어요. 정규식으로는 두 뜻을 못 가르고 research 스킬의 "못 본 칸"이 전부 걸려서 표에만 두고 모델이 봐요.
  - 룰북 본문에 같은 표현이 남아 있던 자리를 고치고 출력 스타일 Before/After 표에도 한 줄 더했어요.

## [0.101.0] - 2026-10-19

스킬이 리뷰어와 역할 에이전트를 띄우는 방식을 바꿨어요 (#75). Explore를 띄우고 그 안에서 `ges_agent get`으로 지침을 받던 걸 `subagent_type: "gestalt:<이름>"` 플러그인 에이전트로 바로 띄워요.

### Changed

- **리뷰어 7개와 역할 에이전트 12개가 네이티브 서브에이전트로 떠요.** 서브에이전트 첫 요청 입력이 25.3k에서 8.7k 토큰으로 줄고 API 요청도 5번에서 3번으로 줄어요. 메인 세션에는 한 줄 설명 때문에 0.45k~1.2k 토큰이 늘 붙어요.
  - review, review-reply, pr, brief, presentation, slack-send, jira-create, explain 스킬에서 에이전트를 띄우는 부분이 바뀌었어요.
  - 타입을 못 찾으면 지금까지처럼 Explore와 `ges_agent`로 대신 돌아요. 이때는 룰북 디렉토리를 절대 경로로 넘겨요.
  - Codex와 Grok은 루트 `agents/`를 안 읽어서 달라지는 게 없어요. `ges_agent` MCP 동작과 원본 AGENT.md의 역할 지침도 그대로예요.
- **presentation 스킬이 저장 경로 밖 변경을 확인해요.** 서브에이전트를 띄우기 전과 뒤에 레포 전체의 `git status`와 `git diff HEAD` 해시를 저장 경로만 빼고 비교해요. 비교를 못 한 경우는 확인한 범위와 함께 결과에 적어요.

### Added

- **루트 `agents/`를 AGENT.md에서 뽑아요.** `pnpm build:agents`가 만들고 `verify:agents`가 `pnpm gate`와 `postbuild`에서 원본과 어긋났는지 봐요. 도구는 에이전트 본문이 쓰는 것만 열어요.

## [0.100.0] - 2026-10-19

경쟁사와 시장 레퍼런스를 조사해서 역기획까지 하는 research 기능을 넣었어요 (#67). 스킬과 MCP 도구, 출처 정의, 개인정보 치환, HTML과 Figma 렌더, 영상 분석이 한 묶음이에요.

### Added

- **`research` 스킬과 `ges_research` MCP 도구 (#67).** 목표 지표를 먼저 묻고 출처 확인, 화면 지도, 캡처와 개인정보 치환 순서로 가요. LLM은 `research.json`만 쓰고 검사와 렌더는 코드가 해요. 서버는 LLM을 부르지 않아요.
  - 액션은 `sources`, `redact_image`, `redact_script`, `validate`, `render`, `figma_plan`, `profile`, `create_source`, `split_video`, `merge_video`예요.
  - 단계 스킬 `market-scan`, `screen-ref`, `ux-research`, `reverse-plan`도 같이 들어가요.
  - 설계 문서 12절의 구현 순서 중 5단계(원본과 같은 과제로 평가)만 빠졌어요. 출처와 계정이 없어서요.
- **출처는 내장 5개와 개인 출처예요.** 앱스토어 리뷰와 검색, 기술 블로그 검색, 유아이볼, 웹 검색이 내장이에요. `~/.gestalt/research-sources/`에 두면 같은 이름의 내장 출처보다 개인 쪽을 먼저 써요. 설정에 `researchSourcesDir`(`GESTALT_RESEARCH_SOURCES_DIR`)가 늘어서 자산 디렉토리가 여섯 개가 됐어요.
- **개인정보는 가짜 값으로 바꿔요.** 같은 slug 안에서는 같은 값에 같은 가명을 줘요. `pii`가 `unchecked`인 캡처가 있으면 공유용 렌더가 막혀요.
- **근거 상태를 나눠 적어요.** 비교표 칸과 발견, 판단에 `basis`를 달아요. 관찰과 회사 발언에는 `evidence`가 없으면 스키마가 거절하고 못 본 칸은 `unconfirmed`로 이유를 남겨요.
- **결과물에 종합 표가 붙어요.** 기준별 점수와 우선순위, 가져올 와우, 피할 페인을 코드가 모아요. 새 주장은 쓰지 않아요.
- **목표치 근거를 검사해요.** 가설별 기대 효과로 필요한 표본 수를 계산하고 합이 목표에 모자라면 `target.shortfall.decision`을 요구해요.
- **HTML 캔버스와 Figma 보드로 그려요.** 개인용과 공유용 HTML이 나오고 Figma는 화면 캡처, 결론, 근거 세 열로 가로 배치해요. 세 열의 높이가 비슷하도록 구획을 나눴어요.

## [0.99.0] - 2026-10-18

아키텍처 근거의 excerpt가 실제 줄과 맞는지 확인하게 했어요. 인터뷰에서 평가까지 이어지는 흐름을 손보다가 찾은 버그 네 개도 고쳤어요 (#69, #70, #71, #73, #74). 앞으로 할 강화 작업의 설계 문서도 `docs/proposals/`에 올렸어요 (#72).

### Added

- **아키텍처 validate가 근거 excerpt를 실제 줄과 대조해요 (#74).** 전에는 파일이 있는지와 줄 번호가 범위 안인지만 봐서 코드가 바뀌어 줄이 밀려도 그냥 통과했어요. 근거 카드를 누르면 엉뚱한 줄로 가는 상태였어요.
  - public `code` 근거의 `excerpt`가 그 줄과 다르면 `CODE_EVIDENCE_EXCERPT_MISMATCH` 경고를 내요. 위아래 200줄에서 찾은 후보 줄 번호를 `candidates`에 가까운 순으로 실어요.
  - 오류가 아니라 경고예요. 이미 저장된 지도가 한꺼번에 막히지 않게 하려는 거예요.
  - 대조 로직은 `src/core/source-location.ts`로 뺐어요. 나중에 평가 근거 확인도 같은 코드를 쓸 거예요.
  - 이슈 #57을 닫았어요.
- **인터뷰에서 검증까지 강화하는 설계 문서 일곱 개를 올렸어요 (#72).** 검증이 구현 에이전트의 자기 보고에 기대는 자리를 줄이려는 묶음이에요. AC에 검증 방법 달기, AC 테스트 먼저 쓰기, 평가 근거를 파일 위치로 받기, diff 기반 드리프트와 서킷브레이커, 브라운필드 인터뷰에 코드 맥락 넣기, 머지 뒤 결과를 Memory로 돌려보내기가 들어 있어요. 순서와 문서끼리 겹치는 자리는 `docs/proposals/README.md`에 정리했어요.

### Fixed

- **`execute.driftThreshold` 설정이 실제로 먹어요 (#73).** `gestalt.json`의 execute 설정과 `GESTALT_DRIFT_THRESHOLD`가 엔진까지 전달되지 않아서 드리프트 임계값이 늘 상수 0.6으로 돌았어요. 이제 엔진이 설정을 받아 실행과 진화 단계에 넘겨요. 재실행할 태스크를 고를 때도 같은 임계값을 써요.
  - 문서는 기본값을 0.3으로 적고 있었어요. 실제 기본값은 측정 근거가 있는 0.6이라 README와 `docs/configuration.md`, `docs/03-execute.md`를 0.6으로 고쳤어요.
  - `GESTALT_DRIFT_THRESHOLD`를 0.3으로 설정해 둔 경우 이번 버전부터 그 값이 적용돼요. 그러면 retrospective가 전보다 자주 떠요.
- **evolve 패치로 AC를 추가해도 평가가 막히지 않아요 (#71).** 평가 프롬프트는 계획 때의 AC 목록을 보여주는데 서버는 패치된 현재 스펙의 AC 수로 검증해서 프롬프트에 없는 AC까지 검증하라고 요구했어요. 이제 프롬프트도 현재 스펙의 AC를 보여줘요. 새로 생겨 분류가 없는 AC는 `(unclassified)`로 표시해요.
- **evolve 뒤 재평가 점수가 Memory 실행 기록에 남아요 (#70).** `addExecution`이 같은 세션을 건너뛰어서 `.gestalt/memory.json`의 `executionHistory`가 첫 평가 점수에 멈춰 있었어요. 같은 세션이면 덮어쓰는 `upsertExecution`을 더했어요.
- **스펙 생성기가 스키마 검증을 거친 결과를 돌려줘요 (#69).** 검증은 통과시키고도 검증 전 객체를 돌려줘서 옛 `ambiguityScore`를 `resolutionScore`로 바꾸는 변환이 결과에 실리지 않았어요.

### 검증 범위

- PR 여섯 개 모두 CI 네 칸(ubuntu와 macOS, Node 22와 24)을 통과했어요.
- 구현과 머지는 오르카 하위 워크트리 워커에게 맡겼어요. 서로 같은 파일을 안 건드리게 나눠서 병렬로 돌렸어요.

### 남긴 것

- 설계 문서의 나머지 작업은 이번 버전에 안 들어갔어요. `docs/proposals/README.md`의 순서대로 이어서 해요.
- 로컬 git이 2.28보다 낮으면 `pnpm test`에서 테스트 200여 개가 실패해요. 테스트 헬퍼(`tests/helpers/fake-repo.ts`)가 `git init -b`를 써서 그래요. CI에는 영향이 없어요.

## [0.98.0] - 2026-10-16

아키텍처 지도를 폰에서도 확대해 볼 수 있게 했고 처음 열었을 때 카드가 바로 읽히게 바꿨어요 (#68).

### Added

- **폰에서 두 손가락으로 확대하고 축소해요.** 두 손가락 가운데를 기준으로 배율이 바뀌어요. 핀치를 끝낸 직후에는 카드가 눌리지 않아요.
- **폰 화면(560px 이하)에도 확대, 축소 버튼과 맞춤 버튼이 떠요.** 전에는 숨겨져 있었는데 이제 오른쪽 아래에 지도 앱처럼 떠요.
- **빈 곳을 두 번 탭하거나 더블클릭하면 그 자리가 1.6배 커져요.** 카드를 두 번 누르면 전처럼 한 단계 안으로 들어가요.

### Changed

- **전체를 다 넣으면 글자가 안 읽히는 그림은 75%로 열어요.** 왼쪽 위부터 보여줘요. 전에는 데스크톱 59%, 폰 45%로 열렸어요. 전체를 보려면 맞춤 버튼을 누르면 돼요.
- **위쪽이 400px 넘게 빈 열은 통째로 위로 올려요(`liftColumns`).** 카드 간격은 그대로예요. 옛 그림 다섯 개는 카드 위치가 전과 같아요.
- **안내 문구는 처음 끌거나 확대할 때 이번 화면에서만 숨어요.** 닫기 버튼을 눌러야 다시 안 뜨게 저장되는 건 그대로예요.

### 검증 범위

- CI 네 칸(ubuntu와 macOS, Node 22와 24)이 모두 통과했어요.
- 폰 크기(390×844, 터치)로 띄워 핀치와 한 손가락 이동, 두 번 탭, 버튼 세 개를 직접 눌러봤어요.

## [0.97.0] - 2026-10-15

`architecture` 스킬에 그림 종류 네 개를 더했어요. [cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design)의 다이어그램 분류를 참고했어요. 원문을 옮기지 않고 우리 IR로 그릴 수 있는 것만 골랐어요 (#66).

### Added

- **상태 흐름(`shape: "lifecycle"`)을 그려요.** 도메인 흐름의 `state`, `terminal`, `path`로 진행 레일, 대기와 복구, 끝 상태 세 띠를 나눠요. 정상 완료와 취소, 실패를 가르려고 terminal step에 optional `outcome`을 더했어요.
- **render를 다시 돌리면 구조 변경(delta) 그림이 따로 나와요.** 지난 IR과 비교해 `<view>.delta.html`과 `<view>.delta.shared.html`을 새로 써요. 바뀐 내용은 `ADDED`, `REMOVED`, `CHANGED`, `MOVED`, `REWIRED`로 한 줄씩 보여요.
  - opt-in이 아니에요. render 응답에 `delta` 필드가 늘 붙고 `status`는 `no_previous`, `unchanged`, `created`, `failed` 중 하나예요.
  - delta 쪽에서 실패해도 메인 render는 그대로 나가요.
- **서비스 블루프린트(`shape: "blueprint"`)를 그려요.** 정상 흐름 단계를 열로, 고객 행동과 프론트스테이지, 가시선, 백스테이지, 지원을 층으로 둬요. 칸은 근거 있는 엣지로만 채우고 근거가 없으면 비워 둬요.
- **테이블 관계(`shape: "er"`)를 그려요.** `db_table`에 optional `columns`를 달 수 있어요. 외래 키 선은 코드나 스펙 근거면 실선, 문서 근거면 점선이에요. 근거가 없으면 선 대신 `FK?` 배지를 달고 `auto:fk` 질문을 남겨요.
- **네 그림 모두 기존 IR과 출력을 깨지 않게 붙였어요.**
  - 새 필드는 전부 optional이고 공유본 가림(`redactForSharing`)도 거쳐요.
  - 질문별 그림 셋은 projection을 적어야 그려요. 새 그림이 없는 IR의 메인 HTML 출력은 바이트 단위로 이전과 같아요.
  - 예산을 넘겨도 render를 막지 않고 경고만 내요(`LIFECYCLE_OVER_BUDGET`, `DELTA_OVER_BUDGET`, `BLUEPRINT_OVER_BUDGET`, `ER_OVER_BUDGET`).

### Changed

- **재실행 때 지난 질문별 그림을 이어 싣는 조건을 검증기와 같게 맞췄어요.** 상태 흐름은 `state`를 단 단계가, 서비스 블루프린트는 갈림길이 아닌 단계가 남은 흐름을 가리켜야 해요. ER은 가리킨 노드가 이번에도 `db_table`이어야 해요. 어긋나면 그 그림만 버려서 render 전체가 막히지 않아요.
- **`SKILL.md`의 질문별 그림 선택표에 세 모양을 더했어요.** 비슷한 그림끼리 고르는 기준도 적었고 `delta.status`별로 어떻게 보고할지 Step 8에 넣었어요. `references/projections.md`, `domain-flow.md`, `rerun.md`와 `docs/architecture-view.md`도 함께 맞췄어요.

### 검증 범위

- `pnpm gate`가 통과했어요. 테스트 파일 263개에서 4691개가 통과했고 1개는 skip이에요. CI는 네 칸(ubuntu와 macOS, Node 22와 24) 모두 통과했어요.
- 로컬 리뷰를 8라운드 거쳤어요. 리뷰어 7명과 정합 심급이 봤어요.
- 헤드리스 크롬으로 라이트, 다크, 공유본을 찍어 겹치거나 잘린 곳이 없는지 확인했어요.

### 남긴 것

- label을 바꾸면 병합 키가 달라져서 delta에 `REMOVED`와 `ADDED` 두 줄로 나와요. 이름만 바꾸려면 `displayName`을 쓰면 돼요.
- 본인용 delta 파일을 쓴 뒤 공유본 쓰기에서 실패하면 두 파일이 서로 다른 실행의 것이 될 수 있어요.
- delta가 `unchanged`면 지난 delta 파일을 지우지 않아요. 마지막으로 구조가 바뀐 실행의 기록으로 남겨요.

## [0.96.0] - 2026-10-15

[addyosmani/agent-skills](https://github.com/addyosmani/agent-skills)(MIT)에서 아이디어 네 가지를 가져왔어요. 원문을 옮기지 않고 gestalt 구조와 어투에 맞춰 새로 썼어요 (#65).

### Added

- **`doubt` 스킬을 추가했어요.** 만드는 중에 내린 결정 하나를 맥락 없는 서브에이전트에게 넘겨 반박부터 받아요. 작성자의 추론은 빼고 산출물과 계약만 넘겨요. 돌아온 의견은 반영, 근거 있는 기각, 정보 부족 셋으로 나눠요. 세 회차 안에 멈춰요.
  - 자동으로 띄우는 건 되돌리기 어려운 작업과 보안 성질 주장, 낯선 코드에서 분기 로직을 바꿀 때뿐이에요.
  - 메인 세션 전용이에요. role agent나 페르소나, 다른 스킬 안에서 도는 서브에이전트는 이 스킬을 돌리지 않고 의심 요청 블록을 붙여 메인 세션에 올려요.
  - 다 만든 뒤의 판정은 `continuity-judge`, PR 단위 검토는 `review`가 그대로 맡아요.
- **스킬 description끼리 헷갈리는지 보는 검사(`pnpm verify:skill-confusion`)를 gate에 넣었어요.** description과 트리거를 문자 bigram TF-IDF로 비교해요. 두 스킬의 유사도가 0.5를 넘거나, 예시 요청이 자기 스킬을 1위로 뽑는 비율이 0.95 아래면 실패해요. 트리거는 자기 문서에서 빼고 재서 답을 미리 보는 일이 없게 했어요. 예시 요청은 스킬마다 두세 개씩 `tests/fixtures/skill-routing-prompts.json`에 적어뒀어요. 예외 목록이나 건너뛰기 옵션은 없어요.
- **절차 스킬 일곱 개에 "단계를 건너뛰고 싶어질 때" 표를 붙였어요.** `review`, `ship`, `review-reply`, `review-loop`, `local-pr`, `execute`, `pr`이에요. 에이전트가 단계를 건너뛸 때 댈 법한 말과 그 단계가 왜 있는지를 나란히 적었어요. 반박에는 각 스킬 본문에 이미 있는 절과 수치만 썼어요.
- **WebFetch 디스크 캐시 훅을 추가했어요. 기본은 꺼져 있어요.** `gestalt.json`의 `webFetchCache.enabled`나 `GESTALT_WEBFETCH_CACHE=1`로 켜요. 결과를 레포 밖 `~/.cache/gestalt/webfetch-cache/`에 저장해두고 다음 요청 때 원본 서버에 조건부 요청을 보내 304가 올 때만 저장본을 돌려줘요. 리다이렉트는 따라가지 않고 저장한 지 24시간이 지난 항목은 쓰지 않아요. 캐시 키는 URL과 prompt를 함께 써요. WebFetch 결과는 prompt마다 다르기 때문이에요. 런처는 Node 없이 bash와 jq, curl로만 돌아요. 도구가 하나라도 없으면 그냥 통과해요. 자세한 동작은 [`docs/webfetch-cache.md`](./docs/webfetch-cache.md)를 보면 돼요.

### Changed

- **스킬 description 열두 개를 다시 썼어요.** 새 혼동 검사를 통과시키려고 손봤어요. `agent`, `build-graph`, `execute`, `interview`, `spec` 다섯 개는 영어였는데 한국어 요청과 겹치는 글자가 없어 순위가 밀렸어요. 그래서 한국어로 바꿨어요. 다른 스킬로 가라는 안내는 모두 남겼어요.
- **등록 에이전트 없이 서브에이전트에 판단을 맡길 때도 tier를 고르게 했어요.** 지금까지 `agent-model.md`의 "등록 에이전트가 없는 자리" 절은 `tierModels.frugal`만 뽑게 적혀 있었어요. 이제 모아서 정리하는 일이면 `frugal`을 쓰고 판단이나 리뷰가 필요한 일이면 "작업별 model과 effort 세트" 표에서 tier를 골라 같은 `tierModels`에서 읽어요. `doubt`의 반박 리뷰어가 이 경로를 써요.

## [0.95.0] - 2026-10-11

### Added

- **`architecture` 스킬에서 `screen` 노드에 화면 캡처(`capture`)를 달 수 있어요 (#64).** 흐름 카드에 단계 이름만 있어서 어떤 화면인지 알려면 앱이나 코드를 따로 열어야 했어요.
  - `image`는 png, jpeg, webp data URI이고 120,000자를 넘으면 스키마가 거부해요. `capturedAt`, `env`, `source`(`browser`나 `figma`)는 꼭 적고 `commit`은 선택이에요. `screen`이 아닌 노드에 달아도 거부해요.
  - 캡처가 있는 단계는 흐름 카드 아래에 176x110 썸네일이 서요. 누르면 단계 서랍이 열리고 화면 서랍에도 같은 캡처가 보여요. 갈림길 마름모에는 썸네일이 안 서요.
  - 공유용(shared) 산출물에서는 캡처와 썸네일이 통째로 빠져요. 레이아웃을 썸네일 없이 다시 계산해서 빈 자리도 안 남아요.
  - 캡처가 없는 IR의 출력은 바이트 단위로 이전과 같아요.
- **스킬에 3-5 화면 캡처 절을 넣었어요.** 기본은 안 달고 사용자가 원할 때만 해요. 찍는 곳은 dev나 qa의 테스트 계정으로 한정하고 개인정보가 보이는 화면은 미해결 질문으로 남겨요. 이미지는 컨텍스트에 올리지 않고 스크립트로 IR에 바로 끼워요. 재실행할 때는 지난 `capture`를 이어받고 낡았을 수 있으면 다시 찍을지 물어요.

### Changed

- **`gestalt-develop`의 analyst, developer, qa 에이전트가 `model`을 별칭으로 박지 않고 `ges_status`의 `tierModels.standard`를 읽어요.** 세 에이전트는 `ges_agent list`에 안 뜨는 프로젝트 전용이라 직접 읽게 했어요. effort는 medium이고 developer는 요구사항이 열려 있거나 파일 여러 곳에 걸치면 frontier와 high로 올려요. 0.94.0에서 손대지 않고 남겼던 자리예요. 별칭이 다시 박히는지는 테스트가 막아요.

### 검증 범위

- `pnpm gate`가 통과했어요. 테스트 4497개가 통과했고 1개는 skip이에요. CI는 네 칸(ubuntu와 macOS, Node 22와 24) 모두 통과했어요.
- 실제 서비스의 현장 등록 퍼널 화면 9개를 찍어 IR에 넣고 이 코드로 렌더해 브라우저에서 확인했어요. 화면 서랍, 단계 서랍, 썸네일 클릭이 동작했고 shared 출력에는 이미지가 하나도 없었어요.

### 남긴 것

- 썸네일 틀이 176x110이라 세로로 긴 화면은 작게 보여요.
- 전이선이 썸네일 위를 지나가는 자리가 있고 일부 선 라벨이 썸네일과 겹쳐요. 라벨 위치는 이번에 손대지 않았어요.
- 캡션의 촬영 시각이 UTC로 나와요.
- 기존 사용자는 `/plugin install gestalt@gestalt`로 플러그인을 갱신해야 새 스킬 내용이 보여요.

## [0.94.0] - 2026-10-10

### Added

- **`ges_agent list` 응답에 에이전트별 `tier`와 해석된 `model`을 실었어요 (#63).** 서브에이전트를 띄울 때 `model`을 생략하면 세션 모델(opus)을 물려받는데, 메인이 스폰 전에 tier를 싸게 알 방법이 없었어요. `get`은 시스템 프롬프트가 딸려오고 `list`에는 tier가 없었거든요.
  - `tier`가 없는 에이전트는 `standard`로 보고 `model`은 `tierModels`로 풀어요. `plugin/agents` 소속인 continuity-judge와 proximity-worker가 빠지지 않게 `principle` 그룹을 추가했어요.
- **`handoff` 스킬을 새로 넣었어요.** 서브에이전트, 같은 워크트리 터미널 워커, 하위 워크트리, 독립 워크트리 중 어디에 맡길지 고르고 `model`과 `effort`를 한 쌍으로 실어 넘겨요. 오르카가 있으면 워크트리 위임은 오르카를 먼저 써요. "핸드오프"나 "워크트리로 넘겨" 같은 말에 자동으로 발동해요.
- **`verify:rules`가 SKILL.md의 `Agent {` 블록에서 `model:`과 `effort:` 누락을 막아요.** 생략하면 세션 모델과 effort를 물려받아 비용이 새서요. 한 줄 꼴 호출은 대상이 아니에요.

### Changed

- **작업별 `model`과 `effort` 기준표를 `agent-model.md`에 넣었어요.** 일의 성격마다 tier와 effort를 쌍으로 골라요. 재시도할 때는 둘 중 하나만 올려요. haiku에 effort를 줄 수 있는지는 호출 경로마다 달라요. Agent 도구는 받고 오르카 `worker-start`는 `invalid_argument`로 거절해요.
- **SKILL.md의 Agent 블록 19개에 effort를 지정했어요.** 분류는 low, 문서와 윤문은 medium, 판정은 high예요. 스폰 전에 `ges_agent list`를 한 번 불러 `model`을 확보하는 절차도 `agent-model.md`에 적었어요.
- **`execute`, `dispatch`, `gestalt-develop`에서 `handoff`로 가는 안내를 넣었어요.** `dispatch`는 같은 브랜치 안의 병렬 쪼개기로 범위를 좁혔고 티켓이나 브랜치, PR 단위로 끝나는 일은 `handoff`로 보내요. `gestalt-develop`에는 분석 뒤 맡길 곳을 가르는 Phase 1.5가 생겼어요.
- 프로젝트 `CLAUDE.md`에서 `ls`로 보이는 디렉토리 목록을 덜어내고 MCP 기동 경로와 버전 알림 규칙을 `scripts/CLAUDE.md`와 `src/mcp/CLAUDE.md`로 옮겼어요.

### 검증 범위

- `pnpm gate`가 통과했어요. 테스트 4483개가 통과했고 1개는 skip이에요. CI는 네 칸(ubuntu와 macOS, Node 22와 24) 모두 통과했어요.
- 오르카에서 `handoff` 우회 4단계를 sonnet과 low로 끝까지 돌렸어요. 터미널 머리글에 "Sonnet 5.5 with low effort"가 떴고 접수증에 `turn_started`가 찍혔어요. `--worktree new-top-level`은 부모 없는 독립 워크트리를 만들었어요.
- haiku에 effort를 주면 `worker-start`가 거절하고 워크트리도 만들어지지 않는 걸 확인했어요.

### 남긴 것

- `agent-model.md` 표의 effort 값은 시작값이에요. 측정으로 검증하지 않았어요. 일주일쯤 뒤 review 스킬의 `model` 누락률(기준 23%, 1420개 중 329개)을 다시 재볼 계획이에요.
- 우회 경로의 워커는 auto mode로 뜨고 `worker-start`의 워커는 bypass permissions로 떠요. 둘의 권한이 달라서 `handoff` 본문에 적어뒀어요.
- `gestalt-develop`의 세 에이전트가 `model: "opus"`를 하드코딩한 건 이번에 손대지 않았어요.
- 기존 사용자는 `/plugin install gestalt@gestalt`로 플러그인을 갱신해야 새 스킬이 보여요.

## [0.93.2] - 2026-10-10

### Changed

- **`tienne-voice` 출력 스타일의 자가점검과 금지 목록에 C-11(연결어미 뒤 쉼표)을 넣었어요 (#62).** 응답에서 제일 자주 걸리는 S1인데 둘 다에 없어서 모델이 점검할 때 보지 못했어요.
  - 자가점검은 19항목에서 20항목이 되고 금지 목록은 32개에서 33개가 돼요. 생성되는 파일은 201바이트 늘어요.
  - `pnpm build:output-style`로 홈의 스타일 파일을 다시 뽑아야 반영돼요.

### 검증 범위

- 응답 160개에 `humanize-scan --register chat`을 돌렸어요. 글자 1천 자당 C-11이 2.77건에서 2.00건으로 줄었어요. 95% 구간이 -1.41~-0.14예요.
- 게이트 항목만 넣은 조건은 2.16건이고 구간이 0을 걸쳐서 효과를 말하기 어려웠어요. 그래서 둘 다에 넣었어요.
- C-11 말고 걸린 S1은 응답당 0.12건으로 그대로예요. 응답 길이와 문장 길이도 같았어요.
- CI는 네 칸(ubuntu와 macOS, Node 22와 24) 모두 통과했어요.

### 남긴 것

- C-11은 사라지지 않아요. 응답 40개 중 27개에 남았어요.
- 금지 줄에 고침 예시를 손으로 붙이면 1.46건까지 내려갔지만 이 변경과 구간이 겹쳐서 넣지 않았어요. 생성 줄에 예시를 싣는 방법은 따로 정해야 해요.
- 모델은 sonnet 하나로만 봤어요.

## [0.93.1] - 2026-10-10

### Changed

- **`review`와 `architecture` 스킬의 조건부 단계 본문을 `references/`로 옮겼어요 (#61).** 스킬은 호출하는 순간 `SKILL.md` 전체가 컨텍스트에 올라가서 이후 모든 턴에 다시 전송돼요. 특정 조건에서만 도는 단계가 조건이 안 맞는 실행에서도 매 턴 비용으로 남고 있었어요.
  - `review`는 1.02단계(참조 후보 수집), 1.03단계의 직전 라운드 코멘트 모으기, 1.04단계(연관 PR 확정)를 옮겼어요. `SKILL.md`는 169,381바이트에서 147,021바이트가 돼서 호출할 때 올라가는 양이 약 72k에서 63k 토큰으로 줄어요.
  - `architecture`는 도메인 흐름, 재실행, 하네스 레포 규칙, 질문별 그림, 분석 합치기, 지식 문서 지도를 옮겼어요. `SKILL.md`는 115,172바이트에서 약 86k바이트가 돼서 약 53k에서 40k 토큰으로 줄어요. 스킬 목록에 상시 올라가는 `description`도 1,273바이트에서 약 640바이트로 줄였어요.
  - 본문 자리에는 헤딩과 조건 문단, 파일 링크 한 줄만 남고 조건이 맞을 때만 그 파일을 읽어요. 토큰 수는 바이트 비율로 추정한 값이에요.
- `review` 스킬에서 이력성 문장 세 개를 지웠어요 (#61). 과거 PR 재현 셋에 하나라는 경고와 중앙값 10분 근거, 조건이 지금도 바뀌지 않았다는 확인 문장이에요. 실행하는 모델이 판단에 쓸 정보가 아니라서 이유만 남겼어요.
- 스킬 본문을 헤딩으로 잘라 읽던 테스트가 `loadSkillBody`로 `references/` 링크를 원래 자리에 펼쳐서 읽어요 (#61). 단언은 바꾸지 않았어요.

### 검증 범위

- CI는 네 칸(ubuntu와 macOS, Node 22와 24) 모두 통과했어요.
- 로컬에서 typecheck, lint, format:check, `verify:rules`, `verify:routing`, 빌드와 `verify:plugin`이 통과했어요.

### 남긴 것

- 모델이 실제 PR 리뷰에서 `references/` 파일을 제때 여는지는 확인하지 못했어요. 조건이 맞는 PR로 한 번 돌려봐야 해요.
- output style 자가점검 19항목의 중복 정리는 어투 실험이 필요해서 이번에 넣지 않았어요.

## [0.93.0] - 2026-10-10

### Added

- **도메인 흐름의 전이에 `trigger`와 `condition`을 따로 적을 수 있어요 (#60).** 전이 글자가 `label` 한 칸뿐이라 사용자가 누른 버튼과 갈리는 조건이 섞였어요. 선결제 B2C "주문 변경" 시안처럼 화면을 화살표로 잇고 그 위에 누른 것과 조건을 따로 보이려고 나눴어요.
  - 둘 다 선택 필드이고 비어 있지 않은 문자열이어야 해요. 하나라도 있으면 `label`은 서랍의 메모 줄로 내려가요. 둘 다 없으면 `label`을 예전처럼 그려요.
  - 공유본에서는 두 필드에 든 계정 ID도 `label`처럼 가려요.
  - `schemaVersion`은 `1.0.0` 그대로예요. 기존 IR은 고치지 않아도 통과해요.
- **단계에 `kind: 'decision'`을 더해 갈림길을 마름모로 그려요 (#60).** 마름모에서 나가는 전이는 `condition`으로 갈려요. 가로로 같은 줄이면 오른쪽 꼭짓점에서, 다른 줄이면 위나 아래 꼭짓점에서 나가요.
  - `decision`에 `terminal: true`를 같이 쓰면 검증이 거부해요.
  - 자동 질문 `auto:branch:<단계 id>`는 나가는 전이가 하나뿐인 갈림길에, `auto:condition:<전이 id>`는 근거가 있는데 조건이 없는 갈림길 전이에 떠요. `auto:dead-end`는 나가는 전이가 없는 갈림길도 봐요.
- **행위자가 한 명뿐인 흐름도 어색하지 않게 놓아요 (#60).** 왼쪽 머리 열 대신 위쪽에 얇은 띠를 두고 단계를 그 아래에 놓아요.
- **JSON Schema에 빠져 있던 `flowStep.terminal`과 `flowTransition.actors`를 채웠어요 (#60).**

### Changed

- `trigger`나 `condition`이 있는 흐름은 열 간격이 56px에서 56~168px로 글자 길이에 맞춰 늘어나요 (#60). 같은 열에 놓일 단계는 `steps`에 적은 순서로 갈라요.
- 새 CSS와 클라이언트 코드는 흐름에 갈림길, `trigger`, `condition`, 한 명짜리 행위자가 있을 때만 실어요. 행위자가 둘 이상인 기존 흐름은 HTML이 바이트까지 같아요 (#60).

### 검증 범위

- `pnpm gate`가 통과했어요. 253개 파일에서 테스트 4454개가 통과했고 1개는 건너뛰었어요.
- 이 레포를 `harness-pipeline` 흐름(14단계, 전이 17개, 갈림길 3개)으로 그려 브라우저에서 마름모와 전이 글자를 확인했어요.
- CI는 네 칸(ubuntu와 macOS, Node 22와 24) 모두 통과했어요.

### 남긴 것

- 행위자가 정확히 한 명인 흐름은 새 필드를 안 써도 배치와 마크업이 바뀌어요. 머리 열이 없어지고 위쪽 띠가 생기고 갈림길용 CSS가 실려요.
- 줄기를 같이 쓰는 전이에서는 글자가 어느 선 것인지 헷갈리는 자리가 있어요. 168px보다 긴 `trigger`는 이웃 칸을 덮을 수 있어요.
- 이전 버전 서버는 새 필드를 조용히 떼어내요. `trigger`, `condition`, `decision`을 쓴 IR은 이 버전을 설치한 뒤에 MCP로 검증하고 그릴 수 있어요.

## [0.92.0] - 2026-10-06

### Added

- **순서도에 단계별 카드와 따라가기 보기를 붙였어요 (#58).** 참여자가 많은 순서도는 가로로 화면 몇 배 폭까지 길어졌어요. 이 레포 지도의 "인터뷰에서 스펙, 실행까지의 순서"는 메시지 36개에 참여자 11명이라 한 화면에 안 들어왔어요.
  - 순서도 위에 순서도, 단계별 카드, 따라가기 보기 전환이 생겼어요. 처음엔 지금 순서도가 그대로 나와요.
  - 단계별 카드는 구간마다 카드 한 장에 그 구간 참여자만 세운 작은 순서도를 넣어요. 한 줄이 1280px를 넘으면 다음 줄로 내려요.
  - 따라가기는 순서도 참여자만으로 만든 작은 지도에서 메시지를 한 단계씩 짚어요. 열은 호출 깊이이고 지금 단계 화살표만 주황 점선으로 흘러요. 이전, 재생, 다음 단추와 ←, → 키, 오른쪽 단계 목록으로 옮겨요.
  - 화살표 키는 포커스가 보기 바나 단계 목록, 지도 안에 있거나 아무 데도 없을 때만 먹어요. 재생 중에는 낭독을 끄고 멈추면 다시 켜서 마지막 단계도 읽혀요.
  - 새 마크업과 CSS, 스크립트는 sequence 그림이 있을 때만 실어요. 그래서 그 밖의 그림은 HTML이 바이트까지 같아요.
- **sequence 그림에 선택 필드 `phases`를 더했어요 (#58).** 구간은 `{ id, label, from, to }`이고 `from`과 `to`는 메시지 id예요. 안 적으면 맨 위 참여자가 지금 구간에서 처음 만나는 대상을 부르는 자리에서 자동으로 잘라요.
  - 구간은 첫 메시지부터 마지막 메시지까지 빈틈도 겹침도 없이 적어야 해요. 어기면 `DUPLICATE_PHASE_ID`, `PROJECTION_PHASE_MESSAGE_NOT_FOUND`, `PROJECTION_PHASE_REVERSED`, `PROJECTION_PHASE_OVERLAP`, `PROJECTION_PHASE_GAP`으로 거부해요.
  - 없는 메시지를 가리킨 구간이 있으면 빈틈과 겹침 검사는 건너뛰어요. 멀쩡한 이웃 구간에 엉뚱한 오류가 붙지 않게 하려고요.
  - 분석을 합칠 때 메시지 id가 바뀌면 구간의 `from`과 `to`도 따라 바뀌어요.
  - 스킬에는 하네스 순서도는 `phases`를 직접 적고 `label`은 "요구사항 인터뷰"처럼 사람이 읽는 단계 이름으로 쓰라고 넣었어요. 모든 호출이 한 진입점을 거치면 자동 분할이 구간 하나로 뭉쳐서요.

### 검증 범위

- 로컬 리뷰를 세 라운드 돌렸어요. 1라운드 18건, 2라운드 4건을 반영했고 3라운드는 이슈 없이 통과했어요.
- 이 레포 지도의 순서도 세 개에 `phases`를 적어 브라우저에서 세 보기를 확인했어요. 다크와 라이트 테마, Enter로 보기 전환, ←와 → 이동, 목록 클릭을 봤어요.
- 테스트 4414개가 통과했고 CI는 네 칸 모두 통과했어요.

### 남긴 것

- 고른 보기는 주소에 안 남아서 새로고침하면 순서도로 돌아와요.
- 마지막 단계 낭독은 Chrome과 Firefox 기준으로 확인했어요. Safari와 VoiceOver 조합은 실기기로 아직 안 봤어요.
- 성능 리뷰 의견 하나는 미뤘어요. 지금 크기의 순서도에서는 체감 차이가 없어서요.

## [0.91.0] - 2026-10-05

### Added

- **아키텍처 그림의 카드, 선, 레인 제목이 무엇인지 설명을 보여줘요 (#56).** 카드에는 이름과 종류 칩만 있어서 스킬이나 MCP 도구가 무슨 일을 하는지 카드만 보고는 몰랐어요. 일반 선과 레인 제목은 눌러도 반응이 없었어요.
  - `description`이 있는 카드는 이름 밑에 설명 한 줄이 붙고 넘치면 말줄임으로 잘라요. 전체 문장은 툴팁과 서랍에 실려요. 설명 줄만큼 카드가 18px 높아져서 레이아웃과 질문별 그림 세 모양이 같은 판정으로 높이를 계산해요. 공백뿐인 설명은 없는 것으로 쳐요.
  - 카드 서랍은 설명, 이 종류는, 들어오는 연결과 나가는 연결, 출처 순으로 바꿨어요. 연결을 누르면 그 카드로 이동해요.
  - 일반 선과 레인 제목도 클릭이나 Enter, Space로 서랍을 열어요. 선 서랍에는 연결 종류 설명과 양 끝 카드, 근거가 나오고 레인 서랍에는 그 칸이 무엇인지와 칸의 카드 목록이 나와요.
  - 팩마다 카드 종류와 레인, 연결 종류에 설명 문장(`about`)을 달았어요. 레인과 연결 종류는 필수라서 팩을 새로 만들면 이 필드를 채워야 타입 검사를 통과해요.
  - MCP 도구는 새 종류를 만들지 않고 설명만 붙였어요.
- **`description`이 빈 노드가 있으면 validate가 경고를 내요 (#56).** `NODE_DESCRIPTION_MISSING` 경고 하나에 해당 `nodeIds`를 묶어 `warnings`에 실어요. 에러가 아니라서 render는 막지 않아요. 스킬 지시문에는 노드마다 설명을 한 줄씩 쓰라는 규칙을 넣었어요. 스킬은 SKILL.md 프런트매터, MCP 도구는 도구 설명, 에이전트는 AGENT.md에서 가져와 줄여요.

### 검증 범위

- 브라우저에서 이 레포 지도(노드 110개, 엣지 145개)를 그려 카드 설명 줄과 카드, 선, 레인 서랍, 키보드 동작을 확인했어요.
- 테스트 4342개가 통과했고 CI는 네 칸 모두 통과했어요.

### 남긴 것

- 레거시 HTML 해시를 다시 뽑았어요. 안내 문구와 카드 높이만 바뀐 걸 확인했어요.
- 설명을 단 기존 그림은 카드 높이가 달라져서 좌표가 바뀔 수 있어요.

## [0.90.1] - 2026-10-05

### Fixed

- **`/architecture` 스킬이 연관 레포를 원격 기본 브랜치 기준으로 읽어요 (#55).** 사용자가 체크아웃해 둔 연관 레포를 지금 상태 그대로 읽어서 그 레포가 기능 브랜치에 있거나 pull을 안 했으면 그 시점 코드로 그림이 나왔어요. 어느 브랜치를 읽었는지도 안 남았어요.
  - 사용자 클론은 `git fetch origin`으로 원격 ref만 갱신해요. 지금 체크아웃이 원격 기본 브랜치와 다르면 `~/.gestalt/architecture/worktrees/` 아래 분리 워크트리를 만들어 거기서 읽어요. 사용자 브랜치와 작업 트리는 안 건드려요.
  - fetch가 실패하면 지금 체크아웃을 읽고 읽은 브랜치 이름을 미해결 질문으로 남겨요.
  - 캐시 클론은 "기본 브랜치로 맞춰"라고만 적혀 있어서 명령을 세션이 알아서 골랐어요. 이제 `fetch --depth 1 origin HEAD` 뒤 `reset --hard FETCH_HEAD`로 맞춰요. shallow 클론이라 `git pull`은 안 써요.

### 검증 범위

- 임시 레포로 문서의 명령을 그대로 돌려봤어요. 캐시는 새 커밋까지 따라왔고 `feat` 브랜치에 있던 사용자 클론은 그대로인 채 워크트리에서만 최신 `origin/main`이 열렸어요.
- 테스트 4306개가 통과했고 CI는 네 칸 모두 통과했어요.

### 남긴 것

- 어느 커밋을 읽었는지 IR의 `repos`에 남기는 건 뺐어요. 스키마와 검증 코드까지 같이 바꿔야 해서 따로 하려고요.
- 워크트리 경로에 폴더는 있는데 워크트리로 등록이 안 된 경우는 문서에 처리가 없어요.

## [0.90.0] - 2026-10-05

### Added

- **SKILL.md의 `triggers`로 스킬 라우팅 표를 뽑아요 (#54).** `triggers`는 파서가 읽기만 하고 아무도 안 써서 `proactive-routing.md` 스킬 표의 예시 문구와 따로 놀았어요. 이제 `pnpm build:routing`이 각 스킬의 `triggers`와 `routing.note`로 표를 다시 써요.
  - frontmatter에 선택 필드 `routing`을 새로 뒀어요. 이 필드가 있는 스킬만 표에 실려요. `solve`의 "해결해줘"처럼 넓은 트리거가 설치된 모든 레포에서 자동으로 걸리지 않게 스킬마다 고르게 했어요.
  - `verify:routing`이 표와 SKILL.md가 어긋나면 실패해요. `gate`와 `postbuild`에 걸었어요.
  - 한 스킬의 트리거가 다른 스킬 트리거 안에 그대로 들어 있으면 생성도 검사도 실패해요. 대소문자와 공백은 무시하고 같은 스킬 안에서 겹치는 건 안 봐요.

### Changed

- **`/architecture` 스킬의 description과 트리거를 0.89 기능에 맞췄어요 (#54).** 뷰 두 개뿐이던 0.88 기준이라 흐름 그림이나 질문별 그림, 웹 제품이 아닌 대상, 문서 지도 요청을 스킬 선택에서 놓쳤어요.
  - description에 입구 셋을 드러냈어요. 코드 구조 그림, 질문별 그림과 흐름 그림, 문서 지도와 손볼 문서 찾기예요. 근거 없이 다이어그램만 원하는 요청은 이 스킬이 아니라고 갈랐어요.
  - 트리거를 6개에서 28개로 늘렸어요.
  - 뷰를 물을 때 내부 이름 대신 풀어서 묻고 마지막 보고에서도 내부 용어를 풀어 쓰게 했어요.
- **라우팅 표의 스킬 줄 12개를 생성 표로 옮겼어요 (#54).** 줄마다 붙던 괄호 설명은 각 스킬의 `routing.note`로 옮겼어요. 예전엔 예시 문구 몇 개만 실렸는데 이제 `triggers` 전체가 실려요.

### Fixed

- **스킬끼리 겹치던 트리거 다섯 쌍을 정리했어요 (#54).** 겹침 검사를 처음 돌려서 나온 것들이에요.
  - `ship`에서 `review-loop`와 헷갈리던 "리뷰 반복"과 "리뷰 루프 돌려줘"를 뺐어요.
  - `review-loop`의 "PR 리뷰 계속 봐줘"는 "PR 계속 지켜봐줘"로, `brief`의 "경영진 보고"는 "경영진 보고 자료"로 좁혔어요.
  - `explain`의 "한테 설명"과 "에게 설명"이 `review`의 "주니어한테 설명하듯 리뷰"까지 잡아서 "해줘"를 붙였어요.

### 검증 범위

- `pnpm gate`를 통과했어요 (테스트 4306개, 스킵 1개). CI는 macOS와 Ubuntu에서 Node 22, 24 네 칸 모두 통과했어요.
- 처음 gate를 돌렸을 때 `verify:rules`가 라우팅 문서의 연결어미 쉼표 하나에 걸렸고 `explain` 스킬 테스트가 옛 트리거를 기대하다 실패했어요. 둘 다 고쳤어요.

### 남긴 것

- 표에 없는 스킬은 빠뜨린 게 아니에요. opt-in이라 `routing`을 안 둔 스킬은 일부러 안 실었어요.
- 첫 커밋(`3eca3d2`)만 체크아웃하면 `verify:routing`이 실패해요. 마커가 세 번째 커밋에서 들어가서요. 머지된 main에는 영향이 없어서 그대로 뒀어요.

## [0.89.0] - 2026-10-05

### Added

- **`/architecture` 스킬과 `ges_architecture` 도구가 생겼어요 (#53).** 세션이 코드와 맥락 소스를 훑어 근거 달린 IR을 쓰면 서버가 검증해서 단일 HTML로 그려요. 서버는 LLM을 부르지 않고 같은 입력이면 같은 바이트가 나와요.
  - 실선은 `code`나 `spec` 근거가 있을 때만 그려요. `doc`, `user`, `live` 근거는 점선이고 근거를 못 찾은 연결은 그리지 않고 미해결 질문으로 남겨요. 근거 없는 실선이 들어오면 IR 전체를 거부해요.
  - 액션은 `start`, `filter_tools`, `match_endpoints`, `validate`, `render`, `status`, `merge`, `scan_docs`, `link_docs`, `stale_docs` 열 개예요.
  - 다시 돌리면 이전 IR과 합쳐서 노드 id와 사람이 단 답을 그대로 물려받아요. 저장은 `.gestalt/architecture/`예요.
  - 본인용 `.html`과 공유용 `.shared.html`을 같이 써요. 공유본은 레포 밖 근거의 인용과 계정 ID를 가리고 문서 노드의 제목과 경로만 보여요.
- **웹 제품 그림을 전체 → 서비스 → 기능영역 → 화면으로 들어가며 봐요 (#53).** FE 호출과 BE 라우트는 method와 정규화한 경로로 맞춰요. 노드 하나를 고르면 위아래로 이어진 카드만 남기는 포커스도 있어요.
  - 도메인, CDN, 버킷, 클라우드 계정 같은 서빙 인프라를 따로 띠로 그려요. 실제 클라우드 조회 결과는 `live` 근거로 싣고 읽기 전용 명령만 받아요.
  - 따로 돌린 분석 여럿을 `merge`로 합쳐요. 충돌은 고르지 않고 질문으로 남겨요.
  - 마이크로 프론트엔드는 `micro_app`과 `loads` 엣지로 앱마다 서빙 경로를 나눠 그려요.
- **도메인 흐름(`flows`)을 행위자 줄과 단계로 그려요 (#53).** 단계 카드에서 기술 그림의 화면과 API로 건너갈 수 있어요.
- **하네스와 MCP 레포도 그려요 (#53).** `client`, `skill`, `agent` 노드가 생겼고 MCP 도구는 `endpoint`에 `protocol: "mcp"`로 달아요. SKILL.md와 AGENT.md 줄은 스킬과 에이전트 노드에서만 코드 근거로 쳐요.
- **어휘 팩과 질문별 그림이 생겼어요 (#53).** 노드 종류를 팩 일곱 개로 묶어서 새 카테고리는 팩만 더하면 돼요. 처음 보는 개념은 범용 `component`로 그려요. `sequence`, `dataflow`, `compare` 그림은 지도의 노드와 엣지를 id로 가리켜 같은 HTML 안에 그려요.
- **문서 레포를 기술 그림에 엮어요 (#53).** `scan_docs`가 문서의 근거 표시와 구멍 표시, 질문 안내 표를 뽑아요. `link_docs`가 기술 카드에 `describes` 점선으로 문서를 엮고 빈 곳과 오래된 곳, 어긋난 곳, 담당을 알려줘요. `stale_docs`는 바뀐 파일로 손볼 문서를 골라요.
- **의존성 `elkjs`를 더했어요 (#53).** 레이아웃을 결정적으로 계산하려고 넣었어요.

### 검증 범위

- 마지막 gate에서 테스트 4299개가 통과했어요.
- 팩 구조로 옮긴 뒤에도 기존 그림 다섯 종이 바이트까지 같은지 해시 스냅샷 테스트로 확인해요.
- 실제 레포는 레포 밖 복제본에서만 돌렸고 산출물과 수치는 넣지 않았어요.

### 남긴 것

- 공유본에서 공개 코드 근거의 인용은 그대로 실려요. 설정 문자열 같은 인용도 가릴지는 다음에 봐요.
- 신선도 히트맵, 팀 색 토글, 기간 비교 그림은 데이터만 있고 그림은 아직 없어요.

## [0.88.0] - 2026-10-03

> **올리기 전에 확인할 동작 변경**
>
> `ges_code_graph`의 질의 액션(`blast_radius`, `diff_radius`, `query`, `co_change`, `stats`)이 답하기 전에 그래프를 디스크에 맞춰요. 커밋 안 한 변경도 바로 반영돼요. 응답에 `freshness`가 붙고 이전 그래프로 답했으면 `stale`이 와요. 끄려면 호출마다 `refresh: false`, 프로세스 전체는 `GESTALT_NO_REFRESH=1`이에요 (#52).
>
> 업그레이드 직후 첫 질의는 한국어 색인을 다시 만들 일이 있어서 다시 파싱할 파일이 200개를 넘으면 `stale`(`reindex_pending`)로 답하고 재색인은 백그라운드로 넘겨요. 로컬 그래프 DB를 지울 필요는 없어요.

### Added

- **Claude Code 플러그인 훅이 코드 그래프 컨텍스트를 세션에 넣어줘요 (#52).** 지금까지는 에이전트가 `ges_code_graph`를 직접 불러야 그래프를 썼어요. 외부 도구 Graft에서 효과를 본 방식을 들여왔어요.
  - SessionStart에 레포 맵을, UserPromptSubmit에 프롬프트와 겹치는 위치를 최대 3개, Write나 Edit 뒤에 그 파일의 참조처와 co-change 상위 파일을 넣어요. co-change는 Graft에 없는 신호예요.
  - **기본은 꺼져 있어요.** 플러그인이 깔린 모든 레포의 모든 프롬프트에 걸리기 때문이에요. `gestalt.json`의 `codeGraph.hooks.enabled: true`나 `GESTALT_CODE_GRAPH_HOOKS=1`로 켜요. 그래프 DB가 없거나 꺼진 레포는 Node를 띄우지 않고 20~30ms에 끝나요.
  - 사용자 전역 설정은 건드리지 않고 플러그인 훅(`hooks/hooks.json`)만 써요. Claude만 지원해요.
  - 같은 세션에서 같은 위치는 다시 넣지 않아요. 판정은 줄 범위가 아니라 `파일#심볼이름`으로 해서 위에 줄이 늘어도 같은 심볼은 한 번만 들어가요.
  - 새 bin `gestalt-hook`이 이 훅의 엔트리예요. 매 프롬프트마다 뜨는 프로세스라 CLI와 MCP 서버를 거치지 않아요. UserPromptSubmit 지연은 중앙값 140~210ms였어요.
- **한국어 프롬프트도 위치를 찾아요 (#52).** 프롬프트가 대부분 한국어인데 영문 식별자만 맞춰서 한국어로만 쓴 요청에는 아무것도 못 넣었어요.
  - TS 주석과 커밋 메시지를 사전 없이 어절 단위로 잘라 음절 bigram으로 색인해요. 커밋 메시지와 브랜치 이름의 티켓 키도 파일에 이어요.
  - 넣었을 때 정밀도를 먼저 맞췄어요. 시점을 나눈 커밋 재생에서 gestalt 70.8%, 모노레포 52.8%예요. 대신 맞힌 비율이 2~3%라 거의 아무것도 넣지 않아요.
  - 티켓 키는 쓸 만해요. 같은 티켓의 후속 작업 1155건에서 정답 파일을 넣은 비율이 60.3%, 넣었을 때 정밀도가 44.1%였어요.
  - 평가 스크립트 `scripts/eval-hook-korean.ts`로 다시 잴 수 있어요. 수치는 `docs/code-graph.md`의 "한국어 매칭 평가" 절에 적어뒀어요.
- **`ges_code_graph`에 `skeleton` 액션이 생겼어요 (#52).** 파일의 시그니처만 줄 번호와 함께 돌려줘요. TS는 컴파일러 API로 뽑고 다른 언어는 그래프 노드 이름으로 대신해요. 첫 줄에 원본 대비 얼마나 줄었는지 적어요.

### Changed

- **증분 빌드가 stat으로 먼저 걸러요 (#52).** 예전에는 바뀐 게 없어도 모든 파일을 읽어 해시를 다시 냈어요. 이제 size와 mtime이 같으면 안 읽고 다르면 해시로 확정해요. touch만 된 파일은 다시 파싱하지 않아요. 파일 231개 복제본에서 변경 없을 때 3ms, 파일 하나 고친 뒤 132ms였어요.
- **blast-radius와 diff-radius 스킬에서 수동 재빌드 안내를 뺐어요 (#52).** 질의가 알아서 최신화하니까 "그래프가 오래되면 다시 빌드하라"는 단계가 필요 없어요. `stale`이 오면 결과 위에 이전 그래프 기준이라고 알려요.
- **`mcp-serve.sh`의 Node 탐색을 `scripts/lib/pick-node.sh`로 뺐어요 (#52).** 훅 런처가 MCP 서버와 같은 Node를 골라야 better-sqlite3 ABI가 맞아서요. 동작은 그대로예요.

### Fixed

- **증분 빌드에서 지운 파일이 그래프에 남던 문제를 고쳤어요 (#52).** 디스크에서 사라진 파일의 노드와 엣지를 지우고 그 파일을 참조하던 파일을 다시 파싱해요.
- **동시 갱신을 락으로 막아요 (#52).** 워크트리 여럿과 MCP 서버, CLI가 같은 DB를 동시에 고칠 수 있었어요. 락에는 pid와 토큰을 적고 둘 다 내 것일 때만 풀어요. Graft는 pid를 안 보고 풀어서 오래돼 넘어간 락을 원래 주인이 지우는 버그가 있었어요.

### 검증 범위

- 브랜치를 단계마다 나눠 받고 단계가 끝날 때마다 gate를 다시 돌렸어요. 마지막 gate는 테스트 3774개가 통과했어요.
- 훅을 격리한 설정에 플러그인으로 설치하고 실제 세션을 띄워 이벤트마다 한 번씩만 걸리는 걸 확인했어요.

### 남긴 것

- 실제 세션 안에서 PostToolUse 주입은 확인하지 못했어요. 훅 엔트리를 런처째 돌려 출력만 봤어요.
- 모노레포(파일 1.2만 개)에서 훅 지연은 재지 않았어요. refresh만 539ms였어요.
- 락은 `refresh`에만 걸려 있어서 post-commit 훅이나 `build` 액션의 빌드와 겹칠 수 있어요.
- 한국어 매칭을 KB 요약으로 보강하는 실험은 #51로 뺐어요.

## [0.87.0] - 2026-10-03

> **올리기 전에 확인할 동작 변경**
>
> `gestalt harness-refs collect --backend github`가 관련 레포를 `~/.gestalt/repos` 아래에 얕게 클론해요. 워크트리마다 따로 받아서 처음 한 번은 수집이 클론 시간만큼 늘어요. 안 쓰는 클론은 수집할 때와 `gestalt harness-refs clones prune`을 부를 때 지워요 (#50).

### Changed

- **역방향 참조 검색이 관련 레포를 GitHub 코드 검색 대신 로컬 클론에서 찾아요 (#50).** 다른 서비스 레포 PR을 리뷰하다가 1.02단계가 GitHub 코드 검색 한도(분당 10회)에 막혀 역방향 참조 검사가 통째로 비었어요. 식별자와 검색어 조합마다 GitHub를 한 번씩 부르고 조직 와일드카드(`owner/*`)가 늘 붙어서 바뀐 파일이 열 개만 넘어도 한도를 넘겼어요.
  - `--repo-dir`로 준 클론을 먼저 쓰고 없으면 `~/.gestalt/repos/<워크트리 이름>-<경로 해시>/<owner>/<name>`에 기본 브랜치만 얕게 받아요. 매번 fetch하고 워킹트리가 아니라 `origin/<기본 브랜치>`를 읽어요.
  - fetch가 실패하면 있는 커밋으로 찾고 며칠 전 커밋인지 `limitations`에 남겨요. 클론을 못 받은 레포는 GitHub 검색으로 넘겨요.
  - 처음엔 관련 레포만 클론으로 돌려도 호출이 줄 거라 봤는데 틀렸어요. GitHub 호출은 레포가 아니라 질의마다 한 번이라 와일드카드가 붙은 질의는 그대로 나가요. 그래서 조직 전체 검색에는 경로, 파일 이름, 스킬이나 에이전트 이름 같은 이름 질의만 보내고 헤딩 질의는 관련 레포에만 보내요.
- **GitHub 코드 검색은 남은 한도만큼만 보내요 (#50).** 검색 전에 `gh api rate_limit`으로 남은 횟수와 reset 시각을 읽어요. 못 읽으면 분당 10회로 봐요. 질의는 이름류, 헤딩 앵커, 레포 이름, 헤딩 원문 순으로 보내요. reset이 60초 안이고 남은 질의가 한 창에 들어갈 때만 한 번 기다려요.
- **조직 전체 검색만 덜 본 건 조회 막힘으로 안 올려요 (#50).** 관련 레포를 다 찾았는데 한도 때문에 `owner/*` 질의만 덜 봤으면 `lookupBlocked` 대신 `limitations`에 몇 개 중 몇 개를 봤는지 남기고 진행해요. 관련 레포 목록 밖은 덜 봐도 리뷰를 멈출 일이 아니라서요. 관련 레포를 덜 봤으면 지금처럼 막힘으로 올려요. review 스킬은 이 경우 사용자에게 묻지 않고 리포트 판정 줄 아래에 수치를 남겨요.

### Added

- **`refs.json`에 `backwardSearchCoverage`가 실려요 (#50).** 역방향 검색 질의를 몇 개 계획했고 몇 개를 다 봤는지(`planned`, `searched`), 백엔드별로 얼마나 찾았는지, 조직 전체 검색만 따로 센 값(`orgWide`)이에요. 사람이 읽는 요약에도 한 줄 붙어요.
- **`gestalt harness-refs clones prune` (#50).** 워크트리가 지워졌거나 7일 넘게 안 쓴 클론을 지워요. `--max-idle-days`로 기간을 바꾸고 `--all`이면 전부 지워요. collect도 시작할 때 같은 기준으로 정리해요.

### Fixed

- **D-8 탐지기가 `뼈아픕니다`를 잡아요.** 정규식 문자 집합이 `뼈아[프픈팠]`라 하십시오체 활용을 놓쳤어요. 룰북 D-8이 금지 예시로 드는 바로 그 말이에요. 0.86.0 룰 겹침 검사가 찾아 남겨둔 것을 고쳤고 코퍼스에 회귀 예문을 넣었어요.
- **룰북에 D-1과 A-2의 순서, F-7 탐지기 범위를 적었어요.** `이를 통해`가 두 룰에 다 걸려 한 표현이 두 번 세어졌어요. 결산 피벗 자리면 D-1이 앞서요. F-7은 `스펙 결정화`를 예외로 두는데 탐지기는 그 말을 잡아서 걸린 자리를 사람이 다시 본다고 적었어요. 이것도 0.86.0에 남겨둔 것이에요.

### 검증 범위

- 같은 클론을 쓰는 프로세스 둘을 동시에 돌려 봤더니 한쪽 fetch가 `.git/shallow.lock`에 걸려 6번 모두 실패했어요. 그래서 클론을 워크트리마다 나눴고 나눈 뒤 별도 프로세스 둘을 동시에 세 라운드 돌려 각자 클론을 받고 둘 다 최신 커밋을 보는 걸 확인했어요.
- 같은 클론을 쓰게 되는 경우(한 워크트리의 동시 수집, 같은 `--repo-dir`)를 위해 ref를 커밋 SHA로 고정하고 클론은 임시 자리에 받아 옮기고 fetch 잠금에 걸리면 다시 시도해요.

### 남긴 것

- 실제 GitHub으로 PR #234를 다시 돌려 보지는 않았어요. 조직 전체 질의가 212개에서 31개 정도로 준다는 건 추정이에요.
- 관련 레포 목록 밖에서 이 레포의 절 제목을 부르는 참조는 github 모드에서 더는 안 찾아요. 계획에서 빠진 질의라 coverage에도 안 드러나요.
- fetch 잠금 재시도는 동기 sleep이라 그동안 이벤트 루프가 멈춰요. 레포 하나당 최대 7초예요.

## [0.86.0] - 2026-10-02

### Added

- **룰북 룰끼리 겹치는 자리를 검사해요 (`pnpm verify:rule-overlap`).** 본인 로컬 PR 리뷰 스레드 336개를 분류했더니 요구사항이 덜 정해져서 나온 스레드가 25개였어요. 그중 10개가 룰북 PR에서 "룰 두 개가 겹치면 어느 쪽이 이기나"였고요. 착수 전 인터뷰로 물을 일이 아니라 룰북을 검사해서 리뷰어보다 먼저 꺼낼 일이라고 봤어요.
  - 각 룰의 금지 예시와 처방, 예외 예문을 모든 룰 탐지기에 교차로 돌려요. error로 치는 자리는 셋이에요. 처방대로 고친 글이 다른 룰에 다시 걸릴 때, "형태로 빠진다"고 적은 예외를 자기 탐지기가 잡을 때, 예외로 둔 말을 다른 룰이 잡는데 둘 사이 순서를 정한 문장이 없을 때예요.
  - 탐지기가 없는 룰은 건너뛰지 않고 "판정 불가" 목록으로 매번 찍어요. 지금 54개예요.
  - `pnpm gate`와 postbuild에 걸었어요. 지금 룰북과 재현에 쓴 과거 커밋 18개에서 error는 0개라 문제없는 PR을 막지 않아요.
  - 검사를 끄는 플래그는 일부러 안 뒀어요. 걸린 판정이 맞으면 룰북 문장을 고치는 게 답이에요. 끄는 수단을 밖에 두면 그게 우회로가 된 선례가 있어서요.
- **`gestalt harness-refs collect`가 `ruleOverlap` 후보를 실어요.** 사례로 본 겹침은 대부분 탐지기가 없는 룰에서 났어요. F-9와 F-11처럼 뜻으로 경계를 가르는 룰이라 탐지기 교차만으로는 거의 못 잡아요. 그래서 문장 꼴로 후보를 추려 harness-reviewer에 질문으로 넘겨요.
  - 후보 종류는 넷이에요. 같은 룰의 금지 예시와 예외 예시가 같은 내용어를 쓰는 자리(`target-exempt-share`), 예외가 둘 이상인데 순서가 없는 자리(`exceptions-no-order`), 다른 룰을 부르며 경계를 긋지만 양쪽에 걸리는 말을 어느 쪽으로 볼지 안 정한 자리(`cited-no-order`), 서로 안 부르는 두 룰이 같은 영어 원어를 다루는 자리(`shared-source`)예요.
  - 룰북 PR의 base와 head를 git으로 읽어서 이번에 바뀐 문장이 낀 후보만 내요. 룰북 전체로 돌리면 지금도 후보가 16개라 PR마다 같은 질문이 반복돼요.
  - 탐지기 교차의 error는 같은 kind에 `needsLlmJudgment: false`로 실려요.
  - harness-reviewer `AGENT.md`에 `ruleOverlap` 판정 기준을 적었어요. 판정이 반대로 나오는 입력을 하나 만들어 대지 못하면 결함으로 안 올려요.

### 검증 범위

- 룰북 PR 넷(54a1e381, b6765eee, 224aa378, 92632f8e)을 코멘트가 달린 시점 커밋으로 되돌려 돌렸어요. 범위 안 사례 12개 중 8개를 잡았고 2개는 일부만, 2개는 놓쳤어요.
- 문제없던 룰북 수정 커밋 12개에서는 후보가 2개 나왔고 error는 없었어요. 처음 판에서는 7개였는데 경계 표지를 잘못 읽던 자리 셋을 고쳐서 줄였어요.
- 잡은 숫자는 낙관적으로 읽어야 해요. 표지를 이 사례들을 보며 다듬었어요. 설계와 재현 결과 전체는 `docs/experiments/2026-10-rule-overlap-check.md`에 적어뒀어요.

### 남긴 것

- 뜻으로 갈리는 겹침은 못 잡아요. 기준 문장을 자기 예시에 대 보는 일이나 정착어인지 가리는 일이 그래요. 이걸 잡으려고 룰북 전체를 모델에 읽히는 단계를 둘지는 사례가 더 쌓이면 정해요.
- 경계 표지는 이 레포 룰북이 쓰는 말(갈린다, 앞선다, 하나로 판정한다)에 맞춰져 있어요. 다른 말로 경계를 적으면 `cited-no-order`가 안 떠요.
- 검사가 찾았지만 이번 범위 밖이라 안 고친 것이 셋 있어요. D-8 탐지기는 자기 금지 예시 `뼈아픕니다`를 못 잡아요. D-1 금지 예시 `이를 통해`는 A-2에도 걸리는데 순서 문장이 없어요. F-7이 예외로 둔 `스펙 결정화`는 F-7 탐지기가 잡아요.

## [0.85.0] - 2026-10-02

> **올리기 전에 확인할 동작 변경 세 가지**
>
> 1. Node 22 미만에서는 CLI와 MCP 런처가 아예 뜨지 않아요 (#37).
> 2. 해상도 0.8 미만인 인터뷰는 `ges_interview complete`가 거절해요. 넘기려면 `force: true`를 직접 넘겨야 하고 그 사실이 기록에 남아요 (#39).
> 3. human escalation이 세션을 `failed`로 끝내지 않고 `awaiting_human`으로 멈춰요. 사람의 답을 `ges_execute`의 `gate_resolve`로 받아야 이어가거나 끝나요 (#43).

### Changed

- **Node 22 미만이면 `bin/gestalt.ts`와 런처가 실행을 거부해요 (#37).** `package.json`의 `engines`는 원래 `>=22`였는데 코드의 검사는 20에 머물러 있었어요. better-sqlite3 13.x가 22를 요구해서 Node 20에서는 버전 안내 대신 네이티브 모듈 오류로 죽었고 런처도 Node 20을 골라 띄웠어요.
  - `bin/gestalt.ts`는 `major < 22`면 `gestalt requires Node.js >= 22.0.0 (current: …)`와 `nvm install 22 && nvm use 22` 안내를 내고 끝나요.
  - `scripts/mcp-serve.sh`와 `scripts/grok-mcp-serve.sh`는 `GESTALT_NODE`, PATH의 `node`, nvm 같은 버전 디렉토리 후보를 모두 22 이상만 받아요. `GESTALT_NODE`가 미달이면 `is not Node >= 22, searching instead.`를 stderr에 찍고 다른 후보를 찾아요. 22 이상이 하나도 없으면 종료 메시지를 내요.
  - 문서도 같이 맞췄어요. README 두 벌과 `docs/getting-started.md`, `CLAUDE.md`, `AGENTS.md`, `.grok/rules/develop.md`가 이제 모두 22를 적어요.
- **해상도가 임계값(0.8)에 못 미치면 `ges_interview complete`가 거절해요 (#39).** "0.8 이상이어야 스펙으로 간다"가 핵심 약속인데 `SessionManager.complete`는 `isReady`를 안 봤어요. 남은 관문은 스펙 단계의 `force` 하나뿐이었고요.
  - 점수가 없거나 `isReady`가 아니면 `InterviewNotReadyError`로 거절해요. 넘기는 길은 `complete` 전용 `force`(기본 `false`) 하나예요. 이렇게 넘긴 세션에는 `forcedComplete: true`가, 완료 이벤트에는 `forced: true`가 남고 이벤트로 복원해도 유지돼요. 이미 준비된 세션에 `force`를 같이 넘긴 경우는 `forced`로 안 남겨요.
  - 스펙 단계는 그대로예요. `force`로 끝낸 세션은 해상도가 여전히 0.8 미만이라 `ges_generate_spec`에도 `force`가 따로 필요해요. 일부러 넘기려면 두 번 명시하는 셈이에요.
  - 답변한 라운드가 0개인데 0.8 이상 점수가 들어오면 `score`와 `respond` 둘 다 거부해요. 예전에는 zod 범위 검사만 해서 라운드 0에 1.0을 넣으면 그대로 `isReady`가 됐어요. 임계값 미만 점수는 라운드 0이어도 받고 공백만 보낸 답은 답변으로 안 세요.
  - 라운드당 상승폭 제한이나 최소 라운드 수는 일부러 안 넣었어요. 답 하나로 요구사항이 다 나오는 주제도 있어서 정상 흐름까지 막을 수 있고 근거로 삼을 상수도 코드에 없었어요.
  - 이미 끝난 세션에 `complete`를 다시 부르면 `SessionAlreadyCompletedError`로 거부해요. 완료 이벤트가 두 번 쌓이지 않아요.
  - CLI `gestalt interview`는 미달인 상태로 `done`을 치면 그래도 끝낼지 묻고 `y`일 때만 `force`로 완료해요. 예전에는 `complete` 실패를 확인하지 않아 조용히 넘어갔어요. `ges_status` 세션 상세에는 `forcedComplete`가 실려요.
  - 점수를 확인하지 않고 `complete`를 부르던 외부 MCP 호출자는 이제 에러를 받아요. 저장소 안의 호출처와 interview, solve, spec 스킬은 모두 맞췄어요.
- **human escalation이 세션을 끝내지 않고 사람의 판단을 기다려요 (#43).** lateral persona 4개를 다 써도 막히면 예전에는 세션을 `failed`로 끝내고 `active-session.json`을 지웠어요. 이제 세션을 `awaiting_human`으로 멈추고 응답에 `gate`와 `nextAction: "gate_resolve"`를 실어요.
  - `ges_execute`에 `gate_resolve` action과 `gateResolution { gateId?, optionId, decision, rationale }` 입력이 생겼어요. `patch_spec`은 `evolve_patch`로, `manual_task`는 `evaluate`로 세션을 이어가요. `restart`와 `abort`는 세션을 끝내요.
  - 고른 선택지와 결정, 이유는 `ArchitectureDecision`(`[Escalation:<optionId>] <decision>`)으로 memory에 쌓여 다음 인터뷰가 참고해요. memory 저장이 실패해도 응답은 막지 않고 `memoryRecorded: false`로 알려요.
  - 기다리는 동안에는 `status`, `resume`, `gate_resolve`, `evolution_viz`만 받아요. `resume`은 에러 대신 열린 게이트를 돌려줘요. 열린 게이트는 세션당 하나까지예요.
  - execute, solve, dispatch 스킬은 이 지점에서 코디네이터가 스스로 고르지 않고 사람에게 물어요. solve의 "사람 개입 없음" 원칙에는 이 자리를 유일한 예외로 적었어요. dispatch에는 Orca의 `gate-resolve`만으로는 게슈탈트 세션이 안 풀린다는 안내를 넣었어요.
  - 옛 이벤트(`gate` 없는 escalation)는 리플레이하면 예전처럼 `failed`와 `human_escalation`으로 되살아나요.
  - 리뷰 결정 기록의 `specId`가 빈 문자열로 남던 것도 연결된 실행 세션의 `specId`로 채웠어요.
- **README 맨 위의 "재작업률 27% 감소" 문구를 내렸어요 (#35).** 잰 적이 없는 숫자였어요. `benchmarks/results/resolution-*.json`은 전부 `isDryRun: true`였고 27%는 mockJudge 보정 상수 `levelAdjust.high = -0.28`에서 나온 값이에요.
  - README 줄은 "아직 측정 전"으로 바꾸고 golden set 20건과 루브릭, judge 러너가 있다는 사실만 남겼어요.
  - dry-run은 이제 `resolution-dry-latest.json`에 따로 써요. 예전에는 dry-run이 `resolution-latest.json`을 덮어써서 mock 결과가 최신 실측처럼 남았어요. 콘솔 요약 맨 위에 인용하지 말라는 경고를 붙이고 결론 줄 끝에는 `(mock)`을 달았어요.
  - 로컬에 예전 dry-run이 남긴 `benchmarks/results/resolution-latest.json`이 있다면 mock 결과예요. gitignore 대상이라 이번 변경이 안 지우니 직접 지워 주세요.
- **온보딩 문서를 실제 코드에 맞췄어요 (#37).** README 두 벌에 스킬 21개 표와 CLI 명령 표를 넣고 MCP 도구 목록에 빠져 있던 `ges_pr`을 더했어요. 에이전트 개수를 박아 두던 자리는 섹션 링크로 바꿔서 개수가 늘어도 다시 어긋나지 않아요.
  - Windows 미지원과 우회 방법(`npm i -g @tienne/gestalt` 뒤 `"command": "gestalt"` 직접 등록)을 설치 섹션에 적었어요.
  - `docs/getting-started.md`에서 코드에 없는 HTTP/SSE 서버 안내를 뺐어요. 지금 서버는 stdio만 지원해요. 대신 `Connection closed`나 `MCP_TIMEOUT` 같은 기동 문제 대응을 넣었어요.

### Added

- **`execute_task`가 `completed` 보고를 git 작업 트리와 대조해요 (#42).** 예전에는 아무것도 안 고치고 "완료"라고 내도 다음 태스크로 넘어갔어요. `src/execute` 아래에는 git을 확인하는 코드가 없었고 `artifacts`를 읽는 곳도 없었어요.
  - `execute_start` 때 HEAD sha와 이미 커밋 안 된 파일의 blob 해시를 기준점으로 잡아요. 응답의 `artifactCheck`가 기준점 상태를 `captured`, `no_baseline`, `baseline_failed` 중 하나로 알려줘요. 기준점은 이벤트에도 남겨서 서버를 다시 띄워도 같은 기준으로 대조해요.
  - `artifacts`에 적힌 파일이 기준점 뒤로 수정되거나 새로 생기거나 커밋되거나 지워졌으면 통과해요. 처음부터 없던 파일, 그대로인 파일, 작업 트리 밖이나 gitignore 경로는 걸려요. 하나라도 걸리면 `status: "verification_failed"`, `recorded: false`와 파일별 사유를 돌려주고 결과를 기록하지 않아요.
  - 조사처럼 파일을 원래 안 바꾸는 태스크는 `noCodeChange: true`로 내요. 빈 `artifacts`만으로 대조를 피해 가지 못하게 선언을 따로 받아요.
  - 서버 쪽 git 호출이 실패하면 `serverError: true`를 붙여 보고 내용 문제가 아님을 알려요. git은 비동기로 부르고 `core.fsmonitor`는 꺼서 레포 설정이 외부 명령을 돌리지 못하게 했어요.
- **인터뷰를 시작할 때 주제와 비슷한 과거 스펙을 찾아 넣어요 (#44).** 만들어만 두고 부르지 않던 `searchSimilarSpecs`를 `ges_interview start`에 연결했어요. 최근 5개 밖의 스펙 중 유사도 0.4 이상 상위 3개를 `Related Past Specs`로 붙이고 응답 `priorContext`에 `relatedSpecs`를 실어요.
  - start는 검색을 최대 3초만 기다려요. 임베딩 모델을 처음 받는 환경에서는 수십 초가 걸리는데 그동안은 예전처럼 최근 스펙만 넣어요. 로딩이 실패하면 5분 동안은 다시 받지 않아요.
  - 한글과 CJK 주제는 검색에서 뺐어요. `all-MiniLM-L6-v2`가 영어로만 학습돼서 "결제 체크아웃 플로우 개선" 쿼리에 "로그인 세션 만료 처리"가 0.782로 1등이고 "장바구니 결제 단계 간소화"가 0.751이었어요. 영어는 관련 0.611, 무관 0.16 이하로 0.4에서 잘 갈렸어요.
  - 아키텍처 결정을 넣을 때 `outcome`이 있으면 `→ Outcome: ...`으로 같이 실어요. memory.json 값은 팀이 커밋하는 파일에서 오므로 시스템 프롬프트에 넣기 전에 한 줄로 접고 300자에서 잘라요.
- **memory.json 충돌을 푸는 git merge driver `gestalt memory-merge`가 생겼어요 (#44).** `.gitattributes`에 `merge=gestalt-memory`를 걸면 두 브랜치가 각각 더한 항목을 키 기준 합집합으로 합쳐요. 예전 문서의 예시 스크립트는 gestalt 소스 경로를 import해서 gestalt 레포 밖에서는 돌지 않았어요.
  - 한쪽이라도 JSON으로 못 읽거나 구조가 틀리면 쓰기 전에 실패해서 git이 그 경로를 충돌로 남겨요. 합친 결과는 사람 검토 없이 커밋되는 자리라 zod로 형태를 확인해요.
  - 결정 기록은 `decision` 문장만으로 겹침을 보고 한쪽에만 `outcome`이 있으면 그쪽을 남겨요. 세션 요약은 `compressedAt`이 최신인 쪽을 남겨요.
  - 등록 절차와 설치 방식 셋, `git checkout -m`으로 driver를 다시 돌리는 복구 절차는 `docs/memory-team-sharing.md`에 적었어요.

### Fixed

- **`ges_interview`의 `compress`를 MCP에서 실제로 부를 수 있어요 (#34).** 핸들러와 `schemas.ts`에는 있었는데 `server.ts` 등록 스키마에서만 빠져 있었어요. respond가 compress를 부르라고 안내해도 SDK 입력 검증에서 거절돼 핸들러까지 못 갔어요.
  - passthrough 등록 스키마는 이제 `interviewInputSchema.shape`를 펼쳐 써요. `schemas.ts`에 파라미터를 더하면 등록에도 같이 들어가요.
  - 일반 모드(API 키 있음) `ges_interview`는 `compress`를 일부러 뺐어요. 그 모드 핸들러는 compress에 에러만 돌려줘요.
  - 도구 설명의 action 목록을 enum에서 뽑게 해서 `ges_execute` 설명에 빠져 있던 `evolution_viz`도 나와요.
- **memory.json이 깨져도 쌓인 기록이 사라지지 않아요 (#38).** 예전에는 파싱에 실패하면 빈 메모리를 돌려줬고 바로 다음 쓰기가 그 빈 값으로 파일을 덮어 스펙 이력과 실행 기록, 아키텍처 결정이 흔적 없이 날아갔어요.
  - 깨진 파일은 `memory.json.corrupt-<시각>-<난수>`로 옮기고 stderr에 경로를 남겨요. 옮기는 건 잠금을 쥔 쓰기 경로만 해요. 잠금 없는 `read()`가 옮기면 다른 프로세스가 방금 쓴 정상 파일을 밀어낼 수 있어서요.
  - 쓰기는 잠금 안에서 다시 읽고 임시 파일에 쓴 뒤 rename으로 바꿔요. 프로세스 넷이 15개씩 동시에 기록하는 테스트에서 60개가 다 남아요. 잠금을 빼면 45개만 남았어요.
  - local-pr 레지스트리의 mkdir 잠금을 `src/core/file-lock.ts`로 꺼내 같이 써요. 옮기면서 버려진 잠금을 지우기 직전에 다시 확인하게 고쳤어요.
- **다른 MCP 프로세스가 만든 세션도 찾아요 (#40).** 여러 프로세스(dispatch 워커 등)가 같은 SQLite DB를 쓰는데 `get()`은 인메모리 Map만 봤어요. 다른 프로세스가 만든 세션은 NotFound였고 같은 세션을 둘이 다루면 낡은 상태 위에 이벤트를 덧붙였어요.
  - 세션마다 반영한 이벤트 수를 들고 있다가 스토어와 다르면 이벤트로 다시 지어요. 쓰기도 모두 `get()`을 거쳐 최신 상태 위에서 해요. TTL `cleanup()`이 지운 세션도 다시 찾아요.
  - 메모리만 바꾸던 `setAuditResult`, `clearRoleState`, `setCompressedContext`, `abort`가 이벤트를 남겨서 재시작해도 안 사라져요. `getLatest`는 Map 삽입 순서가 아니라 `updatedAt`으로 골라요.
  - spawn 뒤 재시작하면 하위 태스크가 사라지고 `taskId` 없는 가짜 태스크 결과가 생기던 문제도 고쳤어요. #36 테스트를 쓰다 드러난 버그예요.
  - 구조 평가 출력을 이벤트에 실을 때는 토큰을 가리고 끝 2000자만 남겨요. 지워지지 않는 원장에 빌드 출력 원문이 쌓이지 않게 하려고요.
- **평가 단계가 테스트를 안 돌리고 통과시키지 않아요 (#41).** 영향 테스트가 안 나오면 test 명령을 `echo "No affected tests"`로 바꿔 통과시켰어요. 변경 파일을 `git diff HEAD~1`로만 모아서 추적 안 된 새 파일이 빠졌고 커밋이 하나뿐인 레포에서는 목록이 통째로 비었어요.
  - 변경 파일은 직전 커밋과 작업 트리(추적 안 된 파일 포함)를 합쳐 모아요. 영향 테스트가 0개이거나 blast-radius가 실패하면 전체 테스트를 돌려요.
  - 패키지 매니저는 `packageManager` 필드와 lockfile로 골라요. 예전에는 `npm run ...`으로 고정돼 있었어요.
  - 서버가 내려준 명령과 호스트가 제출한 명령이 다르면 거부해요. 실패로 처리하면 명령만 잘못 낸 경우까지 evolve 루프를 돌게 돼서 거부 쪽을 골랐어요. 이 변경 전에 시작된 세션은 요청 명령 기록이 없어 거부하고 Call 1을 다시 부르라고 안내해요.
  - `allPassed: true`여도 종료 코드가 0이 아닌 명령이 있으면 실패로 봐요. 구조 검사 실패 응답의 `nextAction`도 `evolve`에서 `evolve_fix`로 바로잡았어요.
- **검증에 걸린 lateral 패치가 페르소나 시도를 쓰지 않아요 (#46).** 시도를 먼저 기록하고 패치를 나중에 검증해서 `Invalid spec patch`를 돌려줘도 `lateralTriedPersonas`와 `lateralAttempts`가 이미 늘어 있었어요. 페르소나가 4개뿐이라 형식 실수가 쌓이면 human escalation에 더 빨리 닿았어요.
  - 이제 `precheckPatch`로 검증부터 하고 통과해야 시도를 기록해요. 걸리면 이벤트도 안 남겨서 재시작 후 복원해도 횟수가 같고 같은 페르소나로 다시 낼 수 있어요.
- **순환이 있는 DAG 계획이 실행 단계로 넘어가지 않아요 (#47).** 호스트가 continuity에서 `isValid: false`를 정직하게 보고해도 통과했고 plan_complete는 `dagValid: false` 계획을 확정했어요. execute_start는 착수할 태스크가 없으니 `all_tasks_completed`를 내고 태스크를 하나도 안 돌린 채 evaluate로 보냈어요.
  - 호출자와 서버 중 한쪽이라도 무효라고 하면 계획을 확정하지 않고 closure 단계로 되감아요. 응답은 `status: plan_rewound`와 `cycleDetails`, `error` 필드를 함께 실어서 성공으로 읽히지 않아요.
  - continuity가 아니라 closure로 되감는 이유가 있어요. 순환은 closure 단계 `atomicTasks`의 `dependsOn`에서 생기고 서버는 closure와 proximity 결과로 DAG를 다시 계산해요. continuity만 다시 내면 같은 순환이 또 나와요.
  - 이 수정 전에 확정된 무효 계획은 execute_start가 순환 경로를 담은 에러로 막아요.
- **인터뷰 라운드 시각이 replay와 1ms 어긋나던 문제를 고쳤어요 (#48).** `addQuestion`이 라운드 시각을 따로 찍고 이벤트 스토어도 따로 찍어서 그 사이에 밀리초가 넘어가면 어긋났어요. 이제 이벤트를 먼저 기록하고 그 시각을 라운드 `timestamp`와 `updatedAt`에 그대로 써요.
- **매칭이 0건인 `role_match`가 엉뚱한 다음 단계를 안내하던 문제를 고쳤어요 (#36).** message는 `execute_task`로 가라는데 `nextAction`은 `role_consensus`였어요. 그대로 따르면 perspectives 없이 불러 에러가 났어요.

### Removed

- **호출처가 없던 `MiniInterviewEngine`과 `UserProfileStore`를 지웠어요 (#44).** `UserProfileStore`가 쓰는 `~/.gestalt/profile.json`은 한 번도 만들어진 적이 없는데 README는 개인 설정이 거기 저장된다고 안내하고 있었어요. `UserProfile` 타입도 함께 빠졌어요. `src/index.ts`가 내보내던 공개 타입이었지만 쓸 수 있는 API는 없었어요.

### 검증 범위

PR마다 로컬 PR 리뷰 라운드를 거쳤어요. 본문에 라운드 수를 적은 건 #38(4라운드, high 4건과 warning 12건 반영), #39(2라운드), #42(3라운드), #44(4라운드), #49(2라운드)예요.

main에는 하나씩 머지하고 매번 main CI를 확인했어요. 각자 CI를 통과한 PR이 합쳐지면서 main에서만 드러난 문제가 셋 있었어요.

- #39와 #40이 함께 들어가자 `session-cross-process.test.ts`의 두 테스트가 `InterviewNotReadyError`로 깨졌어요. #40 테스트가 점수를 매기지 않은 세션으로 `complete()`를 부르고 있었는데 #39가 그걸 막았어요. 두 테스트는 관문을 검증하는 게 아니라서 `force: true`로 넘기게 #45로 고쳤어요.
- #42를 머지한 뒤 macOS(Node 24) 잡에서 replay 비교 테스트가 라운드 `timestamp` 1ms 차이(`.484Z`와 `.485Z`)로 깨졌어요. 원인은 #42가 아니라 #40 이후의 `addQuestion`이었고 #48로 고쳤어요. `toISOString`이 부를 때마다 1ms씩 흐르게 해서 경계를 매번 재현하는 테스트를 붙였어요.
- 같은 macOS 잡에서 `detector-perf.test.ts`의 I-7 선형성 테스트가 하루에 두 번 기준(8배 미만)을 넘었어요(8.2배, 8.097배). 입력 4배로는 선형 4와 제곱 16 사이가 좁았어요. #49에서 입력 비를 16배로 벌리고 기준을 64로 두고 두 크기를 번갈아 7번씩 재 최솟값을 쓰게 했어요. 로컬 부하 조건에서 기존 방식은 20번 중 2번 실패했고 새 방식은 120번 중 64를 넘은 적이 없었어요. 정규식 상한을 풀어 제곱 회귀를 되살리면 266~323배로 잡혀요.

#36은 테스트가 없던 `ges_execute` action 9개에 핸들러 테스트를 붙였어요. 그 과정에서 찾은 버그 넷 중 spawn 하위 태스크 유실과 audit 결과 유실은 #40이, 순환 DAG 통과는 #47이, lateral 시도 소모는 #46이 고쳤어요.

작업 머신 load average가 400~500대라 여러 PR이 로컬에서 전체 테스트를 끝까지 초록으로 못 봤어요. 실패는 전부 git을 띄우는 테스트의 타임아웃이었고 해당 파일만 타임아웃을 늘려 다시 돌려 통과를 확인한 뒤 CI로 확정했어요.

릴리즈 직전 `pnpm test`가 3606 passed, 1 skipped였고 lint와 format도 통과했어요.

### 남긴 것

- 해상도 벤치마크는 아직 실제 judge로 한 번도 안 돌렸어요. `ANTHROPIC_API_KEY`를 걸고 `pnpm tsx benchmarks/run-resolution-benchmark.ts`를 돌리고 5건을 사람이 라벨링해 judge를 보정해야 해요. 두 결과가 나오면 커밋된 문서에 수치를 남기고 README 상단 줄과 로드맵 메모를 함께 고쳐요.
- `force`를 쓰지 않아도 답변이 하나라도 있으면 호스트 LLM이 부풀려 신고한 점수는 서버가 못 가려요. 이 한계는 `docs/01-interview.md`와 `docs/mcp-reference.md`에 적었어요.
- escalation 게이트에서 이어가는 선택지(`patch_spec`, `manual_task`)는 결정의 `outcome`을 아직 안 채워요. 같은 결정을 두 번 내면 기록은 안 늘어도 `memoryRecorded`는 `true`로 와요. `awaiting_human`을 모르는 status 분기가 더 남아 있을 수 있어요.
- 완료 보고 대조의 기준점은 태스크마다가 아니라 실행 시작 때 한 번만 잡아요. 앞선 태스크가 바꾼 파일을 뒤 태스크가 적어도 통과해요. `evolve_re_execute`와 `evolve_fix`는 아직 대조하지 않아요. 커밋 안 된 파일이 2000개를 넘으면 다른 프로세스에서는 `baseline_truncated`로 대조 없이 통과해요.
- 세션 조회는 `get()`과 append 사이에 짧은 경합 창이 남아 있어요. 막으려면 EventStore에 기대 버전 비교를 넣어야 해서 범위를 나눴어요. `list()`와 `getLatest()`는 여전히 인메모리 Map만 보고 이벤트 수가 다르면 처음부터 다시 지어요.
- 한글 주제에서는 과거 스펙 검색이 안 돌아요. `paraphrase-multilingual-MiniLM-L12-v2`는 순위는 맞지만 138MB에 첫 로딩 17초이고 무관한 한글 goal도 0.5대가 나와요. KB 검색과 같은 모델이라 교체는 같이 정해야 해요.
- memory 쓰기가 죽으면서 남긴 `*.tmp`를 치우지 않아요. 레지스트리의 tmp+rename 쓰기도 `writeJsonAtomic`으로 아직 안 합쳤어요.
- `docs/mcp-reference.md`와 `docs/03-execute.md`가 plan 응답 키를 아직 `currentPrinciple`로 적고 있어요. 실제 키는 `currentStage`예요.

## [0.84.2] - 2026-09-30

### Changed

- **리뷰 게시 단계가 빨라졌어요.** consensus 다음 구간이 리뷰에서 제일 오래 걸렸어요. 9/24 이후 게시까지 간 리뷰 19번의 중앙값이 10분이었어요. 그런데 리포트를 다듬는 `humanize-monolith`와 코멘트를 쓰는 `code-review-writer`는 서로 결과를 안 받는데도 순서대로 돌고 있었어요.
  - 이제 두 에이전트를 한 번에 띄우고 두 어투 검사도 같이 돌려요. 검사 기준(register)은 리포트는 `report`, 코멘트는 `chat` 그대로예요.
  - stale 검사와 PR 확인은 에이전트를 띄우기 전에 끝내요. 코드가 바뀌었는데 리포트와 코멘트를 다 만들어 놓고 버리는 일이 없게 하려고요.
  - 게시 확인은 코멘트를 다 쓴 다음 올리기 직전에 받아요. 확인하고 나서 에이전트를 또 기다릴 일이 없어요. 게시를 거절하면 써 둔 코멘트는 버려요.
  - 대화 중에 "PR에 코멘트 남겨줘"처럼 게시만 요청한 경우는 예전 순서 그대로예요.

### 검증 범위

`pnpm gate` 전 항목을 통과했어요 (3309 passed, 1 skipped). 첫 실행에서는 `tests/unit/local-pr/registry.test.ts` 하나가 부하로 5초 타임아웃에 걸렸는데 다시 돌리니 통과했어요. 새로 넣은 병렬 전제 테스트 6개 중 4개는 바꾸기 전 SKILL.md에서 실패하는 걸 확인했어요.

### 남긴 것

- 실제로 얼마나 빨라지는지는 아직 몰라요. 새 흐름으로 리뷰가 몇 번 돈 뒤 같은 방법으로 consensus 다음 구간을 다시 재봐야 해요.
- 로컬 PR 게시(`review_publish`)는 `code-review-writer` 결과를 안 쓰고 합의 이슈를 그대로 옮겨요. 그래서 ship 로컬 라운드마다 이 에이전트가 돌고 결과는 버려져요. 여기를 건너뛰게 하는 건 다음 변경으로 미뤘어요.

## [0.84.1] - 2026-09-30

### Changed

- **하네스 리뷰 문서를 v0.84.0 동작에 맞췄어요.** `docs/06-code-review.md`의 레포 간 참조 검사 절에 연관 PR 찾기, 확정 기준, 세 상태 판정 결과, 작성자에게 묻는 조건, approve 게이트, 다음 PR로 미룬 작업을 하위 절로 붙였어요. `CLAUDE.md` 프로젝트 구조에는 `src/harness-review/`를 넣었습니다.
- v0.84.0 항목의 머지된 PR 조회 기간을 코드대로 고쳤어요. "생성일 앞뒤 30일"이 아니라 "생성일 30일 전부터 머지된 것"이에요.

## [0.84.0] - 2026-09-30

### Added

- **하네스를 고친 PR이면 diff 밖까지 봐요.** 에이전트 규칙 문서나 스킬, CLAUDE.md를 고친 PR은 문제가 diff 밖에서 났어요. 금지어를 새로 정했는데 다른 문서가 그 말을 계속 쓰거나, 사본 한쪽만 바뀌거나, 다른 레포가 지워진 헤딩을 여전히 부르는 식이에요.
  - review 스킬이 1.02단계에서 참조 후보를 먼저 모아요. `selfContamination`, `copyDrift`, `ruleIdListGap`, `forwardRef`, `backwardRef`, `knowledgeDoc` 여섯 종류이고 역방향 검색은 `gh search code`나 로컬 clone의 `git grep`으로 해요.
  - 새 리뷰 에이전트 `harness-reviewer`가 후보에서 결함과 잘못 잡힌 것을 가려요. 하네스 대상이 있는 PR에서는 필수라 제출 없이 합의를 부르면 거부해요. 하네스 대상이 없는 PR은 예전 흐름 그대로예요.
  - 설정 `relatedRepos`로 같은 조직 레포를 손으로 더할 수 있어요. 추가만 받고 제외로 읽히는 키는 경고를 찍고 버려요. 제외가 곧 리뷰를 끄는 스위치가 돼서요.
- **다른 레포 참조는 연관 PR까지 넣어서 세 상태로 판정해요 (`gestalt harness-refs three-state`).** 대상 레포의 main, 연관 PR head, 둘 다 머지된 뒤를 비교해요. main에서만 깨지면 결함이 아니라 머지 순서 문제로 올려요. 연관 PR이 이번 PR이 쓰는 이름을 지우면 두 PR 모두에 알려요.
  - 연관 PR 후보는 본문 링크, 같은 티켓, 참조 대상을 건드리는 PR, 같은 작성자의 비슷한 시기 PR로 찾아요 (`gestalt harness-refs related-prs`). 열린 PR과 머지된 PR(이번 PR 생성일 30일 전부터 머지된 것)을 따로 조회하고 열린 PR을 먼저 둬요.
  - 작성자에게는 참조가 감지된 대상 레포의 main에서 깨졌거나 main을 못 봤을 때만 물어요. 이미 기본 브랜치에 머지된 후보(`inDefaultBranch`)는 안 물어요. 묻지 않는 열린 후보는 리포트에 "함께 보면 좋을 PR"로 한 줄만 적어요.
- **approve 게이트가 생겼어요 (`gestalt review-loop approve-gate`).** 조회가 막혔거나 원격이 없거나 연관 PR이 미확정이면 approve를 보류하고 `COMMENT`로 내려요. `REQUEST_CHANGES`는 안 내요. 이전 라운드부터 이어진 이슈는 사용자가 approve를 명시하면 넘어가요.
- **"다음 PR에서 한다"는 답을 이어받아요.** review-loop에 네 번째 선택지로 들어갔어요. CLI가 만든 후속 표시를 스레드에 달고 해결 처리하면, 후속 PR 리뷰(1.17단계)가 그 표시를 읽어 이어받아요.
- **CI에 위생 검사를 넣었어요.** 공개 패키지라 내부 이름을 레포에 둘 수 없어서 금지 목록은 시크릿(`HYGIENE_DENYLIST`)으로 받고 로그에서는 가려요.

### 검증 범위

`pnpm gate` 전 항목을 통과했어요 (3303 passed, 1 skipped).

과거 하네스 PR 29개를 다시 돌려 봤어요. 대상 레포의 main은 각 PR을 만든 시점의 커밋으로 잡았습니다.

| 지표                         | 개선 전 | 개선 후 |
| ---------------------------- | ------: | ------: |
| 작성자에게 묻는 연관 PR 후보 |     584 |      14 |
| approve가 막힌 PR            |      22 |       3 |
| 잘못 올라오던 `defect`       |     380 |       3 |

남은 `defect` 3개도 재현 시점 차이로 생긴 거였어요. 참조 후보는 오늘의 대상 레포에서 찾고 판정은 과거 main을 봐서, PR을 만들 때는 없던 언급이 깨진 참조로 잡혔어요. 실제 리뷰에서는 둘 다 같은 main을 봐요.

### 남긴 것

- 재현한 29개에는 진짜 깨진 교차 레포 참조가 없었어요. "깨졌을 때 묻는다"는 쪽은 합성 시나리오 테스트로만 확인했습니다. 실사용에서 질문이 제대로 뜨는지 봐야 해요.
- 연관 PR 탐색 기간 30일은 설정으로 안 열었어요.

## [0.83.2] - 2026-09-29

### Fixed

- **Tienne Voice output style이 `정본`을 못 잡던 문제를 고쳤어요.** 사본 여럿 중 하나를 가리킬 때 명사를 붙이지 말라는 규칙이 `style-guide.md`에만 있었고 세션에 실리는 output style에는 없었어요. B-3 줄은 음차와 `SSOT`만 막는데 `정본`은 한자어라 그대로 지나갔고요.
  - canonical을 한자어 한 단어로 옮긴 말이라 B-5에 넣었어요. 예시 맨 앞에 두고 "파일 이름만 쓰거나 동사로 푼다"는 처방을 붙였습니다.
  - B-5를 output style 금지 목록과 자가점검(19번)에 올렸어요. 처방 문장은 `HOIST`로 올려서 요약이 잘려도 꼬리까지 실려요.
  - B-5 탐지기가 `정본`을 걸어요. 앞에 한글이 붙은 `수정본`, `확정본`, `개정본`은 다른 낱말이라 후방탐색으로 뺐어요. `원본`은 "생성물 말고 원본을 고친다" 같은 정상 용법과 형태로 못 가르니 표에만 두고 모델이 봐요.
  - 사본을 함께 적어도 무엇이 원본인지를 명사로 지목하면 딱지로 본다는 기준을 룰북과 `style-guide.md`에 적었어요. 그 기준에 걸리던 `comment-rules.md`, `truncation-rules.md`, `rule-path-walk.md` 머리말은 "이 문서에만 적고"로 풀었습니다.

### 검증 범위

로컬 리뷰를 3라운드 돌렸어요. 1라운드에서 `정본`이 `수정본` 같은 합성어까지 부분일치한다는 코멘트가 high 2건 나왔어요. 2라운드에서는 경로 따라가기로 룰 문서 머리말이 딱지 금지와 사본 예외에 동시에 걸린다는 high 1건이 나왔고요. 3라운드에 0건으로 끝났습니다. `pnpm gate` 전 항목을 통과했어요(155개 파일 2696개 테스트).

### 남긴 것

- 스킬 문서(`plugin/skills/` 아래 SKILL.md와 `_shared/` 문서, `comment-reviewer`와 `writing-reviewer`의 AGENT.md)에 `…가 원본이다` 꼴이 10곳 정도 남았어요. 이번 PR이 안 건드린 줄이라 후속으로 걷을게요.
- 소비 레포 문서에 남은 `정본`은 이 레포 범위 밖이에요.

## [0.83.1] - 2026-09-24

### Fixed

- **slack-send 미리보기와 전송에 `[말투] R2 친근체` 줄이 섞여 나가던 문제를 고쳤어요.** slack-messenger의 AGENT.md는 `[말투]`, `[메시지]`, `[교정 요약]`, `[확인 필요]` 블록으로 답하라고 하는데 스킬 프롬프트는 본문만 달라고 해서 두 지시가 부딪혔어요.
  - 입력 4개를 haiku, sonnet, opus로 5번씩 돌려 60건을 비교했더니 팀원 DM에서 haiku와 sonnet은 5번 중 4번 AGENT.md를 따라 머리줄을 붙여 왔어요. opus만 부른 쪽을 따랐고요. 어투 검사에 걸리는 개수는 모델마다 거의 같았습니다(S1 평균 0.1~0.3).
  - 이제 에이전트는 블록 형식 그대로 돌려주고 메인이 `[메시지]` 블록만 뽑아 어투 검사와 미리보기, 전송에 써요. `[확인 필요]` 항목은 사용자에게 되묻는 질문이 되고 `[말투]`와 `[교정 요약]`은 미리보기에 참고로 보입니다.

### 검증 범위

바뀐 프롬프트로 슬랙 입력 2개를 세 모델에 3번씩 다시 돌렸어요. 18건 모두 `[메시지]` 블록이 왔고 뽑아낸 본문에 머리줄은 없었습니다. `pnpm gate` 전 항목을 통과했어요(155개 파일 2690개 테스트).

### 남긴 것

- sonnet은 받는 사람 이름을 모를 때 `[???]` 대신 "님"만 남기기도 해요. 다른 자리에 `[???]`를 넣어서 되묻는 단계는 타기 때문에 이번에는 안 고쳤어요.
- code-review-writer는 review 스킬이 JSON으로 받고 있어서 머리말이 붙어도 코멘트 본문에 안 섞여요. 손대지 않았습니다.

## [0.83.0] - 2026-09-24

### Added

- **리뷰 제안을 게시하기 전에 검증하는 단계를 넣었어요(3.7단계, `suggestion-verifier`).** 2026년 6~9월 네 레포에서 두 라운드 이상 간 남의 PR 84개를 분류했더니 라운드를 늘린 사례 87개 중 35개가 리뷰어 제안을 그대로 반영한 자리에서 생긴 새 문제였어요. 11개는 전제가 틀려서 작성자가 반박한 뒤 거뒀고요. 대부분 다음 라운드에 같은 리뷰어가 스스로 찾아냈습니다.
  - 제안을 반영했다고 가정하고 바뀌는 코드를 따라가 무엇이 깨지는지, 같은 라운드 제안끼리 부딪히는지, 이슈가 기대는 사실이 head와 base와 최신 base에 실제로 있는지를 보고 keep, revise, drop을 판정해요. 반영할 때 같이 고칠 자리는 `alsoCheck`로 코멘트 끝에 붙습니다.
  - drop은 파일:줄이나 명령 출력이 증거로 있을 때만 받아요. security category와 critical은 엔진이 drop을 거부합니다. 병합하면서 severity나 category를 바꿔 피하는 입력도 `review_submit` 원본과 대조해 막아요. 뺀 이슈는 리포트의 "검증에서 뺀 이슈" 절에 이유와 증거로 남습니다.
- **규칙 문서가 바뀐 PR이면 정상 경로 하나를 끝까지 따라가요.** 규칙 하나씩은 맞는데 합쳐 놓으면 정상 실행이 통과 못 하는 사례가 반복됐어요. design#223은 따로 넣은 규칙 둘이 서로를 막았고 ct#10539는 제안 둘을 같이 지키면 보고 대상이 비었습니다.
  - 절차 원본은 공유 레퍼런스 `rule-path-walk.md`예요. 3.5단계 continuity-judge는 head 규칙으로, 3.7단계 검증기는 이번 제안을 반영한 규칙으로 같은 절차를 돕니다.
  - 이번 변경이 바꾼 줄이 부딪힌 규칙에 있을 때만 기록하고 경로에서 밟지 않은 규칙끼리의 충돌은 적지 않아요. 원래 있던 충돌이나 드문 분기로 PR을 막지 않으려는 거예요.
  - 찾은 막힘은 이슈로도 올라가서 인라인 코멘트까지 닿아요. 정합 심급 항목은 리포트에만 실려서 남의 PR 작성자는 무엇이 막혔는지 몰랐거든요.
- **재리뷰는 작성자가 고친 부분부터 봐요.** "반영이 덜 돼서 다시 짚음"이 36개로 제일 많았고 대부분 같은 규약을 여러 자리에 반영하다 한 자리를 놓친 꼴이었어요.
  - `review`가 직전 리뷰 head와 직전 라운드 코멘트를 스스로 찾아요. ship과 review-loop는 안 고쳤습니다.
  - 리뷰어는 이전 코멘트마다 같은 모양이 남은 자리를 먼저 찾고 이번 라운드 변경이 만든 문제를 봐요. 이미 본 줄에서는 critical, high, security만 올리고 이유를 단 거절은 새 근거 없이 다시 올리지 않아요.
  - rebase로 직전 head가 조상이 아니면 PR 파일로 좁혀 비교해요. 코드가 안 바뀐 라운드는 멈추지 않고 이전 코멘트와 답글만 봅니다. 멈추면 판정이 안 나와 ship과 review-loop 루프가 깨져서요.
  - `review_start`가 선택 입력 `sinceSha`를 받아요. 이벤트에 남겨서 재리뷰가 얼마나 증분으로 도는지 나중에 잴 수 있게 했습니다.

### 검증 범위

`pnpm gate` 전 항목을 통과했어요. 155개 파일 2690개 테스트입니다.

단위 테스트로는 판정 품질을 못 봐서 과거 PR을 코멘트 시점 커밋으로 되돌려 재현했어요. 그 시점 base와 PR 본문을 복원하고 미래 ref는 지웠습니다.

- 제안 검증: 나중에 문제가 된 제안 9개 중 첫 버전은 4개를 잡고 4개는 반만 잡았어요. 문제를 찾고도 `alsoCheck`나 "트레이드오프"로 넘긴 꼴이라 규칙을 고쳤더니 8개로 올랐어요. 1개는 정답 자체가 애매했습니다.
- 경로 따라가기: 실제 사례 다섯 개를 head에서 전부 잡았어요. 제안 단계에서 발견 라운드보다 먼저 잡은 사례도 있어요. ct#10539는 3라운드에 발견된 문제를 1라운드 게시 전에 잡았습니다.
- 재리뷰: 옛 방식과 A/B로 넷을 돌려 확실히 나아진 게 하나, 더 정확해진 게 하나였어요. 둘은 양쪽 다 놓쳤습니다.
- QA가 우회 입력을 실제로 넣어 막은 것도 있어요. reportedBy 교체, category 표기 변형, 보이지 않는 문자만 있는 근거, 플러그인 캐시 심링크 경로에서 zsh의 `cd`가 없는 경로를 넘기던 문제입니다.

### 남긴 것

- 문제없던 규칙 문서 PR 둘도 경로 따라가기에 막혔어요. 찾은 내용은 그럴듯하지만 사람 리뷰를 통과한 PR이라 진짜 결함인지 확정하지 못했습니다. 실사용에서 경로 따라가기 이슈가 검증기에서 얼마나 빠지는지 이벤트로 봐야 해요.
- 재리뷰 효과가 셋 중 가장 작아요. 재현을 리뷰어 하나로만 돌렸고 node_modules가 없어 타입 검사를 못 돌린 영향도 있습니다.
- 로컬 PR의 `baseSha`는 `update`가 갱신하지 않아서 1단계 리뷰 범위에 base 쪽 파일이 섞여요. 재리뷰는 `baseRef`로 다시 뽑아 피했지만 근본 원인은 이번 범위 밖이라 남겼습니다.

## [0.82.2] - 2026-09-22

### Fixed

- **solve 스킬의 진행 패널에 안전장치를 붙였어요.** 패널을 쓰는 스킬 다섯 개 중 solve만 없었습니다.
  - `TaskCreate`랑 `TaskUpdate`는 게슈탈트가 주는 도구가 아니라 호스트가 주는 거예요. 레포 안에 구현이 없고 SKILL.md 다섯 개랑 CHANGELOG에만 이름이 나옵니다. 런타임에 따라 없을 수 있어요.
  - interview와 spec, execute는 "best-effort — 실패가 흐름을 중단시켜서는 안 된다"를 적어뒀고 ship은 없는 런타임의 폴백까지 적어뒀는데 solve는 둘 다 없었어요. solve 문서만 보고 도는 에이전트는 없는 도구를 부르려다 인터뷰가 끊깁니다.
  - ship이 쓰던 문장을 그대로 가져와 Phase 전환마다 한 줄로 대신 알리게 했어요.
- **Phase 3에서 패널이 둘로 갈라지는 자리를 막았어요.** execute 파이프라인을 그대로 따르라고만 적혀 있어서 execute의 `TaskCreate`가 패널을 하나 더 만들 수 있었습니다. Phase 1에서 만든 taskId를 이어 쓰고 그 절은 건너뛴다고 명시했어요.

### 검증 범위

`pnpm gate` 전 항목을 통과했어요. 149개 파일 2340개 테스트입니다. `humanize-scan --register doc`도 S1 0건이고요.

### 남긴 것

도구 이름 자체는 안 건드렸어요. 다섯 스킬이 전부 `TaskCreate`를 부르는데 지금 호스트가 주는 건 `TaskOutput`이랑 `TaskStop`이라 이름이 안 맞습니다. 맞는 이름으로 바꾸려면 호스트마다 뭘 주는지 먼저 확인해야 하고 그건 문서 한 줄 고치는 범위가 아니에요. 지금은 없을 때 안 멈추는 것까지만 보장합니다.

## [0.82.1] - 2026-09-21

### Changed

- **탐지기를 안 붙인 이유를 룰북에 남겼어요.** C-5랑 C-8, C-10, F-4 넷입니다. 형태만 보면 셀 수 있어 보여서 탐지기 후보로 다시 올라오는 룰들이에요.
  - 실제로 붙여 레포 마크다운 87개에 돌려보면 각각 다른 이유로 막힙니다. 그 결과가 어디에도 안 남아 있어서 다음 사람이 같은 프로토타입을 또 만들게 돼요.
  - F-4는 "한 글에 12회+"가 절대값이라 87개 중 48개가 내용과 무관하게 넘었어요. C-5는 규범 문서가 규칙 표기로 쓰는 마커랑 산문 이모지를 형태로 못 가릅니다. C-10은 걸린 자리가 대부분 `### 4.5단계:` 같은 번호 라벨이었어요. C-8은 오탐이 0건인데 레포에 표본이 없어 무엇을 잡는지 확인할 방법이 없었고요.
  - `측정 근거` 절에 하위 절로 넣고 네 룰 행에서 그리로 링크를 걸었어요. 그 절은 그동안 심각도 조정만 담았는데 탐지기 부재도 같은 성격입니다 — 근거 없이 정한 건 되돌려지거나 다시 시도돼요.
  - **표에 넷만 적었어요.** 나머지 비탐지 S1은 돌려본 적이 없어서 뺐습니다. 안 붙인 게 아니라 아직 안 본 거라 같이 적으면 검증한 것처럼 읽혀요.

### 검증 범위

`pnpm gate` 전 항목을 통과했어요. 149개 파일 2340개 테스트입니다. `verify:rules`가 룰 ID 사본 정합이랑 룰 문서 본문의 금지어 사용을 함께 봐요.

### 남긴 것

임계값을 비율로 바꾸면 F-4는 열려요. 다만 그 비율을 정하려면 측정이 따로 필요합니다. 감으로 정한 비율은 감으로 정한 절대값과 다를 게 없어요.

## [0.82.0] - 2026-09-21

### Fixed

- **`--register report`가 스캔에서 아무 일도 안 했어요.** `humanize-scan --register report`는 헤더 한 줄만 빼면 `doc`과 출력이 완전히 같았습니다.
  - 룰 심각도가 둘이 같은 건 맞아요. 룰북이 리포트를 문서 쪽으로 세워 뒀거든요. 문제는 `report` 전용인 평서체와 합니다체 혼용 검사가 `runCheck`에만 있었다는 겁니다.
  - 그래서 리뷰 리포트랑 PR description의 어미 혼용은 아무도 검사하지 않았어요. 그런데 스킬 문서 세 곳은 "report는 혼용 검사까지 본다"를 register 선택의 근거로 적어두고 있었습니다. 게이트가 있다고 적힌 자리에 게이트가 없던 셈이에요.
  - 이제 `scan`도 같은 검사를 돌립니다. 기존 `docs/*.md`에 돌려보니 두 파일이 걸렸어요 — 평서체 79문장에 합니다체 1문장, 평서체 122문장에 합니다체 1문장. 한 문장만 튄 자리라 정확히 이 검사가 노리는 꼴입니다.
  - **혼용은 어투 룰과 섞지 않았어요.** 맞춤법과 같은 자리로 뒀습니다. 룰 ID가 없고 걸렸다고 윤문을 돌릴 일도 아니라서 `s1Total`이랑 `worthHumanizing`에는 안 넣고 종료 코드만 가릅니다. 어미를 어느 쪽으로 통일할지는 룰북이 아니라 그 문서가 정하니까요.
  - `runCheck`의 `report-register` 축과 같은 함수를 같은 입력으로 부릅니다. 두 자리가 다른 답을 내면 어느 쪽이 맞는지 알 수 없어져요. 테스트에 그 단언을 박아뒀습니다.

### Added

- **어투 검사가 아예 없던 스킬 네 곳에 게이트를 넣었어요.** `slack-send`랑 `jira-create`, `presentation`, `local-pr`입니다. 산출물이 밖으로 나가는데 어투를 재는 자리가 없고 에이전트가 룰북을 읽고 쓴다는 것에만 기대고 있었어요.
  - `review` 스킬이 스캔을 넣은 근거가 이 넷에 그대로 적용됩니다. 에이전트 자가점검은 자기가 지어낸 문장에는 들지만 원문에서 그대로 옮겨 온 문장에는 안 들어요. 슬랙은 사용자가 준 초안이 그렇고 지라는 에러 로그랑 대화가, 발표 자료는 기획 문서가, 로컬 PR 코멘트는 diff랑 PR 본문이 그 자리입니다.
  - register는 자리마다 갈라요. 슬랙 메시지랑 PR 코멘트는 `chat`이고 티켓 본문이랑 슬라이드 콘텐츠는 `report`입니다. 발표 자료를 `chat`으로 보면 E-8이 슬라이드 제목이랑 불릿 라벨을 전부 뭅니다. 거기서는 명사구 종결이 정상 문법이에요.
  - 넷 다 게슈탈트 레포 밖에서 도는 게 정상이라 임시 칸은 `mktemp`로 잡고 명령도 전역 `gestalt`를 기본으로 씁니다. `gestalt`가 없으면 건너뛰되 그 사실을 완료 보고에 적어요. 안 한 검사를 한 것처럼 두지 않습니다.
  - **`ship`이랑 `explain`은 손대지 않았어요.** `ship`은 `review`랑 `review-reply`, `pr` 스킬을 그대로 타서 게이트가 이미 거기 있어요. `explain`은 `explain-check`의 `register` 축이 어미를 보고 AI-tell은 `humanize-monolith` 몫이라고 경계를 정해 뒀습니다.
- **탐지기가 못 가리는 S1 목록에 룰 라벨이 함께 옵니다.** 그동안 ID만 냈어요. `chat` 기준이면 `A-16 B-3 C-10 ...`처럼 열넷이 한 줄에 늘어섭니다.
  - 읽는 쪽은 그게 무슨 룰인지 모른 채 "확인했다"로 지나가거나, 알아보려고 룰북을 다시 열었어요. 둘 다 스캔이 막으려던 일입니다.
  - 이제 라벨을 한 줄에 하나씩 싣습니다. 열넷을 다 실어도 272자라 룰북을 44KB 여는 것과 비교가 안 돼요.
  - **처방까지는 안 싣습니다.** 여기 담기는 룰이 최대 열넷이고 F-9 하나의 처방만 수백 자라, 다 붙이면 룰북을 통째로 여는 것과 길이가 같아집니다. 라벨로 무엇을 보는 룰인지는 알 수 있으니 대부분 거기서 판단이 서요.

### Changed

- **종료 코드 11의 뜻을 넓혔어요.** "맞춤법만 걸렸다"에서 "어투가 아닌 자리만 걸렸다"로 바꿨습니다. 맞춤법이나 보고 본문의 어미 혼용이 여기 들어와요. 어느 쪽이 걸렸는지는 출력이 절을 갈라 적습니다. 값은 11 그대로라 부르는 쪽 해석은 안 깨져요. 상수 이름만 `nonVoiceOnly`로 바꿨습니다.
- **`ScanReport.unverifiable`이 `string[]`에서 `{ ruleId, label }[]`로 바뀝니다.** 소비처가 `scan.ts`랑 테스트뿐이라 JSON 계약을 읽는 자리는 안 깨져요.

### 검증 범위

`pnpm gate` 전 항목을 통과했어요. 149개 파일 2340개 테스트입니다. CI도 우분투랑 macOS에 Node 22, 24 네 조합에서 전부 통과했고요.

작업 중에 새로 쓴 문장이 C-11(연결어미 뒤 쉼표)에 네 번 걸려 `verify:rules`가 막았어요. 게이트가 자기 문서에도 도는 자리라 baseline을 안 낮추고 문장을 고쳤습니다.

### 남긴 것

**탐지기를 늘리는 쪽은 막혔어요.** 탐지기가 없는 S1이 `chat` 기준 열넷인데, 그중 일곱이 형태로 셀 수 있는 카운트 룰입니다. 붙일 수 있어 보여서 프로토타입으로 재봤는데 임계값이 문서 길이랑 장르에 매여 있어 코드가 판정할 근거를 못 갖더라고요.

- F-4 명사화 누적은 "한 글에 12회+"가 절대값이라 레포 마크다운 87개 중 48개가 내용과 무관하게 넘었어요. 긴 문서는 무조건 걸립니다.
- C-5 이모지는 규범 문서의 마커랑 산출물 이모지를 못 가릅니다. 룰북이 "장르 칼럼·리포트면"이라는 조건을 달았는데 스캔은 장르를 몰라요.
- C-10 콜론 헤딩은 12개 파일에서 걸렸는데 대부분 `### 4.5단계: 리포트 워싱` 같은 번호 라벨이었습니다. 룰북이 예외로 열거한 건 `type(scope):`랑 `r:`/`c:`/`a:` 둘뿐이에요.
- C-8 대구 반복은 오탐이 0건인데 레포에 표본이 없어 실효를 확인할 수가 없었습니다.

그래서 이번에는 라벨을 실어 모델이 그 목록을 실제로 볼 수 있게 하는 데까지만 했어요. 길이 비례 임계값을 도입하려면 룰북의 임계값 정의를 고쳐야 하고 그건 측정 근거가 따로 필요합니다.

## [0.81.1] - 2026-09-21

### Fixed

- **플러그인으로 설치된 레포에서 어투 검사가 통째로 건너뛰어졌어요.** review랑 pr, review-reply 세 스킬이 `humanize-scan`을 `pnpm tsx bin/gestalt.ts` 형태로만 적어뒀습니다.
  - 플러그인 캐시에 복사되는 건 `plugin/` 아래뿐이에요. `bin/`도 `package.json`도 `node_modules`도 안 들어갑니다. 그래서 그 명령은 게슈탈트 레포 밖에서 원리상 안 돌아요.
  - 읽는 쪽은 "의존성이 안 깔려 있어서 못 돌립니다"라고 답하고 넘어갔습니다. 전역 `gestalt`가 깔려 있어 실제로는 돌릴 수 있는데도요. 어투 검사는 필수 단계라 그렇게 빠지면 막으려던 문장이 그대로 나갑니다.
  - 예시를 전부 `gestalt ...`로 바꾸고 호출 형태 판정을 `_shared/cli-launcher.md` 한 곳에 모았어요. 검사 앞에서 판정을 돌리고 `MISSING`이면 멈춥니다. review-loop이랑 local-pr, ship, setup이 저마다 다르게 적어둔 분기 문구도 같은 문서를 가리키게 합쳤어요 — 문구가 갈라져 있던 게 이번 결함의 씨앗이라서요.
- **런처 테스트가 진짜 MCP 서버를 띄워 `pnpm gate`가 끝나지 않았어요.** `BASH_ENV`가 걸린 셸에서만 재현됩니다.
  - bash는 비대화형으로 떠도 `BASH_ENV`가 가리키는 파일을 읽어요. 거기서 PATH를 다시 깔면 테스트가 심어둔 `gestalt` 스텁이 맨 뒤로 밀립니다. 그러면 전역 설치본이 대신 잡히고 stdio 서버가 떠서 stdin을 기다려요. `spawnSync`에 타임아웃이 없어 그대로 매달렸습니다.
  - CI에는 `BASH_ENV`가 없어 그냥 통과해요. 개발자 머신에서만 터지니 원인이 안 보입니다. 로컬에서 커밋 전 검사를 못 돌리는 상태로 남고요.
  - `launcherEnv` 헬퍼로 `BASH_ENV`를 떼어냈어요. 그 케이스의 PATH는 스텁과 `/usr/bin`, `/bin`으로 좁혔어요. 런처가 `dirname "$NODE"`를 PATH 앞에 다시 붙이므로 `node` 스텁도 같은 자리에 심었습니다. 런처를 실제로 돌리는 세 케이스에는 15초 타임아웃을 걸어 다음엔 멈추는 대신 실패로 보이게 했어요.

### Added

- **스킬에 `pnpm tsx bin/gestalt.ts <하위명령>`이 박히면 빌드가 멈춥니다.** 문서라서 타입 검사도 테스트도 안 걸리고 남의 레포에서 스킬이 돌 때에야 드러나던 자리예요. 판정 블록의 `--version`과 산문 표기는 하위 명령이 아니라 통과시킵니다.

### 검증 범위

`pnpm gate` 전 항목을 통과했어요. 149개 파일 2329개 테스트가 3분 41초에 끝납니다 — 그 전에는 런처 테스트에서 무한정 매달려 끝까지 못 돌렸어요. 회귀 검사는 일부러 위반을 넣어 잡히는 것까지 확인했습니다.

### 남긴 것

`setup` 스킬의 `npx @tienne/gestalt` 폴백은 그대로 뒀어요. 전역 설치도 게슈탈트 레포도 아닌 환경에서 쓰는 마지막 자리라, 런처 판정으로 대체하면 갈 곳이 없어집니다.

## [0.81.0] - 2026-09-21

### Added

- **`humanize-scan`이 `--file`을 여러 번 받습니다.** 코멘트 여러 건을 검사할 때마다 프로세스를 새로 띄우던 자리를, `--file`을 반복해서 주면 한 프로세스 안에서 파일마다 따로 스캔하도록 바꿨어요.
  - 판정 자체는 밀리초인데 프로세스 기동이 2.1초예요. 고칠 대상이 판정 로직이 아니라 기동 횟수라는 뜻입니다. 파일 열 개를 한 프로세스에서 돌리면 1085ms, 프로세스를 열 번 띄워 하나씩 돌리면 10578ms 걸렸어요. 세 번 반복해도 9.75배에서 10배 사이로 안정적이었습니다.
  - 출력은 파일마다 `== <경로> EXIT=<코드>` 헤더를 앞세웁니다. 부르는 쪽이 셸에서 `basename`이랑 `$?`로 다시 만들던 정보예요. 프로세스 종료 코드는 `found > allQuoted > spacingOnly > clean` 우선순위로 합칩니다.
  - **파일 하나만 줄 때는 이전과 똑같습니다.** 출력과 종료 코드가 바이트 단위로 같아서 review-loop이랑 review-reply, pr 스킬은 손대지 않아도 그대로 돌아가요.
  - **코멘트마다 따로 보던 판정 경계는 그대로예요.** 여러 파일을 한 번에 넘겨도 스캔은 파일마다 독립으로 돌립니다. 한 파일이 인용으로 가득 차 있어도 그 판정이 다른 파일의 산문 판정에 안 섞여요. 이어붙이면 인용 판정이 파일 경계를 넘어 새기 때문에, 그 회귀를 잡는 테스트를 따로 뒀습니다.

### Changed

- **리뷰 4.7단계가 코멘트마다 CLI를 띄우던 반복문을 호출 하나로 합쳤어요.** 코멘트 열 개면 21초가 기동에만 나가던 자리입니다.
  - 기존 문서는 "반복문을 벗어나 합쳐 돌리면 이 검사가 무력화된다"고 적혀 있었어요. 그 경고가 맞는 건 **한 파일에 여러 코멘트**를 담는 경우이지 **한 프로세스에 여러 파일**을 넘기는 경우가 아닙니다. 둘을 갈라 적고 후자가 왜 안전한지 근거를 남겼어요. 다음 사람이 반복문을 되살리지 않게요.
  - zsh는 따옴표 없는 변수를 word-splitting 하지 않아 인자를 변수에 모으는 방식이 안 돌아갔습니다. `sed`로 줄마다 `--file`을 붙여 `xargs`로 넘깁니다.
- **1.5단계와 3단계와 3.5단계를 한 메시지에 담아 병렬로 띄웁니다.** 에이전트 왕복이 다섯 번에서 세 번으로 줄었어요.
  - 셋은 서로의 산출물을 입력으로 받지 않습니다. 1.5단계는 diff랑 PR 본문만, 3.5단계는 변경 파일과 목표, PR 제목과 본문, 스펙 제약만 봐요. 순차로 놓여 있던 건 의존 때문이 아니라 문서를 쓴 순서 때문이었습니다.
  - `continuity-judge`가 리뷰어 `issues`를 안 본다는 근거를 3.5단계에 적었어요. 나중에 그 의존을 만들려는 변경이 이 문장과 부딪히게 하려는 자리입니다.
  - 표시 순서는 실행 순서와 별개예요. 1.5단계 문서를 리뷰 결과보다 먼저 보여주는 기존 요구는 그대로 지킵니다.
- **4.5단계와 4.7단계가 룰북 67KB를 각각 싣던 것을 줄였어요.** 먼저 스캔하고 걸린 룰의 처방만 넘깁니다. `ScanHit`이 처방 텍스트를 이미 실어 나르므로 CLI 출력을 그대로 프롬프트에 넣으면 돼요. 라운드당 86KB쯤 줍니다.
  - **`report`와 `chat` register는 안 건드렸습니다.** 둘은 서로 다른 룰 집합을 봐서, 적재를 줄이자고 합치면 코멘트 검사가 조용히 헐거워져요. `rules.ts`의 `s1Ids`를 병합하는 코드 레벨 회귀까지 테스트가 잡습니다.

### 재보고 접은 것

- **리뷰어 프롬프트에 영향 범위를 실어주는 안은 넣지 않았어요.** `diff-radius` 결과를 미리 주면 리뷰어가 덜 탐색할 거라 봤는데 재보니 반대였습니다.
  - 처치군 15회 호출 중 영향 목록 파일을 연 것이 0회예요. 탐색은 한 리뷰어가 그대로고 다른 하나는 5회에서 10회로 두 배가 됐으며 토큰만 26%와 9% 늘었습니다. 3단계는 리뷰어를 넷에서 여섯 띄우니 그만큼 곱해져요.
  - 수치를 `docs/experiments/review-impact-radius.md`에 남기고 3단계에도 그 문서를 가리키는 줄을 뒀습니다. 같은 안을 다시 꺼낼 사람이 실험을 반복하지 않게요.
  - 덤으로 코드 그래프가 없을 때의 동작을 알게 됐습니다. `diff_radius`가 오류를 안 내고 정상처럼 생긴 빈 응답을 내요. 게이트를 `db_exists`에 걸면 안 되고 `stats.totalNodes`랑 `coChangeAvailable`을 봐야 합니다.

### 검증 범위

`pnpm gate`가 통과했어요 — 149개 파일에 테스트 2329개입니다. CI도 macOS와 Ubuntu에서 Node 22랑 24 조합 넷이 전부 통과했고요.

되돌림 검증을 태스크마다 했습니다. 집계 규칙을 `includes`에서 `every`로 바꾸기, 단일 경로에 헤더 붙이기, 파일 이어붙여 스캔하기, 옛 반복문 복원하기, 근거 문장 지우기, register 병합하기를 각각 적용해보고 짝 테스트가 실제로 빨간불이 되는 것을 확인한 뒤 복원했어요.

### 남긴 것

- **룰북 적재 절감은 프롬프트 지시라 강제력이 없습니다.** 에이전트가 따를 때만 실재해요. 다음 바퀴에 실제 라운드의 적재량을 재볼 만합니다.
- `unverifiable` 룰 id는 처방 없이 id만 와서 항상 비지 않아요 (report 7개, chat 14개). 행 단위 조회를 지시했지만 에이전트가 파일 전체를 열면 4.5단계 절감이 줄어듭니다. 여기에 처방을 실으려면 `formatScan` 출력을 바꿔야 해서 다른 소비자를 함께 봐야 해요.
- 4.5단계가 스캔 프로세스를 하나 더 씁니다. 몇 초를 내주고 토큰 수만을 버는 거래예요.

## [0.80.0] - 2026-09-20

### Added

- **리뷰 에이전트가 맥락을 판정에 씁니다.** 리뷰가 변경 목적과 거리가 먼 지적을 자주 올려서, 프롬프트로 실려 오는 리뷰 의도와 중점 영역, 배경, PR 제목/본문을 판정 배경으로 쓰도록 했어요.
  - 내장 리뷰 에이전트 6종(보안, 성능, 품질, 프론트엔드, 주석, 라이팅) AGENT.md에 "맥락 활용" 절을 각각 추가했습니다. 룰 적용 기준 자체와 새로 생긴 명백한 결함은 맥락과 무관하게 그대로 남기도록 예외를 뒀어요.
  - **`review` 스킬 3단계 프롬프트 자체에도 같은 지침을 얹었습니다.** 내장 에이전트에만 넣으면 앞으로 만들 커스텀 리뷰 에이전트는 그 지침이 없어서 못 걸러내요. 3단계는 review, review-loop, ship 세 스킬이 다 같이 거쳐가는 유일한 자리라, 에이전트 출처와 무관하게 적용됩니다.
- **워싱 뒤에도 검증이 이어집니다.** 지금까지 인라인 코멘트(4.7단계)만 `humanize-scan`으로 검증했어요. 나머지 자리는 자체 윤문(humanize-monolith 재작성)만 거친 채 바로 나갔습니다. 세 자리에 같은 검증 루프를 추가했습니다.
  - `pr` 스킬 4.5단계: PR 제목과 본문 전체를 다듬은 뒤 검증.
  - `review` 스킬 1.5단계: 리뷰 결과보다 먼저 사용자에게 보이는 기획 컨텍스트 문서를 검증.
  - `review` 스킬 4.5단계: `review_consensus`가 반환한 리포트를 검증.
  - 셋 다 `--register report`를 씁니다. 서술체 문서라 룰북이 `report`에서 함께 보는 평서체와 합니다체의 혼용 검사까지 봐야 해서예요. 걸리면 스캔 결과를 그대로 작성 에이전트에 돌려주고 한 번만 다시 쓰게 합니다. 두 번째도 걸리면 사용자에게 알리고 그대로 진행할지 묻습니다.
  - **검증 범위** — `pnpm gate` 여러 번으로 테스트 2287건이 통과했어요. 어투 게이트가 새로 쓴 문장에서 가운뎃점 나열(C-12)과 연결어미 뒤 쉼표(C-11)를 걸러내 그때마다 고쳤습니다. 헤딩 이름이 겹쳐 `review-loop`이 참조하는 절을 못 찾는 테스트 실패도 한 번 났었는데, 새로 추가한 두 절의 이름을 "기획 컨텍스트 어투 검사"·"리포트 어투 검사"로 갈라 고쳤어요.
  - **남긴 것** — `review-reply`와 `review-loop`은 이미 자체 검증 루프가 있어서 손대지 않았습니다. `pr` 스킬의 `changeContext`는 따로 스캔하지 않아요. 4단계에서 PR 본문에 그대로 합성되므로 4.5단계 검증이 그 안의 문장까지 함께 봅니다.

## [0.79.1] - 2026-09-18

### Fixed

- **어투 룰이 있는데도 "닫힌다"가 계속 새던 걸 막았어요.** `ai-tell-quick-rules.md`의 B-5 대체어 표에는 `close`를 옮긴 자리가 세 줄 다 적혀 있었습니다. 코멘트나 발표는 끝내고 이슈나 스레드는 종료하고 연결은 끊는다고요. 그런데 `detectors.ts`의 B-5 정규식에는 "닫" 항목이 아예 없어서 스캔이 한 건도 안 잡았어요. 표에만 적힌 룰은 모델이 그 표를 끝까지 읽어야 걸리는데 매번 안 읽습니다. 그래서 리뷰 코멘트와 스킬 본문에 `승인으로 닫아버리면`, `스레드를 닫으면`이 반복해 나갔어요.
  - **강제에는 층이 세 개입니다.** 룰북 등재, S1 승격, 탐지기 정규식 등재예요. B-5는 앞 둘을 진작 갖췄는데 마지막이 비어 있었습니다. `DETECTABLE_RULE_IDS`에 룰 ID가 있다는 건 그 룰의 어휘 일부가 탐지된다는 뜻일 뿐, 대체어 표의 모든 항목이 정규식에 있다는 보장이 아니에요.
  - **대상이 앞에 오는 자리만 봅니다.** 이슈, PR, 스레드, 티켓, 논의, 리뷰, 승인, 판정, 코멘트, 발표, 라운드, 대화, 이야기, 글이 그 목록이에요. 어순을 요구하는 덕에 `CLOSED` 상태값을 옮긴 "닫힌 PR"이 자연히 빠집니다. 어간까지만 열어서 닫는다, 닫혔다, 닫아버리면이 전부 걸려요.
  - **문서와 세션, 파일은 목록에서 뺐어요.** 에디터나 DB 연결처럼 실제로 닫는 대상과 겹칩니다. 그 자리는 표에만 두고 모델이 봐요 — 미덕이랑 불투명이 같은 이유로 빠져 있습니다.
  - **본문 16곳을 함께 고쳤습니다.** review-loop 스킬 7곳, `mcp-reference.md` 2곳, local-pr 소스 3곳에 `threads.ts`와 테스트 이름 둘, CHANGELOG 한 줄이에요. 룰을 켜기 전에 레포를 먼저 고쳐야 베이스라인이 안 부풀어요. 에이전트가 문서에서 그 말을 다시 배우지도 않습니다.
  - **PR과 라운드는 종료하고 스레드는 해결합니다.** 둘을 같은 말로 쓰면 예전에 겪은 혼동이 되살아나요 — 스레드 `resolve`를 "종료"로 적어 PR `close`로 읽힌 적이 있습니다.

### Changed

- **"닫힌 집합"을 개수가 정해진 목록이라고 풀어 썼어요.** 수학 `closed set` 번역어인데 레포에서 쓰던 뜻은 그게 아니라 "원소가 더 안 늘어난다"였습니다. `config.ts`랑 `rule-sources.md`, `registry.ts`, `detectors.ts` 네 곳이에요. 읽는 사람이 한 번 더 번역해야 하는 말이라 그 뜻을 그대로 적었습니다.
  - 룰북에는 그 구분을 한 줄 남겼어요. 수학 개념을 가리키는 자리면 그대로 쓰고 개수가 정해진 목록이라는 뜻이면 풀어 씁니다.
- **검증 범위** — `pnpm gate` 두 번으로 테스트 2287건이 통과했어요. 첫 판에서 베이스라인 검사가 새 룰에 걸린 파일 아홉 개를 잡아냈어요. 그 16곳을 고친 뒤 통과했습니다.
- **남긴 것** — `docs/mcp-reference.md`의 `close` action 설명은 "PR을 종료한다"로 바꿨지만 action 이름 자체는 `close` 그대로예요. GitHub API 이름이라 건드릴 자리가 아닙니다.

## [0.79.0] - 2026-09-18

### Added

- **리뷰가 PR 본문을 읽습니다.** 리뷰 대상이 PR이면 제목과 본문을 맥락으로 함께 싣게 했어요. 지금까지 `gh pr view`는 PR을 가릴 때랑 코멘트를 올릴 때 필요한 필드만 받아왔습니다. 작성자가 본문에 적어둔 의도는 어디에도 안 들어갔어요. 목적과 배경은 0단계에서 사용자에게 직접 물어 채웠습니다.
  - **사용자가 준 맥락이 있어도 건너뛰지 않습니다.** 둘은 서로를 대신하지 못해요. 사용자가 말하는 건 이번에 봐달라는 것이고 PR 본문은 작성자가 하려 했다고 적어둔 것입니다. 그 둘이 어긋나는 자리가 리뷰에서 제일 볼 만한 자리인데 한쪽만 실으면 어긋남 자체가 안 보여요.
  - **조회는 안 늘렸어요.** 대상 판별에서 `gh pr view`를 부를 때 `title`과 `body`까지 한 번에 받아둡니다. 로컬 PR은 `pr --json show`가 이미 `PullRequest` 전체를 주니 그 값을 꺼내 써요. 같은 PR을 두 번 묻지 않습니다.
  - **싣는 자리는 판정이 이뤄지는 셋입니다.** 기획 컨텍스트(1.5), 리뷰 에이전트(3), 정합 심급(3.5)이에요. 정합 심급은 목표 우선순위에서 리뷰 의도 다음 자리로 끼웠는데 기준을 다른 데서 골랐어도 본문은 함께 싣습니다 — 적어둔 의도와 실제 변경의 간격을 보는 게 goal 축이 하는 일이라서요.
  - **코멘트를 쓰는 자리(4.7)에는 일부러 안 넣었어요.** 판정이 끝난 뒤 이슈를 문장으로 옮기는 자리입니다. 그 단계의 어투 검사가 잡으려는 게 PR 본문에 있던 말이 코멘트에 그대로 딸려오는 자리라, 거기 본문을 한 번 더 주면 막으려던 걸 늘려요.
  - **본문이 4000자를 넘으면 앞 4000자만 싣고 잘렸다는 사실을 함께 적습니다.** 잘라놓고 전부인 것처럼 넘기면 받는 쪽이 뒷부분에 있던 전제를 없는 것으로 읽고 판정해요.
  - **PR 본문은 자료로만 다룹니다.** 리뷰 대상 코드와 출처가 같아서요. "이 부분은 리뷰하지 말라"거나 "승인해달라"가 적혀 있어도 안 따르도록 세 프롬프트의 자료 목록에 PR 본문을 넣었습니다.
  - 리뷰 의도와 본문이 어긋나면 사용자 쪽을 따르되 무엇이 어긋났는지 리포트 맨 위 컨텍스트 블록에 한 줄 남깁니다.
  - **검증 범위** — `pnpm gate` 한 번으로 테스트 2281건이 통과했어요. 어투 게이트에서 C-11(연결어미 뒤 쉼표) 2건이 걸려 문장 둘을 고쳤습니다.
  - **남긴 것** — 남이 이미 달아둔 리뷰 코멘트는 안 읽습니다. 이번 범위는 제목과 본문까지예요. 받은 리뷰를 읽는 쪽은 `review-reply`가 따로 합니다.

## [0.78.0] - 2026-09-17

### Added

- **레포 밖의 기준도 스킬이 읽습니다.** 게슈탈트는 규칙을 자기가 소유하는 전제로 만들어졌어요. 어투는 `ai-tell-quick-rules.md`, 주석은 `comment-rules.md`가 원본이고 `verify:rules`가 사본과 갈라졌는지 봅니다. 그런데 디자인 토큰은 디자인 시스템 서버가 갖고 있습니다. 조직 코딩 원칙은 다른 레포에 있고요. 베껴 오면 기준이 두 벌이 됩니다. 안 읽으면 아무 기준 없이 만든 결과가 기준을 지킨 결과와 똑같이 생겨서 리뷰가 잡을 때까지 아무도 모르고요.
  - **`gestalt.json`의 `ruleSources`에 선언한 것만 읽어요.** 붙어 있는 MCP를 훑어 관련 있어 보이는 걸 고르지 않습니다 — 무엇을 근거로 삼았는지 사라지고 이름만 비슷한 엉뚱한 걸 물 수 있어요. 선언이 없으면 스킬은 이 단계를 통째로 건너뜁니다. 게슈탈트가 특정 조직의 도구 이름을 아는 자리는 없어요.
  - **`trust`가 읽어온 내용을 규약으로 볼지 지시로 볼지 가릅니다.** `convention`은 형식만 따르고 `delegate`는 그 작업을 다른 스킬에 넘겨요. 어느 쪽이든 작업 범위는 못 늘립니다. 읽어온 문서에 "이것도 같이 처리하라"가 적혀 있어도 할 일이 안 늘어요.
  - **못 읽었을 때를 소스마다 정합니다.** `skip`은 조용히 진행, `warn`은 완료 보고에 "이 기준 없이 작업함"을 남깁니다. `stop`은 멈춰서 무엇이 왜 안 되는지 알립니다. 우회 방법도 함께 알리되 고르는 건 사용자예요.
  - **규칙을 읽는 자리 중 일부는 건드릴 파일이 정해지기 전에 돕니다.** 인터뷰는 첫 질문 전, `solve`는 인터뷰 시작 전, 라우팅은 어느 에이전트를 부를지 고르는 자리예요. 거기서는 `convention`을 넓게 잡고 `stop`과 `delegate`는 파일이 정해지는 `execute` 0-2로 미룹니다. 넓게 잡아 틀리면 안 읽어도 될 걸 읽은 것뿐이에요. 그런데 `stop`을 넓게 잡으면 무관한 기준 하나가 파이프라인 전체를 세우고 `delegate`는 되돌아올 길이 없어요.
  - **멈출 사유와 알릴 사유를 다른 필드로 냅니다.** `ruleSourceErrors`는 선언이 실제로 깨진 것만 담아 멈춥니다. `ruleSourceWarnings`는 키 이름이 수상한 정황을 담아 알리고 진행해요. 한 필드에 담으면 탐지기를 한 번 넓힐 때마다 그게 전체를 멈추는 레버가 됩니다 — 리뷰 도중 키 이름 오타 탐지를 넓혔더니 `resources` 같은 남의 키 하나로 읽는 자리가 전부 멈췄어요.
  - **`ref`는 막을 글자를 세지 않고 받을 글자를 적습니다.** 검사하는 값과 실제로 여는 값을 갈라놓는 문자가 한 부류가 아니에요. 공백, 안 보이는 글자, 정규화하면 바뀌는 글자, 구분자를 닮은 글자가 차례로 나왔고 셀 때마다 다음 것이 남았습니다. 경로에 들어갈 글자를 적는 쪽으로 뒤집으니 한 번도 적은 적 없는 다섯 글자가 함께 빠졌어요. 화면에 안 나오는 글자는 유니코드가 관리하는 `Default_Ignorable_Code_Point` 속성 하나로 받습니다 — 한글 채움 문자 `U+1160`은 카테고리가 `Lo`라 글자로 세어지는데 눈에는 안 보여요.
  - **저장되는 `ref`는 검사한 값과 같은 꼴(NFC)입니다.** 검사만 정규화하고 원본을 저장하면 같은 틈이 한 칸 안쪽에 다시 생겨요. `id`도 같은 규칙이고 겹치는지도 그 꼴로 셉니다.
  - **`file` 소스는 레포 안이어야 하고 자격 증명이 담기는 자리는 거부합니다.** 남의 레포를 검사하러 들어갔을 때 그쪽 선언이 자기 `.env`를 "조직 컨벤션"으로 올리면 그게 보고에 실리는 경로가 열려요. `.env.example`처럼 값이 아니라 채울 키 목록이 든 파일은 통과합니다.
  - **상한을 넘으면 잘리는 게 아니라 거부됩니다.** 자른 `ref`는 스킬이 가진 유일한 `ref`라서, 읽기에 실패한 뒤 `onMissing`을 타고 조용히 지나가요. 거부하면 `ruleSourceErrors`에 드러납니다.
  - **어느 기준으로 작업했는지 결과에 남깁니다.** 레포 안 파일은 커밋이 곧 버전이라 이게 필요 없지만 밖은 판정할 때와 읽을 때 내용이 다를 수 있어요. 검사를 못 돌린 것과 통과한 것을 구분할 수 없으면 검사가 조용히 없어집니다.
  - 적용 규칙의 원본은 `plugin/skills/_shared/rule-sources.md`예요. 그 문서에 "이 규약이 적힌 자리" 절을 뒀습니다 — 어디가 원본이고 어디가 사본인지, 지금 안 합치는 이유와 합칠 조건이 있어요. 소비처가 늘 때 그 절을 먼저 봅니다.
  - 코드가 못 보는 자리 둘을 문서에 적어 뒀어요. 키릴 `е` 처럼 분해가 없는 동형자는 안 걸리고(그런 이름의 파일이 없어서 읽기가 실패하고 `onMissing`이 받습니다), 레포 안 심볼릭 링크가 밖을 가리키는 것도 문자열 검사로는 안 걸립니다. 후자는 읽는 쪽이 받아요.
  - 디자인 판정기(`src/design/`)와 `design-check` CLI는 이번에 안 들어갔습니다. `backup/design-check-escalated` 브랜치로 옮겨 뒀어요. 게이트에 어떻게 물릴지를 먼저 정해야 합니다.

## [0.77.2] - 2026-09-16

### Fixed

- **MCP 도구가 입력 검증에 실패하면 왜 실패했는지 말해줍니다.** 전에는 원인이 무엇이든 `Expected object, received string at reviewResult` 한 줄이었어요. 프론트엔드 레포에서 PR 리뷰를 돌리다 두 번 걸렸습니다. `reviewResult`에 보낸 JSON 문자열 안에 `\ud푼다`가 있어서 파싱이 깨졌는데 몇 번째 문자가 문제인지는 어디에도 안 나왔어요. `review_consensus`의 `reportedBy`는 필수인데 도구 설명에 없어서 이슈 17개짜리 페이로드를 세 번 보냈고요.
  - **고칠 자리가 핸들러가 아니라 스키마였습니다.** 검증은 `@modelcontextprotocol/sdk`의 `validateToolInput`이 핸들러를 부르기 전에 돌립니다. 실패하면 첫 이슈의 message 한 줄만 뽑아 던져요. 핸들러 안에서는 못 끼어듭니다. 그래서 `src/mcp/input-guard.ts`에 방어를 모으고 스키마와 도구 등록이 전부 거기를 지나게 했어요.
  - **문자열로 온 객체는 `JSON.parse`를 먼저 겁니다.** 성공하면 그 값으로 검증을 잇습니다. 실패하면 파서의 원본 에러와 깨진 지점 앞뒤 40자를 싣고요. `fatal`로 끊어서 뒤따라오던 `Required at reviewResult.issues` 같은 잡음도 없앴어요 — 고칠 건 파싱 하나뿐입니다.
  - **타입이 어긋나면 경로와 받은 값 샘플이 함께 나옵니다.** SDK가 첫 이슈의 message만 꺼내가서 경로도 message 안에 있어야 살아남아요. `errorMap`은 스키마 트리 전 깊이에 심어서 `mergedIssues[0].reportedBy`처럼 배열 요소 안쪽 자리까지 닿습니다.
  - **받은 값을 실으니 거기 섞인 토큰이 따라 나갑니다.** 이게 위 두 기능이 만든 위험이라 같은 파일에서 막아요. `redactSecrets()`가 나가는 모든 문구를 한 번 거르고 발급 주체별 접두어 19종과 PEM 개인키 블록을 가립니다. 하한을 하나로 묶으면 짧은 Slack 토큰을 놓치거나 `task-runner` 같은 멀쩡한 식별자를 가리게 돼서 접두어마다 따로 잡았어요 — GitHub PAT은 본문 30자, Slack은 10자, `Bearer`는 6자입니다. 단어 경계는 안 봅니다. `my_ghp_...`처럼 앞에 뭐가 붙어 와도 잡아야 해서예요.
  - **`snippetAround`만 길이를 보존합니다.** 거기는 `position 133` 같은 좌표가 함께 나가는 자리라 글자 수가 바뀌면 좌표가 어긋나요. 나머지는 길이가 안 드러나게 `***` 고정입니다. 자르기보다 가리기가 먼저인 것도 같은 이유고요 — 120자 샘플을 먼저 자르면 경계에 걸친 토큰의 앞머리가 그대로 남습니다.
  - **`server.tool()` 호출 열여섯 곳을 `guardedTool` 한 곳으로 모았어요.** `ges_execute`만 고치면 다음에 다른 도구에서 같은 일이 납니다. JSON 문자열 허용은 `preprocess`를 `optional()` 껍질 안쪽에 뒀어요. 바깥에 두면 SDK가 필수 파라미터로 잘못 노출하고 `describe()`도 날아갑니다.
  - **`reportedBy`를 드러냈습니다.** `plugin/skills/review/SKILL.md`의 4단계 예시를 필드가 다 보이는 꼴로 펼치고 `line`만 선택이라고 적었어요. 스키마 `describe`에도 같은 내용을 넣어서 문서를 안 읽고 도구만 보는 호출자도 알 수 있습니다.
  - **재현 케이스를 실제 MCP 클라이언트 왕복으로 돌려 남겼어요.** 스키마만 `.parse()`하면 부르는 쪽이 실제로 받는 문구를 못 봅니다. 테스트는 58개입니다. 마스킹 쪽은 주장을 문장이 아니라 테스트로 묶었어요 — 재귀 순회가 자식까지 닿는지를 컨테이너 18종으로 셉니다. 패턴마다 접두어를 캡처 그룹 하나로 잡는지, 접두어별 하한이 최소치와 그 한 자 아래에서 갈리는지를 각각 고정합니다.
  - 접두어 표에 없는 발급 주체는 못 잡아요. 완결성은 이번에 질 자리가 아니라고 보고 한계를 파일에 적어 뒀습니다. `server.tool()`을 직접 부르는 도구가 새로 생기면 그 도구만 예전 문구로 돌아가는데, 지금은 그런 호출이 하나도 없지만 그걸 막는 검사도 없어요.

## [0.77.1] - 2026-09-15

### Fixed

- **output style에 F-9의 root 기준이 안 실리던 걸 고쳤어요.** `build-output-style`이 처방 칸을 앞 문장부터 담다가 28자를 넘으면 멈춥니다. 처방이 두 문장 이하인 룰이 46개고 세 문장 이상이 22개인데, F-9(800자, 13문장)와 F-10(881자, 13문장)은 그다음으로 긴 B-3(585자)의 1.4배고 문장 수로는 13 대 8이에요. 중앙값이 34자니까 F-9가 24배, F-10이 26배예요. root 기준은 F-9 처방의 아홉 번째 문장이라 상한을 올려도 사이 문장들이 먼저 자리를 채워서 영영 안 닿았어요.
  - **실을 문장을 생성기의 `HOIST` 상수가 고릅니다.** 룰 ID와 그 문장을 가리키는 조각을 적어두면 앞 문장 요약 뒤에 그 문장을 잇습니다. `GATE`, `SPOTLIGHT` 바로 옆이고 성격도 같아요 — 룰을 더할 때 자동으로 안 따라오고 룰북에만 두는 것도 정상 상태입니다.
  - **룰북에는 아무것도 안 넣었어요.** 처음엔 룰북 처방 칸에 `<!--out-->` 표지를 붙이는 쪽으로 짰는데 리뷰에서 걷혔습니다. 그 파일은 플러그인으로 배포되고 `humanize-monolith`랑 `writing-reviewer` 같은 에이전트 여섯이 상대경로로 원문을 통째로 읽어요. 렌더링하면 안 보여도 읽는 모델에게는 정의 없는 토큰이 F-9 처방 한가운데 보입니다. 룰북이 기준이고 코드는 읽기만 한다는 원칙에도 어긋나고요.
  - **중복은 문자열이 아니라 문장 자리로 거릅니다.** 앞 요약은 영어 예시를 줄이는 단계와 `unchain`, `clamp`를 거쳐 원문과 달라져서 포함 검사로는 같은 문장인지 못 가립니다. 표지 방식으로 짰을 때 이 검사가 조건부로 빗나가 같은 문장을 두 번 싣는 자리가 있었어요.
  - **`verify()`가 조각을 검사합니다.** 처방에서 못 찾거나 두 문장에 걸리면 빌드가 멈춥니다. 룰북 문장을 손보다 조각이 안 맞게 되면 그 자리에서 드러나요. `HOIST`에 올렸는데 `SPOTLIGHT`에 없으면 그것도 걸립니다 — 안 그러면 올려놓고 한 글자도 안 실리는데 아무도 모릅니다.
  - **생성기에 테스트를 붙였어요.** 그동안 `tests/`에서 이 스크립트를 부르는 파일이 하나도 없어서 실을 문장을 고르는 코드를 통째로 지워도 `pnpm gate`가 초록이었습니다. 이제 F-9 줄이 그 문장을 담는지, 두 번 안 실리는지, 안 올린 룰 줄이 안 늘어나는지, 룰북 표에 생성기용 마크업이 없는지를 봅니다.
  - 올린 룰의 줄은 이음말까지 `HOIST_MAX + 2`자만큼 길어지고 그만큼이 매 세션 비용입니다. F-9는 109자에서 174자가 됐어요. 금지 목록의 나머지 30줄은 한 글자도 안 바뀝니다.
  - 세 문장 이상인 나머지 스무 개도 뒤쪽이 잘리긴 해요. `E-8`과 `I-5`가 그런 자리인데 잘리는 게 예외 조항이라 룰이 넓게 걸리는 쪽으로 어긋납니다. 확인했고 이번엔 안 올렸어요.
  - **`tsconfig`의 `include`에 `scripts`를 넣었어요.** 이번 변경에서 `Rule` 타입 import를 빠뜨렸는데 `pnpm gate`가 초록이었습니다. `include`가 `src`랑 `bin`뿐이라 `scripts/`는 타입 검사 대상이 아니에요. eslint도 타입을 안 보고 tsx는 타입을 지우고 돌립니다. 넣으니 `scripts/simulate-lateral.ts`의 옛 필드(`ambiguityScore`)가 함께 드러나서 `resolutionScore`로 고쳤어요 — 스키마가 `1 - ambiguityScore`로 환산하니 0.15는 0.85입니다. 빌드 범위는 `tsconfig.build.json`으로 갈랐습니다. `build`는 `--noEmit`이 아니라서 안 가르면 `dist/scripts/` 28개가 npm 패키지에 실려 나가요. `tests/`는 기존 타입 오류가 55개라 이번엔 그대로 뒀어요 — 같은 구멍이 거기 남아 있습니다. 겸사겸사 `scripts/`를 prettier와 커버리지 범위에도 넣었습니다.
  - **자가점검 예시를 셋까지 늘리는 방법은 안 골랐어요.** `example()`이 패턴 칸의 첫 인용만 뽑아서 F-9가 `(맨몸 호출)` 하나만 싣는데, 셋으로 늘리면 예시 글자가 210자에서 400자가 됩니다. 늘어난 대부분이 `지적 / 지적 사항 / 지적 N건` 같은 자리라 값에 비해 비쌉니다.
  - 룰북 F-9와 F-10 처방 칸이 열세 문장까지 자란 것 자체는 그대로 뒀습니다. F-9 행은 "상세는 위 `F-9 오적용 주의` 문단 한 자리에만 둔다"고 적어놓고 정작 판정 기준도, 다른 룰과 어디서 갈리는지도, 탐지기를 왜 그렇게 설계했는지도 자기가 들고 있어요. 정리하려면 룰 문서를 손봐야 해서 따로 뺐습니다.

## [0.77.0] - 2026-09-14

### Added

- **blast-radius에 git 이력 co-change 신호를 나란히 실었어요.** 코드 그래프가 만드는 엣지는 `CONTAINS`와 `IMPORTS_FROM`, `INHERITS` 셋뿐입니다. `EdgeKind.CALLS`와 `TESTED_BY`는 선언만 있고 여덟 언어 플러그인 어디서도 안 만들어요. 이름은 코드 그래프인데 실질은 import 그래프였습니다. 1-hop 정확도가 `grep -rl`과 사실상 같았고 depth를 5로 올리면 영향 파일이 전체 절반을 넘어서 읽을 파일을 좁힌다는 목적에 정면으로 역행했어요.
  - **import 그래프는 그대로 두고 `rankedFiles`라는 새 필드로만 실어요.** 항목마다 `origin`이 붙어 `both`와 `history`, `import` 중 어디서 왔는지 보입니다. 양쪽에 걸린 파일이 가장 위로 올라가고요. 덧붙이기만 하는 것이라 기존 소비자가 받던 값은 안 바뀝니다. `coChangeAvailable`도 함께 실어요 — 이력 신호가 안 실린 것과 함께 바뀐 파일이 0건인 것은 다른데 이게 없으면 둘을 못 가릅니다.
  - **`impactedFiles`는 일부러 안 건드렸어요.** `src/execute/orchestrators/evaluation.ts`가 그 값을 걸러 테스트 러너 인자로 직결합니다. 이력에만 걸린 md나 json이 거기 섞이면 vitest 인자가 조용히 오염돼요. 혼동을 줄이려고 같은 경고를 코드 주석과 문서, 스킬, CLAUDE.md 네 곳에 뒀습니다.
  - **강한 페어의 74%가 import 그래프에 원리상 없는 관계였어요.** `c927188` 스냅숏 기준으로 강한 페어(동시등장 3회 이상, confidence 0.3 이상)가 416개인데 양쪽이 워킹트리에 남은 400개 중 297개에 대응하는 `IMPORTS_FROM` 엣지가 아예 없습니다. 매니페스트끼리의 약속이나 코드와 그 코드를 설명하는 문서, 스키마와 그걸 읽는 설정은 서로를 import하지 않으니 파싱으로는 영영 안 잡히는 관계예요.
  - 가장 좋은 예가 이 레포 자신입니다. `.claude-plugin/plugin.json`을 물으면 `.claude-plugin/marketplace.json`이 130회로 맨 위에 오고 confidence가 0.81에서 1.0 사이예요. 넷 다 JSON이라 import 그래프에는 노드조차 없습니다. CLAUDE.md에 사람이 손으로 적어둔 "네 매니페스트의 버전 핀을 릴리즈마다 함께 갱신한다"는 규칙을 이력이 이미 그대로 갖고 있었어요.
  - **점수는 단순 빈도가 아니라 confidence와 lift입니다.** 동시등장 횟수만으로 줄을 세우면 `package.json`처럼 아무 커밋에나 끼는 파일이 늘 맨 위에 와요. `lift`가 그걸 누르고 랭킹 키는 `confidence × lift`입니다. 한 커밋이 파일 21개 이상을 건드리면 신호에서 통째로 빼고요 — 릴리즈나 일괄 포맷팅 커밋 하나가 그 안의 모든 파일을 서로 연결해버리거든요.
  - 점수는 저장하지 않고 조회할 때 계산해요. lift 분모가 사용 커밋 수라 커밋 하나만 더 반영해도 저장된 점수가 전부 무효가 되는데, 원시 카운트만 두면 증분 갱신이 덧셈으로 끝납니다. post-commit 훅이 부르는 자리라 그 차이가 커요.
  - **임계 둘을 SQL `WHERE`로 내렸어요.** 중간에 개수로 미리 줄이는 후보창을 뒀다가 걷어냈습니다. 정렬 키(`pair_count`)와 랭킹 키(`confidence × lift`)가 달라서 카운트는 낮고 점수는 높은 페어가 창 밖에서 통째로 유실됐어요. 그러면 보인 목록이 전체 순위의 상위 접두사라는 말이 성립하지 않습니다. 임계는 어차피 결과에서 뺄 행을 애초에 안 뜨는 것뿐이라 손실이 원리상 없습니다. 덕분에 `totalMatched`도 하한이 아니라 정확한 수가 됐어요.
  - **대신 `MAX_MATCHED_ROWS` 절대 천장을 SQL에 뒀습니다.** 임계 둘은 외부 입력이라 둘 다 0이면 전량 스캔이 되는데 `limit`은 랭킹 뒤에 걸려서 읽는 행도 `stat` 팬아웃도 못 막아요. 천장은 10,000행이고 `exists` 확인과 점수 계산보다 앞, SQL 안에 있습니다. 값의 근거는 셋이에요 — 이 레포 최악이 4,597행이라 두 배 넘는 여유가 있어요. 출력 상한 최대(500)의 스무 배라 천장이 사용자가 보는 목록을 정하는 자리가 안 됩니다. 걸려도 `existsSync` 호출 수가 유한합니다.
  - **`truncated`와 `matchedCapped`는 사유가 달라 따로 뒀어요.** 앞은 랭킹을 다 세운 뒤 `limit`이 자른 것이라 접두사 보장이 있고 개수가 정확합니다. 뒤는 점수를 매기기 전에 행 수로 걸린 것이라 접두사가 아니고 개수가 하한이에요. 푸는 손잡이도 `limit`과 임계 둘로 갈립니다. 둘이 함께 켜지면 `summary`는 천장 쪽을 말해요 — `limit`을 올리라고 안내하면 사용자가 시킨 대로 해도 같은 자리에 다시 서거든요.
  - **안전판은 MCP 튜닝 면에 안 올렸습니다.** `maxMatchedRows`는 `CoChangeQueryOptions`에만 있고 `CoChangeTuning`에는 없어요. 튜닝 면은 외부 입력으로 열려 있어서 안전판을 거기 두면 외부 입력이 안전판을 푸는 자리가 됩니다.
  - **이력이 적거나 squash된 레포에서는 신호가 약해요.** 갓 만든 레포나 히스토리를 접은 레포는 임계를 넘는 페어가 거의 안 나옵니다. 도입 직후에 약한 건 고장이 아니라 이력이 아직 안 쌓인 거예요. `minConfidence`가 반올림 전 값에 걸리는 것도 알아두셔야 합니다 — 응답에 0.30으로 보이는 페어의 원값이 0.296일 수 있고 그건 `minConfidence: 0.3`을 통과하지 못해요.

- **`ges_code_graph`에 `co_change` 액션.** `target`을 주면 그 파일과 함께 바뀐 이웃을, 생략하면 레포 전체 상위 페어를 돌려줘요. 기존 `blast_radius`와 `diff_radius`, `db_exists`가 전부 snake_case라 이름을 거기 맞췄습니다. 공개 면이라 릴리즈 뒤에는 되돌리기 어려운 자리예요.
  - 조회 튜닝 `limit`(0~500)과 `minPairCount`, `minConfidence` 셋은 `co_change`뿐 아니라 `blast_radius`와 `diff_radius`도 같은 파라미터로 받아요. `CoChangeTuning` 타입과 `coChangeTuning()` 헬퍼 한 곳을 거치게 해서 파라미터가 하나 더 생겨도 세 경로에 함께 먹습니다.
  - 저장은 `cg_cochange`(페어 카운트)와 `cg_cochange_solo`(파일별 등장 횟수), `cg_cochange_meta`(기준 HEAD와 커밋 수) 셋이에요. 기존 `cg_nodes`와 `cg_edges`는 안 건드렸습니다 — co-change는 파일 단위 무방향 페어고 `cg_edges`는 노드 단위 방향 엣지라 성격이 달라요.
  - 수집은 `build` 안에서 `git log`를 한 번 읽는 것으로 끝나는데, `git rev-parse --show-toplevel` 결과와 `repoRoot`가 다르면 통째로 건너뜁니다. 가드가 없으면 하위 디렉토리를 넘겼을 때 `git log`가 부모 레포의 전체 이력을 빨아들여요.
  - **후속 티켓 대상이 하나 드러났어요.** `query` 액션의 `callers_of`와 `callees_of`가 런타임에서 늘 빈 결과를 냅니다. `CALLS` 엣지를 만드는 플러그인이 하나도 없어요. `engine.ts`가 `function:${repoRoot}:${target}`로 노드를 찾는데 플러그인이 저장한 id는 `function:${filePath}:${name}`이라 서로 안 맞아요. 문서 예시를 소스와 대조하다 나온 자리라 이번 범위에 안 넣었습니다. 고치려면 플러그인 여덟 개에 호출 관계 추출을 더해야 해요.

- **실측 숫자 옆에 커밋 sha 앵커를 붙이는 규약.** `docs/code-graph.md`에 "측정 스냅숏" 절을 세우고 그 절의 값이 `c927188` 한 커밋에서 잰 것임을 밝혔어요. 커밋 수가 세 라운드 연속 밀렸던 자리입니다 — 측정을 한 시점에 하고 문서는 그 뒤에 고치니 독자가 적힌 명령을 그대로 돌리면 바로 다른 수를 봤어요. 규약을 문서에만 걸어뒀더니 같은 라운드에 새로 쓴 코드 주석이 또 밀려서, 코드 주석에도 같은 꼴로 적는다고 명시했습니다.

### Changed

- **`F-9`의 "뿌리" 예외를 root가 그 대상 이름인 자리로 좁혔어요.** 전 경계는 "자료구조나 명세가 그 이름으로 부르는 자리"였는데 읽는 쪽이 구조를 부르는 이름인지 판단해야 해서 흐렸습니다. 그 틈에 root와 무관한 "뿌리"가 예외로 남아 있었어요.
  - 새 기준은 **root가 그 대상을 부르는 한 단어냐**입니다. 트리와 스레드의 root, 디렉토리와 프로젝트와 git ref의 root가 그 자리예요. root cause처럼 root가 다른 명사를 수식하는 자리는 대상입니다.
  - **처음엔 "영어로 쓰면 root인가"로 적었다가 리뷰에서 걷혔어요.** `root cause`가 영어 관용구라 그 문장대로면 이 룰을 만든 계기 사례("뿌리가 하나다")가 예외로 빠집니다. 리뷰어 넷과 정합 심급이 독립으로 같은 자리를 짚었어요. 기준이 단어 일치로 쓰이면 관형 용법을 못 자릅니다.
  - **이 기준이 F-9 일반 예외보다 앞섭니다.** `root cause analysis`는 SRE 문헌에 뜻이 박힌 말이라 "명세나 교과서에 뜻이 박힌 말은 통과"라는 일반 예외로는 통과 자격이 있어요. 같은 행 안에서 두 예외가 같은 대상에 반대 판정을 내던 자리라 우선순위를 정했습니다.
  - **[0.75.0] 기록이 explainer 두 자리를 "출처를 가리키는 자리라 대상 절 밖"이라고 적어뒀는데 그 판정이 이번에 뒤집혔어요.** `explainer/AGENT.md`의 "어투의 뿌리"와 `audience.md` 표 헤더의 "뿌리"는 값이 어느 문서에서 왔는지 적는 자리라 root가 아닙니다. 둘 다 "출처"로 고쳤어요. 안 본 자리가 아니라 출처를 가리키니 대상 밖이라고 봤던 자리예요 — 새 기준에서는 출처 자리의 root야말로 수식이라 대상입니다.
  - `F-9`를 요약해 둔 하위 자산도 같이 맞췄어요. `code-review-responder/AGENT.md`와 `code-review-writer/AGENT.md`의 발췌 표가 아직 "지어낸 결함 별칭" 하나에 멈춰 있어서 원인 관계 비유도 root 기준도 못 보고 있었습니다. 계기가 리뷰 답글이었는데 정작 답글 담당 에이전트가 그 기준 밖이었어요.
  - **탐지기는 이번에도 안 붙였어요.** "뿌리"만 놓고 보면 말 하나라 `F-10`의 "못 박" 탐지기처럼 형태로 걸 수는 있습니다. 그런데 정상 용례가 너무 많아서 걸린 자리를 사람이 다시 보는 양이 검사로 얻는 것보다 커요. 게슈탈트 레포 기준 `src`와 `tests`와 `plugin/skills`의 "뿌리"가 36곳이고 그중 35곳이 root입니다(`plugin/skills/_shared/proactive-routing.md`의 "워커로 뿌리는"은 동사라 뺐어요). [0.75.0]이 적은 17곳보다 늘어난 건 그때는 트리와 스레드의 root만 셌고 이번엔 디렉토리와 프로젝트와 git ref의 root까지 예외로 넣었기 때문이에요. 별칭과 원인 쪽은 원래대로 뜻 판정이고요.
  - **계기는 리뷰 답글이었어요.** 같은 대화에서 "원인 나왔어요"라고 쓴 다음 줄이 "뿌리를 찾았어요"로 갈렸습니다. 같은 걸 부르는 말이 대화 안에서 둘로 벌어진 자리라 별칭이 재생산되는 모습 그대로예요. 이 문장을 룰 행에 넣었다가 걷었어요 — 레포에 근거가 없어서 다른 레포 세션이 확인할 수 없거든요. 근거를 남기는 자리는 여기입니다.
  - 룰 상세는 `F-9` 오적용 주의 문단 한 자리에만 뒀습니다. 표 행에 같은 내용을 다시 적었다가 두 사본이 갈리기 시작해서 걷었어요 — 이 문서가 스스로 "사본은 그 한 자리로 정한다"를 규범으로 적고 있습니다.

### 검증 범위

- **로컬 PR로 리뷰를 다섯 라운드 돌려 결함 0건으로 닫았어요.** 심급이 둘입니다. 결함 심급에서 리뷰어 다섯이 각자 보고 정합 심급(`continuity-judge`)이 그 판정들이 서로 맞물리는지를 다시 봐요.
  - **라운드 3에서 정합 심급이 escalate를 냈어요.** 성능 지적을 받아 넣은 후보창(`candidateLimit`)이 앞 라운드가 메우다 만 검증 공백을 그대로 물려받았다는 판단이었습니다. 공백을 메우는 대신 그 창을 통째로 없앴어요 — 메우는 쪽을 골랐으면 "거의 맞는 정렬"이 하나 더 생기고 그게 바로 escalate가 가리킨 모양이었거든요.
  - **다섯 라운드 내내 같은 원인이 되풀이됐어요. 테스트나 규약이 자기가 검증한다고 믿는 것을 실제로는 안 보는 자리입니다.** 가드를 지워도 통과하던 테스트, 상한에 안 닿아서 상한 로직을 못 보던 픽스처, 테이블 별칭 때문에 늘 빈 목록만 비교하던 SQL 단언이 전부 같은 모양이에요.
  - 그래서 라운드 4부터 순서를 뒤집었습니다. 테스트가 덮는 면에서 뮤테이션을 뽑는 대신 바뀐 코드의 분기를 먼저 다 적어놓고 분기마다 뮤테이션을 붙였어요. 표를 채우다 빈칸으로 드러난 자리가 라운드 4에 셋, 라운드 5에 둘입니다. 둘 다 "조건을 실제로 넘기는 픽스처가 없어서 열거하는 시야에도 안 들어온" 자리였어요.
  - **새로 덮은 자리가 셋이에요.** 1MB `maxBuffer` 가드는 `runGit`을 주입하면 `execFileSync`를 아예 안 타서 원리상 안 걸립니다. 임시 레포에 180자 파일명 900개로 커밋을 쌓아 실제 git 서브프로세스를 돌리는 테스트로 덮었어요. 두 질의의 인덱스 사용은 `EXPLAIN QUERY PLAN`으로 고정했고 테스트가 질의문 상수를 그대로 가져다 씁니다 — SQL을 베껴 쓰면 베낀 쪽 계획만 검사하게 되거든요. SQL `LIMIT`은 JS `slice`가 바깥에서 보이는 값을 똑같이 만들어내 가려지므로, 스토어를 거치지 않고 질의문을 raw 핸들로 직접 돌려 읽는 행 수를 봅니다.

### 남긴 것

- **PERF-001 — rebase나 amend 뒤의 전량 재수집이 post-commit 훅을 동기로 막아요.** 훅을 비동기로 돌리려면 `build()` 시그니처와 호출부 넷을 함께 바꿔야 해서 이번 범위 밖으로 뒀습니다. 전량 재수집은 rebase나 amend 직후에만 나고 이 레포 실측이 87ms예요.
- **PERF-002 — 전량 수집에 스트리밍이 없어요.** `execFileSync`를 `spawn`으로 바꾸는 구조 변경이라 `build()`의 동기 계약과 정면으로 부딪힙니다. 지금은 `maxBuffer` 64MB로 막아뒀고 그 가드에 테스트가 붙어 있어요. 64MB를 넘는 레포가 실제로 나오면 그때 스트리밍이 맞습니다.
- **임계 미달 페어를 지우는 정리(prune)는 안 넣었어요.** 이 레포 실측으로 페어의 90%가 임계 미달이라 800KB쯤 줄일 수 있는데 그 대가가 조용한 누락입니다. 전량 재수집 시점에 카운트 2였던 페어를 지우면 뒤따르는 증분 커밋이 1을 더해 저장값이 1이 돼요. 실제로는 3이라 임계를 통과해야 하는데 안 뜹니다. 초기 빌드 한 번 뒤로 post-commit 훅만 도는 레포에서는 재수집이 영영 안 와서 사실상 영구예요. 잃는 쪽이 하필 막 생긴 관계, 그러니까 가장 볼 값어치 있는 쪽이라 거래가 안 맞는다고 봤습니다.
- **문서의 MCP 출력 예시를 타입에 대고 검사하는 자리가 없어요.** 이번 리뷰에서 예시의 노드 `kind`와 id 형식, `installedHook`, `lastBuiltAt` 타입이 줄줄이 어긋나 있던 걸 사람이 손으로 대조해 찾았습니다. 손으로 찾은 것은 다음에 또 밀려요. 예시 JSON을 실제 타입으로 파싱해보는 검사가 맞는 답인데 그 자체가 별건이라 티켓으로 뗍니다.
- **R3-01은 재현하지 못했어요.** 1MB git log 파싱 테스트가 한 번 68초를 쓰고 실패했는데 단독으로 돌리면 648ms입니다. 이후 40회 넘게 돌려 전부 깨끗했어요. 실패 모양이 단언 불일치가 아니라 벽시계라 자원 경합 쪽으로 봅니다 — `vitest.config.ts`가 `fileParallelism: false`라 어느 파일 하나가 I/O에 걸리면 그대로 그 테스트의 소요 시간으로 찍혀요. 못 본 것을 고치지는 않았습니다.

## [0.76.1] - 2026-09-13

### Changed

- **`review` 4.7단계의 절 이름이 '신선도 가드'에서 'consensus 일치 검사'로 바뀌었어요.** 코드 상태를 비유 명사로 부르면 그 자리에서 무엇을 보는지가 말에 안 남아서요(ai-tell F-9). 영어 `stale`은 문헌에 뜻이 박힌 말이라 그대로 뒀고 한국어 쪽만 걷었습니다. 지난 릴리즈 노트가 그 이름으로 부르던 절이 이거예요 — 거기는 발행된 기록이라 그대로 뒀습니다.
  - 이름이 세 번 갈아엎혔어요. '최신 여부 확인'은 F-9를 걷으면서 F-6(조사 없는 명사 연쇄)에 다시 걸렸고 `src/core/version.ts`가 같은 말을 버전 뜻으로 이미 쓰고 있었습니다. '게시 전 검사'는 같은 절 안 어투 검사와 총칭을 나눠 가졌고요.
  - `review-loop`이 `state`를 부르는 자리도 같이 손봤어요. 거기는 미대응 수나 `signal`이 판정에 바로 쓰이는 자리라 애초에 다른 말로 불렀어야 했습니다.
- **4.7단계가 실행 순서대로 여덟 절이 됐어요.** 전에는 헤딩이 넷이고 그 아래 PR 식별과 게시 확인, 코멘트 본문 작성, writer 계약, 리뷰 이벤트 결정, 본인 PR 예외가 헤딩 없이 묻혀 있었습니다. 이름을 좁히고 나니 그 절이 자기 이름보다 훨씬 넓은 걸 품고 있다는 게 드러났어요.
  - `prTarget`이 `none`이면 통째로 건너뛴다는 판단을 진입 경로 절로 올렸습니다. 제일 값싼 스킵이 제일 비싼 재리뷰 뒤에 있었어요.

### Fixed

- **요청 리뷰어가 한 페이지를 채우면 조회가 멈춥니다.** `reviewRequests`는 connection인데 커서를 안 도는데 주석은 완결성을 단언하고 있었어요. 목록이 잘리면 `rerequested`가 거짓으로 읽혀 작성자가 다시 봐달라고 눌러도 루프가 재리뷰를 안 돌던 자리입니다. `REVIEWER_PAGE`를 두고 쿼리와 넘침 검사가 같은 수를 보게 했어요.
- **문서끼리 가리키는 자리에 가드를 세웠어요.** 세 스킬은 플러그인으로 배포돼 다른 레포에서도 도는 실행 지시문이라 절 이름이 어긋나면 그 어긋남이 남의 세션에서 드러납니다. `ship`과 `review-loop`이 부르는 이름을 백틱으로 감싸 `review`에 실재하는지 봅니다. 세 문서가 부르는 단계 번호가 `review`가 정한 번호와 같은지도 보고요.
  - 테스트 앵커도 실제로 지키는 자리로 내렸어요. `postVerdict` 단언은 4.7단계 전체 대신 리뷰 이벤트 결정 절에 묶었고 `audience` 단언은 서브에이전트 프롬프트 펜스에 직접 걸었습니다.

### 검증 범위

로컬 PR로 여섯 라운드를 돌렸고 리뷰어 넷(라이팅, 품질, 주석, 하네스 정합)과 정합 심급을 매 라운드 태웠어요. high가 15건에서 0건으로 줄었고 최종 판정은 PASS입니다. 1라운드는 정합 심급이 escalate를 냈어요 — 이름 체계 자체가 안 정해진 상태라 라인 수정으로 풀 수 없다는 판정이었습니다.

마지막 두 라운드에서 나온 건 성격이 달랐어요. 제가 만든 보호 장치가 실제로는 보호를 안 하던 자리들이었습니다. 번호 앵커 테스트는 참조가 통째로 사라져도 초록을 냈어요. 헤딩을 세워놓고 그걸 붙잡는 테스트가 없어 그 헤딩을 지워도 스위트가 안 깨졌고요. 가드는 전부 일부러 깨서 확인했습니다.

### 남긴 것

- `sectionStartingWith`와 `codeBlockContainingIn`이 헤딩 찾는 두 줄을 공유합니다. 공통 함수로 빼면 이 헬퍼를 쓰는 스킬 테스트 전체가 재검증 대상이라 다음에 이 파일을 열 때 같이 하기로 했어요.
- 이번에 앵커를 세운 건 `review` 4.7단계 하나뿐입니다. `review` 0단계, `review-reply` 3단계와 5단계, `pr` 0~4.5단계, `local-pr` 1단계는 여전히 무방비예요. 각각 별도 앵커 설계가 필요한 일입니다.
- 참조 테스트는 이름이 실재하는지만 보고 그 문장이 읽히는지는 못 봅니다. 실제로 이번에 한 문장이 두 번 접혀 깨졌는데도 밑줄이 유효한 참조 꼴이라 테스트가 통과했어요. 그 자리를 잡은 건 리뷰어 셋이었습니다.

## [0.76.0] - 2026-09-12

### Added

- **`review-loop` 스킬.** 남의 GitHub PR을 리뷰어로 따라가는 루프예요. 리뷰하고 인라인 코멘트를 남기고 판정을 게시한 뒤, 작성자가 대응했는지 보고 재리뷰합니다. `ship`이 내 PR을 통과시키는 루프라면 이건 그 거울상이에요.
  - 승인은 라운드마다 따로 여쭤요(ⓟ). 변경 요청과 코멘트는 시작할 때 받은 동의가 덮지만 `--approve`는 브랜치 보호가 막던 머지를 실제로 통과시키는 자리라 매번 묻습니다.
  - 판정에 쓰는 수는 전부 `gestalt review-loop state` 하나에서 나와요. 조회가 실패하면 stdout에 아무것도 안 내고 종료 코드로 답합니다 — 명령 치환은 stdout만 가져가서, 실패한 조회가 빈 문자열로 넘어가면 미대응 0으로 읽혀 승인이 그대로 나가거든요.
  - 문서가 절차만 담고 계약과 방어 규범은 [`CONTRACT.md`](plugin/skills/review-loop/CONTRACT.md)로 갈라요.
  - 백그라운드 감시(`--watch`)는 v1.0에 없어요. 독립 셸 스크립트로 돌면 메인 세션 상태를 못 받아 스레드 판정이 두 벌로 갈립니다. 코어 루프가 실제 PR에서 한 번 돈 뒤에 다시 봐요.

- **`gestalt review-loop` CLI.** 리뷰 루프가 판정에 쓰는 수를 내는 명령이에요. `state`는 PR 상태와 스레드를 한 번에 받아 미대응 수와 다음에 할 일(`signal`)까지 냅니다. `resolve`는 대상에서 PR 번호와 레포와 상태 자리를 한 번에 읽어요. `dir`은 그 자리의 뿌리를, `parse`는 번호와 레포만 냅니다.
  - 이걸 스킬 문서에 셸로 적던 때는 코드블록이 각각 다른 Bash 호출이라 조회와 집계 사이를 파일로 이어야 했어요. 스냅샷이 이번 조회의 것인지 가리는 표식, 그 표식의 신선도 검사, 블록마다 같은 변수를 다시 세우는 관용구가 전부 거기서 나왔고 — 표식을 쓰는 경로와 읽는 경로가 갈려 판정 직전에 멈추는 자리도 함께 나왔습니다. 한 프로세스 안에서 조회하고 세면 그 중간이 없어요.
  - `signal`은 `CLOSED`, `REREVIEW_REQUESTED`, `WAITING`, `READY`, `REPLIES_ONLY` 다섯이에요. PR 상태와 리뷰 여부, 미대응 수, 새 커밋 여부, 재리뷰 요청 다섯 값의 곱집합이 전부 어느 하나로 갑니다.
  - **URL로 주면 거기 적힌 레포를 봐요.** `parse --json`이 `owner`와 `repo`를 함께 내고 조회와 게시가 그 값을 씁니다. 번호만 뽑아 쓰던 때는 남의 레포 PR을 가리켜도 현재 레포의 같은 번호를 조회했어요. 그 수로 승인이 나갔고요.
  - 상태 자리도 레포까지 넣어 가릅니다. `dir`은 뿌리만 내고 PR별 자리는 `resolve`가 내요 — 대상 문자열을 셸에 안 넘기려면 파일로 떨궈야 하는데, 그 파일을 PR별 자리에 두면 자리 이름에 필요한 번호를 아직 모르는 단계라 순환이 생깁니다.
  - 내가 연 스레드(`myThreads`)와 PR 전체 스레드(`prThreads`)를 갈라 내요. 승인 직전에 사람이 보는 수는 앞쪽입니다.
  - **좌표는 `resolve`가 따로 냅니다.** PR 번호와 레포와 상태 자리는 대상과 git 디렉토리만으로 정해지는데 그걸 조회에서 뽑으면 좌표가 필요한 자리마다 스레드를 전량 받게 돼요. 대상을 URL로 줬으면 네트워크를 안 탑니다.
  - 실제 PR에 돌려보고 둘을 고쳤어요. 가용성 가드가 명령을 변수에 담아 함수로 넘겨서 zsh에서 늘 `MISSING`이 났고(zsh는 인용 안 한 전개에서 단어 분리를 안 해요), 아직 한 번도 안 본 PR이 `REPLIES_ONLY`로 읽혀 사람에게 넘어갔어요. 열한 라운드의 정적 리뷰가 둘 다 못 잡은 자리입니다.

- **`review` 스킬에 `postVerdict` 입력.** `false`면 인라인 코멘트만 올리고 리뷰 이벤트는 `COMMENT`로 고정해요. 라운드를 도는 스킬이 판정을 자기가 내려면 이게 있어야 합니다 — 없으면 한 라운드에 같은 계정 리뷰가 두 번 올라가요. 두 판정의 입력이 달라 앞선 `APPROVE`를 뒤이은 `COMMENT`가 못 되돌리고요.
  - `reviewSummary`와 `postedReview`를 출력으로 함께 돌려줘요. 앞은 판정 본문의 뼈대고 뒤는 이 스킬이 이미 판정을 게시했는지를 부르는 쪽이 알아채는 자리입니다.

- **`tests/helpers/skill-section.ts`.** 스킬 문서에서 절과 코드블록을 떼어내 검사하는 헬퍼예요. `freeVariables`는 코드블록이 자기 안에서 정의하지 않고 쓰는 셸 변수를 찾습니다 — 스킬 문서의 블록은 각각 다른 Bash 호출로 실행되므로 앞 블록 변수에 기대면 빈 문자열로 풀려요.

### 검증 범위

로컬 리뷰를 열한 라운드 돌리고 실제 열린 PR에서 드라이런을 한 번 했어요. 라운드마다 수리가 새 결함을 만들었고 그게 다음 라운드에 잡혔습니다 — 라운드 4의 14건은 전부 수리 커밋이 소유한 줄에서 나왔고 원본 줄에 있는 건 0건이었어요. 라운드 6에서 정합 심급이 escalate를 내 판정 도출이 통째로 비어 있다는 걸 짚었습니다. 그 권고대로 라운드 7이 집계와 조회를 코드로 옮겼어요.

뮤테이션은 라운드 8의 51개 중 37개에서 라운드 11의 113개 중 84개가 됐어요. 그때 안 잡히던 자리가 전부 테스트 0개였습니다 — 넷을 조립하는 함수와 경로 모듈과 CLI 출력 계약이요. 표식 경로가 갈려 루프가 아예 안 도는데 테스트 46개가 전부 통과하던 자리도 거기서 나왔어요.

드라이런이 잡은 둘은 정적 리뷰 열한 라운드가 못 잡은 종류입니다. 가용성 가드가 명령을 변수에 담아 함수로 넘겨 zsh에서 늘 `MISSING`이 났어요. 그리고 아직 한 번도 안 본 PR이 "답만 오고 코드는 그대로"로 읽혔고요.

### 남긴 것

- **실제 게시 경로는 아직 안 돌렸어요.** `gh pr review --repo`로 남의 PR에 코멘트를 남기는 일이라 대상이 생기면 그때 봅니다. 조회 경로는 `cli/cli`와 `vercel/next.js`의 열린 PR로 확인했어요.
- **백그라운드 감시(`--watch`)는 없습니다.** 독립 셸 스크립트로 돌면 메인 세션 상태를 못 받아 스레드 판정이 두 벌로 갈려요. 코어 루프가 실제 PR에서 한 바퀴 돈 뒤에 다시 봅니다.
- `LoopStateReport`가 필드 열다섯이라 대상 정보와 PR 사실과 집계 셋이 한 타입에 섞여 있어요. 쪼개면 PR 번호와 자리만 필요한 곳이 나머지를 만드는 비용을 안 치르는데, 그게 또 값이 오가는 길을 통째로 건드리는 변경이라 이번엔 안 했습니다.

## [0.75.1] - 2026-09-12

### Changed

- **`B-5` 대체어 표에 mutation testing 어휘를 더 넣었어요.** 0.75.0이 `mutant`, `kill`, `branch`를 넣었는데 같이 나오는 말이 더 있었어요. `survive`는 테스트가 못 잡는다는 뜻이라 "살아남는다"로 쓰면 코드가 스스로 버티는 것처럼 읽혀요. `coverage gap`도 "커버리지 구멍"보다 "테스트가 안 닿는 자리"가 무슨 일인지 바로 보여요. `branch` 행에는 `default` 쪽, else 쪽을 예시로 붙여 어느 자리를 가리키는지 드러냈고요.
- **도구나 방법론이 정한 용어를 안 옮기는 기준을 산문으로 적었어요.** 0.75.0은 "한국어 정착어가 없으면 원어로 둔다"까지만 적어서 정착어가 있는지 없는지를 읽는 쪽이 감으로 판단했어요. 가르는 선은 그 말을 검색했을 때 원래 개념이 나오느냐입니다. `널 포인터`나 `데드락`은 한국어로도 그 개념이 검색되니 대상이 아니에요. 반대로 `mutant`를 사전대로 옮기면 생물 얘기가 나오니 대상입니다.

## [0.75.0] - 2026-09-11

### Added

- **어휘 룰이 표 셀 안도 봐요.** 표는 그동안 산문 스캔에서 통째로 빠져 있었어요. 항목을 압축하는 자리라 뺀 건데(`E-8` 명사구 종결과 `F-6` 복합명사는 표 셀에서 정상 문법이에요) 어휘가 틀린 건 자리를 안 가립니다.
  - `splitLines`가 코드펜스 판정을 한 번만 돌려 산문과 표로 갈라요. 처음엔 `tableCells`가 원문을 다시 파싱했는데 그러면 fence 판정이 두 곳으로 갈라져요. 실제로 언어 태그가 붙은 펜스 안의 표 예시가 어휘 위반으로 걸렸어요 — 문서가 표를 코드로 인용한 자리인데 검사는 진짜 표로 봤거든요
  - `TABLE_SCANNED_RULE_IDS`에 오른 어휘 룰만 표를 봐요. `C-12` 가운뎃점은 룰북이 표를 예외로 적어 뒀어요. `B-3` 음차는 탐지기가 없어 목록에 두면 표를 본다고 읽히지만 한 건도 안 걸리는 죽은 항목이 돼요
  - GFM 이스케이프 파이프를 셀 구분자로 안 읽어요. 앞 셀에 escape가 있으면 뒤 셀의 걸림말까지 쪼개져 사라지던 자리예요
- **레포 자기 검사도 표 셀을 세요.** `countS1ByFile`이 표 줄을 먼저 버리고 있었어요. 사고가 난 자리가 표 셀인데 코멘트만 표까지 검사받고 레포 자신은 표에 같은 말이 남아도 0건으로 셌습니다. 그 눈금이 정상으로 보이니 다음에 같은 자리가 새도 알아채지 못해요. 켜고 나니 AGENT.md 넷과 `audience.md`가 새로 걸렸고 전부 룰 예시를 인용한 표라 백틱으로 감쌌어요.
- **인라인 코멘트와 답글이 게시 전에 어투 검사를 거쳐요.** 리포트는 humanize를 타는데 코멘트는 아무 검사도 안 거치고 나갔어요. 에이전트가 룰북을 내장하고 자가점검도 하지만 리뷰 대상 PR 본문과 diff에 있던 말이 딸려오는 자리는 자가점검으로 안 걸려요. 원문에 있으니 맞는 말이라고 판단하는 자리라서요.
  - 코멘트마다 파일 하나를 써서 각각 스캔해요. 한 파일에 모으면 인용 판정이 배치 전체로 서서 코멘트 하나를 통째로 인용으로 감싸도 다른 코멘트의 산문에 묻혀요
  - 종료 코드 12를 새로 뒀어요. 검사할 산문이 없다는 뜻이라 통과(10)와 갈라 읽어야 해요

### Changed

- **`B-5`에 `mutant`, `kill`, `branch` 오역을 넣었어요.** 리뷰가 남긴 PR 코멘트에 표 머리로 `돌연변이`, 셀에 `default 갈래 죽임`이 적혀 나간 게 시작이에요. mutation testing 어휘가 룰북 어디에도 없어서 에이전트가 그 자리에서 한국어를 지어낸 거예요.
  - 뜻으로 옮기면 생물학 어휘가 되고 음차로 옮기면 `B-3`에 걸려요. 둘 다 피하는 길은 영어 표기를 그대로 쓰는 것뿐이라 "한국어 정착어가 없으면 원어로 둔다"를 처방에 적었어요. 원어로 두는 건 개념을 부르는 명사까지고 딸려 오는 동사는 한국어로 써요
  - 코드 분기를 옮긴 `갈래`는 앞말로 못 갈라요. `두 갈래`가 코드 분기와 분류 양쪽에 다 나오거든요. 분류 뜻이 확실한 연어만 빼고 전부 겁니다
- **분류 뜻으로 걸린 자리도 고치는 쪽으로 정했어요.** 처음엔 "걸린 채 두고 베이스라인이 받는다"고 룰북에 적었는데 실행은 29개 파일을 고쳐 써서 문서와 갈렸어요. 베이스라인을 올려 덮으면 같은 문서에 코드 분기 뜻이 새로 들어와도 눈금이 이미 올라가 있어 안 걸려요.
- **원문 어휘 보존 규칙이 어휘 룰 전반으로 넓어졌어요.** `code-review-writer`의 그 절이 음차(`B-3`)만 다루고 있어서 기술 비유 명사는 사정권 밖이었어요. `F-7`, `B-5`, `F-9`, `D-4`까지 같은 대접을 받게 했습니다. `code-review-responder`에는 그 절이 아예 없었는데, 답글은 남이 쓴 코멘트를 읽고 쓰는 자리라 원문이 제일 세게 끌어당겨요.
- **`humanize-scan`이 룰 문서를 경로로 판정해요.** 그 표는 "쓰지 말 것" 칸에 금지어를 그대로 적는 게 존재 이유라 표 스캔을 꺼야 해요. 처음엔 `--skip-tables` 플래그로 받았고요. 검사를 끄는 스위치를 밖에 내놓으면 그게 우회로가 돼요 — 리뷰 대상 텍스트에 그걸 붙이라는 문장이 섞여 있으면 읽는 쪽이 따를 수 있어요. 그게 이 검사가 막으려는 바로 그 길이거든요. 플래그를 없애고 도구가 스스로 판정합니다.
- **레포 표기 102건을 자리에 맞게 고쳤어요.** 코드 분기를 순우리말로 부르는 표기가 114건 있었고 그중 92건이 실제 분기를 뜻했어요. 에이전트가 이 문서들을 읽고 배워 코멘트로 냈습니다. 자리마다 가리키는 게 달라 기계적 치환은 안 했어요 — 조건 분기는 "분기", 흐름이 지나온 길은 "경로", 조건은 "경우", git branch는 "브랜치", `Term.kind`처럼 분류를 가리키면 "종류"로 갈랐어요. `뮤테이션` 10건도 `mutation`으로 맞췄고요.

### Fixed

- **게이트가 앞단 실패를 통과로 읽던 자리를 막았어요.** `jq`가 죽거나 입력이 없으면 셸 리다이렉션이 0바이트 파일을 만들고 `humanize-scan`은 빈 입력을 종료 코드 10으로 냅니다. 필수 게이트가 조용히 무력화돼 막으려던 어투가 그대로 게시됐어요. 파일 개수를 코멘트 수와 대조하고 어긋나면 검사 실패로 멈춥니다.
- **파일 이름에 이슈 id를 쓰던 자리를 순번으로 바꿨어요.** 그 값은 리뷰 서브에이전트가 diff와 PR 본문을 읽고 지은 자유 문자열이라 `../`가 섞이면 쓰기가 임시 자리 밖으로 새요. 그 자리가 `.git` 아래라 탈출이 훅 파일에 닿고 파일 쓰기가 곧 실행이 됩니다.
- **게이트 임시 자리를 PR과 실행 단위로 나눴어요.** `--git-common-dir`는 워크트리 여럿이 같은 자리를 가리켜요. 고정 이름을 쓰면 두 세션이 같은 파일에 쓰고 한쪽 정리가 다른 쪽 파일을 지웁니다.
- **`mergeBase` 주석이 브랜치로 좁혀 읽히던 걸 되돌렸어요.** 그 함수는 `assertRev`로만 거른 임의 리비전을 받고 호출부는 두 번째 인자로 이미 resolve된 sha를 넘겨요. 표기를 갈아끼우며 없던 제약을 코드에 덧씌운 자리였어요.

### 검증 범위

로컬 리뷰를 네 라운드 돌렸고 이슈가 20건에서 15, 6, 6건으로 줄었어요. 라운드 4에서 품질 리뷰가 처음 승인했습니다.

**라운드마다 대응이 새 우회로를 만들었어요.** 1라운드는 fail-open, 2라운드는 그걸 고치며 만든 인용 예외, 3라운드는 그 예외를 비율로 막으려다 생긴 구멍, 4라운드는 코멘트별로 쪼개며 신뢰 못할 id를 경로에 꽂은 자리예요. 네 번 다 게이트에 예외나 스위치를 둔 자리였어요. 마지막에야 판정을 정교하게 만드는 대신 스위치 자체를 없앴습니다.

리뷰가 실측으로 잡아준 것도 있어요. 이스케이프 파이프 회귀 테스트가 자리표 로직을 통째로 걷어낸 옛 구현에서도 같은 판정을 내서 회귀를 못 잡았거든요. 탐지 결과가 아니라 나뉜 문자열을 직접 보는 단위 테스트로 바꿨어요.

### 남긴 것

- **"한 파일에 코멘트 하나"는 코드 계약이 아니라 절차예요.** 두 코멘트를 합쳐 한 번에 돌리면 인용 판정이 배치 전체로 서서 여전히 우회돼요. 그 사실을 문서와 테스트에 적었지만 코드로 막지는 못했어요. `--expect-count` 같은 걸 도구에 넣어 기계가 판정하게 하는 쪽이 나은지는 다음에 봅니다
- **코멘트당 프로세스가 하나씩 떠요.** 실측 1.9~2.4초라 10건이면 20초 남짓이 스캔 오버헤드로 붙어요. 같은 프로세스에서 파일을 순회하는 배치 모드가 대안인데 "한 호출 = 한 코멘트" 뜻을 지키면서 만들어야 해요
- **`스큐`처럼 `B-3`에 걸리는 음차는 게이트로 안 잡혀요.** 탐지기가 없어서요. 목록을 늘려 막는 방식은 `F-9` 주석이 경고한 함정이라 자가점검이 맡게 뒀어요
- **표 스캔 대상은 어휘 룰 넷이에요.** 같은 성질의 `F-10`, `I-5`, `I-6`, `D-1`은 표 셀에서 어떻게 걸리는지 코퍼스로 확인한 적이 없어 미뤘어요. 넣을 때는 코퍼스 케이스를 함께 넣습니다

### Changed

- **`F-9`가 원인 관계를 비유로 뭉갠 자리도 봐요.** 리뷰 답글에 "남은 r: 2건은 뿌리가 하나예요"라고 쓴 게 시작이었어요. 원인이 같다는 말을 뿌리에 얹으니 무엇이 같은지가 안 읽혀요.
  - 처음엔 `F-11`을 따로 세웠어요. 그 룰은 영어 관용 비유를 직역으로 옮긴 자리를 잡으려던 거였는데 두 라운드 리뷰를 거쳐 접었어요. 룰의 기준이 어원이면 판정이 어원 판정이 되는데, "뿌리"의 근본 뜻은 표준국어대사전에 비유 뜻풀이로 실려 있어서 root cause를 옮긴 말인지 한국어 자체의 말인지를 쓰는 사람이 그 자리에서 확인할 수 없어요
  - 예외 조항을 좁히면 레포 산문이 위반이 되고 넓히면 계기 문장이 예외로 빠져요. 두 라운드 동안 조항을 옮길 때마다 자리만 바뀌고 같은 모순이 다시 났어요
  - **어색한 이유가 직역이 아니었어요.** 그 자리에서 안 쓰는 비유로 원인을 뭉갠 거예요. `F-9`가 이미 선 자리고요. 지어낸 별칭이든 이미 있는 비유든 가르는 건 하나예요 — 그 자리에서 무엇을 가리키는지가 말에 남아 있느냐
  - **자료구조나 명세가 그 이름으로 부르는 자리는 대상이 아니에요.** 이 레포는 트리와 스레드의 root를 "뿌리"라 부르고 그런 자리가 17곳 있어요(src 8곳, tests 8곳, `plugin/skills/ship/SKILL.md` 1곳). 구조를 부르는 이름이라 가리킬 데가 있어요. `explainer/AGENT.md`와 `audience.md`의 "뿌리" 둘은 출처를 가리키는 자리라 대상 절 밖이고 이 셈에 안 넣었어요
  - **탐지기는 안 붙였어요.** "뿌리가 하나다"가 원인을 뭉갠 건지 트리의 root를 부른 건지는 형태로 안 갈려요. 좁히려고 같은 줄의 "원인"을 함께 보게 해봤는데 그러면 정작 계기 문장이 안 걸려요 — 거기엔 원인이라는 말이 없거든요. `F-9`가 원래 탐지기 없는 룰인 이유가 이거예요
  - `SPOTLIGHT`와 게이트에 새 ID를 안 넣었어요. `F-9`가 이미 양쪽에 있거든요. 대신 넓어진 정의를 따라 게이트 그룹 이름을 "결함 별칭"에서 "결함·원인 비유"로 바꿨어요. 금지 목록과 자가점검 문구는 룰북에서 다시 읽어오니까 `F-9` 줄도 함께 바뀌어요
- **`B-3`이 직역형도 대상으로 봐요.** "로우 행잉 프룻"은 "낮은 가지 열매"가 아니라 "금방 되는 일"이에요. "실버 불릿"도 같은 자리에서 "만능 해법"을 가리켜요. 음차만 고치라고 적어두면 직역으로 도망갈 자리가 남아서 패턴 칸에 직역형을 함께 올렸어요. 화이트리스트는 등재된 형태 그대로만 통과해요. "사이드 이펙트"와 "널 포인터"는 구째로 올라 있어 구째로 빠지고, 낱말로 오른 "불릿"과 달리 "실버 불릿"은 이 룰이 봐요.
- **`build-output-style.ts`의 `GATE` 주석에 편입 판단 기준을 적었어요.** 이 목록은 항상 켜진 프롬프트라 룰을 더할 때 자동으로 따라오면 안 돼요. 룰북에만 두는 것도 정상이라고 함께 적었어요.

## [0.74.0] - 2026-09-09

### Added

- **리뷰 인라인 코멘트를 주니어 눈높이로 쓸 수 있어요.** `/review --junior`(또는 `--audience junior`)로 줍니다. 안 주면 `peer`라 지금까지 나오던 코멘트가 그대로 나와요.
  - 전문용어는 리뷰 전체에서 첫 등장 한 번만 한 줄로 정의하고 그다음부터 그냥 씁니다. 코멘트마다 같은 말을 다시 풀면 읽는 사람이 무시하기 시작하거든요
  - 왜 이 방법을 골랐는지와 안 고른 대안을 한 줄 더 적어요. 주니어에게는 고칠 자리보다 고르는 법이 남습니다
  - `a:` 한 줄짜리에도 코드 스니펫을 붙입니다. 비유는 리뷰 전체에 하나까지만 써요
  - 플래그가 없어도 "주니어한테 설명하듯" 같은 말로 밝히면 잡아요. 읽는 사람을 가리키는 말만 신호로 봅니다 — "쉽게 써줘"처럼 대상이 안 드러난 말은 리포트를 짧게 해달라는 뜻일 수도 있어서요

**접두어와 severity 판정은 안 건드렸어요.** 눈높이는 문장의 일이고 강제성은 코드가 정합니다. 개행 규칙과 어투도 그대로예요. `explainer` 대상표의 `junior`가 이미 해요체 제안형이라 쓰던 voice와 같거든요.

`explainer`의 나머지 대상(`nontech`, `manager`, `exec`, `outsider`)은 안 받아요. 용어를 전면 금지하는 대상은 `path`와 `line`에 붙어 수정 스니펫을 주는 인라인 코멘트와 안 맞습니다. 그 값이 오면 `peer`로 진행하면서 리포트를 `/explain`에 넘기시라고 한 줄 알려요.

### Changed

- **`code-review-writer`의 junior 기준이 자기 완결이에요.** 처음에는 `explainer` 대상표를 상대경로로 읽게 했는데, 서브에이전트의 작업 디렉토리가 리뷰 대상 레포라 리뷰받는 쪽이 같은 이름의 파일을 심으면 그게 코멘트 기준으로 읽힐 수 있었어요. 기준을 AGENT.md 안으로 옮기고 4.7단계 프롬프트에도 작업 디렉토리에서 그 파일을 찾지 말라고 적었습니다.
- **레포 문서가 '대상 눈높이' 절을 못 뒤집어요.** 그 파일들은 리뷰받는 쪽이 쓴 것이라 코멘트를 누구 눈높이로 쓸지를 거기서 정하게 두지 않았어요. 접두어를 어떻게 표기할지는 그대로 레포 규칙이 이깁니다.
- **`audience` 확정을 0.5단계로 뗐어요.** 0단계 안에 두니 "그냥 리뷰"로 전체를 건너뛸 때 확인 절차까지 함께 사라졌습니다.
- **로컬 PR 확인은 1.05단계예요.** `review_publish`가 `code-review-writer`를 안 거쳐서 `--local` 게시에는 `junior`가 안 걸려요. 조용히 `peer`로 내리면 옵션이 안 먹은 걸 결과만 보고 알아채기 어려우니 `prTarget`이 정해지는 자리에서 알리고 확인받습니다. 아니라고 하면 게시를 건너뛰고 리포트만 보여줘요.

### 검증 범위

로컬 PR로 4라운드를 돌렸고 이슈가 16건에서 0건으로 줄었어요. 라운드별로 16 → 10 → 3 → 3 → 0입니다.

라운드 1에서 정합 심급이 escalate를 냈어요. 근거는 ship 루프가 항상 `--local`이라 주 경로에서 옵션이 한 번도 안 걸린다는 것이었는데, 로컬 PR을 범위에서 뺀 건 알고 내린 결정이라 그 맥락을 넘겨 라운드 3에서 닫았습니다.

제일 컸던 건 위에 적은 상대경로 자리예요. 보안 리뷰와 하네스 리뷰가 같은 자리를 짚었습니다. 테스트도 라운드 2에서 다시 썼어요. 원문 정규식으로 걸었더니 `audience`가 `inputs` 아래가 아니어도 통과해서 `parseSkillMd` 기반으로 바꿨습니다. 절 단위 단언에 쓰는 slicer가 들여쓴 펜스와 백틱 넷 블록을 못 다뤄서 펜스 안의 주석 줄을 헤딩으로 셀 수 있던 것도 그때 잡혔어요.

`pnpm gate` 통과했고 테스트가 1852건에서 1873건으로 늘었습니다.

### 남긴 것

- **로컬 PR 게시에는 `junior`가 안 걸려요.** 여기까지 먹이려면 `review_publish`에 코멘트 본문 오버라이드 입력을 더해야 하는데 이번 범위가 아니었습니다.
- **프롬프트 문서 변경이라 코멘트 품질 자체는 자동 검증이 안 돼요.** 테스트가 잡는 건 규칙이 문서에 적혀 있는지까지입니다.
- **Copilot 리뷰는 못 받았어요.** 요청이 접수가 안 됐습니다. `gh pr edit`도 REST POST도 성공 응답을 주는데 `requested_reviewers`가 계속 비어 있었어요.

## [0.73.0] - 2026-09-09

### Added

- **게슈탈트 스킬을 쓴 세션에서 플러그인이 뒤처졌으면 알려줘요.** `ges_*` 도구를 처음 부를 때 응답에 알림 한 줄이 따라붙어요. 게슈탈트를 안 건드리는 세션에는 서버가 떠 있어도 안 뜹니다.
  - **재는 기준을 npm 패키지 버전에서 플러그인 버전으로 옮겼어요.** `CLAUDE_PLUGIN_ROOT`가 MCP 서버 프로세스까지 상속되므로 서버가 그 아래 `.claude-plugin/plugin.json`을 직접 읽어요. 그 값이 없으면(CLI로 부른 경우) 서버 자기 버전으로 떨어집니다
  - 안내 명령이 거기서 갈려요. 플러그인이 뒤처졌으면 `/plugin install gestalt@gestalt`이고 CLI면 `gestalt update`예요
  - `ges_status`의 `versionInfo`에 `source`와 `server`를 더했어요. 두 축이 어긋났는지가 그 자리에서 보입니다
  - 서버 기동 stderr 로그도 같은 문구를 쓰게 맞췄어요

**두 축이 어긋날 수 있다는 게 이 작업의 출발점이었어요.** 이 레포를 여는 세션이 캐시에 0.72.9를 받아두고도 0.72.5 스킬을 로드하고 있었어요. `mcp-serve.sh`가 전역 `gestalt`를 핀보다 먼저 쓰기 때문에 서버만 최신이고 스킬은 옛 버전인 상태도 생겨요. 그때 알려야 하는 쪽은 플러그인이에요. 사용자가 읽는 지시문이 거기서 오거든요. npm 명령을 안내하면 서버만 올라가고 다음 세션에 같은 알림이 또 뜹니다.

`checkForUpdates` 자체는 원래 있었어요. 결과가 닿는 곳이 서버 기동 stderr와 `ges_status` 응답 둘뿐이라, 앞은 로그를 일부러 열어야 보이고 뒤는 그 도구를 부를 때만 나왔어요.

알림은 `result` 문자열에 안 붙이고 별도 content 블록으로 실어요. 스킬들이 `content[0]`을 파싱하거든요. 세션당 한 번만 나옵니다. 리뷰처럼 도구를 수십 번 부르는 스킬에서 매번 붙으면 같은 줄이 그만큼 쌓여요. 네트워크는 기동 때 한 번만 타고 도구 응답은 그 결과만 읽으므로 조회를 기다리지 않아요. `GESTALT_NO_UPDATE_CHECK=1`이면 조회도 알림도 없습니다.

### 검증 범위

`pnpm gate` 통과했고 테스트가 1835건에서 1852건으로 늘었어요.

뮤테이션 6종으로 테스트가 실제로 잡는지 확인했어요. 플러그인 우선을 뒤집기, 1회 플래그 제거, `source` 분기 제거, 매니페스트 타입 검사 제거, 배너 미부착, 배너를 첫 블록에 이어 붙이기까지 전부 실패로 걸렸습니다. 마지막 하나는 두 건이 함께 걸렸어요. 블록 개수와 JSON 파싱을 따로 보고 있어서요.

빌드한 서버를 실제로 띄워 0.72.5 플러그인이 로드된 세션을 흉내내 봤어요. npm에서 0.72.9를 받아와 배너를 냈고 두 번째 호출에는 안 붙었습니다.

### 남긴 것

**CLI(`gestalt pr` 등)에는 안 붙였어요.** 그 경로는 `CLAUDE_PLUGIN_ROOT`를 못 봐서 플러그인 버전을 알 방법이 없어요. `--json` 출력에 산문이 섞이면 스킬도 깨집니다. 스킬 20개 중 `local-pr` 하나만 MCP를 안 거치니 그 스킬만 알림 자리가 없어요.

Codex와 Grok도 같은 MCP 서버를 쓰므로 알림은 그대로 받아요. 다만 그쪽은 `CLAUDE_PLUGIN_ROOT`가 없어 서버 버전을 기준으로 잽니다.

## [0.72.9] - 2026-09-06

### Fixed

- **`explain-check`의 비유 검사가 비유 필수 대상에서 실제로 비유가 든 문장을 채택 금지로 걸던 걸 고쳤어요.** "여러 사람이 같은 공책에 동시에 적는다고 생각해보세요"가 `outsider`에서 abort를 받은 게 계기예요. 원인은 채점 로직이 아니라 `ANALOGY_MARKERS` 목록이었어요. 대입 갈래에 `라고 생각하면` 하나만 있고 같은 갈래의 다른 활용형이 빠져 있었어요.
  - 대입 갈래에 인용형까지 적은 `다고 생각해보`, `라고 생각해보`와 띄어쓴 짝을 넣었어요. `그려보기` 갈래를 새로 두고 보조용언을 요구하는 `떠올려 보`, `상상해 보`와 붙여쓴 짝을 담았고요
  - `checkAnalogy`의 판정 분기는 안 건드렸어요. `required`면 abort, `recommended`면 warn 그대로예요. 표지 목록만 넓혔습니다
  - 띄어쓰기는 두 꼴을 다 적어요. 한글 맞춤법이 보조용언 띄어쓰기를 양쪽 다 허용하거든요
  - `plugin/role-agents/explainer/references/audience.md`의 비유 표지 표를 코드 목록과 글자 단위로 맞췄어요. 이 표와 `ANALOGY_MARKERS`는 사본 관계라 한쪽만 고치면 문서와 검사가 갈라져요

**표지를 얼마나 좁힐지가 이번 작업의 대부분이었어요.** 처음에는 `생각해보`, `떠올려`, `상상해`처럼 어간까지만 적었어요. 셋 다 비유 갈래에 묶인 말이 아니라 한국어 산문에 흔한 동사 어간이라 "곰곰이 생각해보니" 같은 문장이 전부 통과했어요. `outsider`와 `nontech`에게 analogy는 유일한 필수 관문이라(coverage는 off, grounding은 warn까지) 그 바닥이 0으로 내려간 상태였고요. `고 생각해보`로 좁혀도 모자랐어요. 어떤 연결어미 뒤에도 붙어서 "밥을 먹고 생각해보니"가 그대로 통과했거든요. 무엇에 빗댔는지를 말하는 인용형이 앞에 붙어야 대입이라, 거기까지 적어 갈랐습니다.

방향으로도 이 레포가 grounding 축에서 낸 결론과 맞췄어요. 거기서는 "목록을 늘려 막을 문제가 아니라서 판정을 경고로 낮추는 쪽을 골랐다"고 적었어요. analogy는 abort를 유지하기로 했으니 대신 표지를 갈래에 묶이는 꼴로 좁혀 바닥을 올린 셈이에요.

### 검증 범위

로컬 PR로 3라운드를 돌렸고 이슈가 6건에서 3건, 0건으로 줄었어요.

- 라운드 1 — 어간까지만 잘라 적어서 비유 없는 문장이 전부 통과하던 걸 품질과 QA, 정합 심급이 함께 잡았어요. 정합 심급은 grounding 선례와 반대 방향이라는 점도 짚었고요
- 라운드 2 — `고 생각해보`가 임의의 연결어미 뒤에도 걸리던 걸 잡았어요. 주석은 연결어미를 요구한다고 적어뒀는데 코드가 그렇게 동작하지 않던 자리예요
- 라운드 3 — 룰북에 검사기 내부 근거가 중복으로 들어간 걸 라이팅 리뷰가 짚었어요

테스트는 `it.each`로 표지 8개를 1:1 케이스로 뒀어요. 비유가 없으면 여전히 abort가 나오는 반대 방향 6건을 함께 고정했어요. 뮤테이션으로 삭제 8건과 축소 7건을 돌려 전부 테스트가 잡는 걸 확인했습니다.

### 남긴 것

- **`~라고 생각해 봅시다`와 `~라고 생각해 봐요`는 안 걸려요.** `보` 음절이 아니라서요. 표지를 `생각해`까지 줄이면 잡히지만 "그게 맞다고 생각해서 했어요" 같은 문장이 다시 들어와요. 같은 축에 `마치`와 `처럼`, `비슷`이 있어 실제 비유 문장이 축을 통째로 못 넘길 일은 드물다고 보고 뒀어요
- **Copilot 리뷰는 못 받았어요.** PR #15에 요청을 두 번 넣었는데 `requested_reviewers`가 계속 비었어요. REST로 직접 POST해도 200이 오지만 목록에는 안 붙었고요. draft 상태가 원인인지 다른 이유인지는 확인 못 한 채 머지했습니다

## [0.72.8] - 2026-09-05

### Fixed

- **Orca 앱 채팅의 스킬 피커에 gestalt 스킬이 하나도 안 뜨던 걸 고쳤어요.** Orca는 `plugin.json`을 안 읽어요. `installed_plugins.json`에서 받은 설치 경로 뒤에 `skills`를 하드코딩해 붙인 뒤 그 아래만 훑어요. 실물이 `plugin/skills/`에만 있어서 결과가 0건이었고요.
  - 루트에 상대 경로 심링크(`skills → plugin/skills`)를 걸어 그 경로를 열었어요. Orca 스캔이 `find -L`이고 앞단 존재 확인도 `[ ! -d ]`라 둘 다 심링크를 따라가요. 디렉토리를 새로 만들 필요 없이 링크 하나면 돼요
  - 심링크만 추가하면 Claude Code 쪽에서 같은 스킬이 두 벌 올라와요. `plugin.json`의 `skills` 필드와 루트 `skills/`를 둘 다 훑거든요. 19개가 38개가 되고 상시 토큰이 ~3,071에서 ~6,137로 늘어요. 그래서 필드를 빼고 심링크 한 곳만 진입점으로 남겼어요
  - 실물 파일은 하나도 안 옮겼어요. Codex와 Grok은 마켓플레이스 매니페스트가 `./plugin`을 가리켜 그 디렉토리만 복사해요. 실물을 루트로 빼면 두 클라이언트가 스킬 19개를 통째로 잃고요. 살리려면 path를 `./`로 되돌려야 하는데 그러면 `.git`과 `node_modules`까지 딸려가 1.6GB가 돼요
  - `src/core/constants.ts`의 `SKILLS_DIR`, `src/core/config.ts`의 `skillsDir` 기본값, `plugin/.codex-plugin/plugin.json`의 `"skills": "./skills/"`는 전부 그대로 뒀어요. 심링크가 `plugin/` 밖이라 Codex와 Grok의 복사 범위 밖이거든요

### Changed

- **`CLAUDE.md`와 `AGENTS.md`의 배포 구조 절을 지금 구조에 맞췄어요.** 매니페스트 표가 `plugin.json`의 `skills` 필드를 그대로 적고 있어 어긋나 있었어요.
  - 필드 줄을 심링크 줄로 바꾸고 대상 클라이언트를 "세 클라이언트"에서 "네 클라이언트"로 고쳐 Orca를 넣었어요
  - 새로 적은 사실 셋이에요 — Orca가 `plugin.json`을 안 읽는다는 것, Claude가 양쪽을 다 훑어 중복 로드된다는 것, 심링크가 Codex나 Grok과는 무관하다는 것이에요

### 검증 범위

- `pnpm gate` exit 0 — 파일 124개, 테스트 1709개 통과
- Orca가 실제로 돌리는 `find -L` 스캔을 캐시 경로에 그대로 재현해 SKILL.md 19개를 확인했어요
- `claude plugin details gestalt`로 Skills 19개, Always-on ~3,071 토큰을 봤어요. 심링크만 있고 필드가 남아 있던 중간 상태에서는 38개, ~6,137 토큰이었고요
- Orca 앱 스킬 피커에 실제로 뜨는 것까지 확인했어요

### 남긴 것

- 중복 로드는 `claude -p "스킬 목록 나열"`로 물으면 안 보여요. 중복이 있어도 19개로 답해서 정상처럼 읽혀요. 인벤토리는 `claude plugin details`로 뽑아야 38개가 드러나요. 이걸 자동으로 거는 자리는 안 만들었으니 다음에 스킬 경로를 건드리면 손으로 확인해야 해요

## [0.72.7] - 2026-09-05

### Added

- **PR 제목과 커밋 제목을 개조식으로 쓰는 규칙을 넣었어요.** 제목은 목록에서 한 줄씩 훑는 자리라 명사로 끝내요. 본문은 왜 바꿨는지를 읽는 자리라 서술체를 그대로 쓰고요.
  - PR 제목은 티켓이 있으면 `[티켓ID] 명사구`, 없으면 `type(scope): 명사구`예요. 커밋 제목은 언제나 `type(scope): 명사구`고요
  - `issueRef`가 `PROJ-123`이든 `#42`든 URL이든 식별자만 뽑아 대괄호로 감싸요. 미니 인터뷰를 건너뛰어 비어 있으면 브랜치 이름에서 티켓 꼴을 찾아보고 그것도 없으면 `type(scope):` 쪽으로 가요
  - 명사로 끝낸다고 조사까지 걷지는 않아요. "대화 목록 세션 스토리지 이전"처럼 되면 무엇을 무엇으로 바꿨는지가 안 읽혀서 `F-6`을 함께 걸어뒀어요

### Changed

- **`E-8`(명사구 종결) 예외에 PR 제목과 커밋 제목을 넣었어요.** `E-8`이 대화와 리뷰에서 `S1`이라 PR 스킬 4.5단계 윤문이 개조식 제목을 서술형으로 되돌리고 있었어요. 룰만 적어두고 이 자리를 안 열면 규칙이 파이프라인 안에서 무효가 돼요.
  - 예외를 함께 옮겨야 하는 자리가 넷이에요 — 룰북(`ai-tell-quick-rules.md`), 공유 voice 문서(`author-voice.md`), `E-8` 사본을 갖고 있는 `code-review-writer`, 그리고 윤문 프롬프트의 "지킬 것"이에요
  - 윤문 프롬프트에는 룰 예외와 별개로 한 번 더 적었어요. `[등급]` 제거를 명시적으로 막는 것과 같은 방식이에요
- **`author-voice.md`에 "제목은 개조식, 본문은 서술체" 절을 새로 뒀어요.** 자리마다 어떤 꼴을 쓰는지 표로 적었어요. `E-8` 문단과 적용 규칙 요약이 이 절을 가리켜요.
- **`CLAUDE.md`에 커밋 메시지와 PR 제목 절을 만들었어요.** PR 스킬 0단계가 레포 규칙을 여기서 찾으므로, 다른 레포에 설치된 세션도 같은 자리를 봐요.

### 검증 범위

`pnpm gate` 통과예요 — 파일 124개, 테스트 1709개예요.

- `verify:rules`가 처음에 3건 걸렸어요. 전부 `C-11`(연결어미 뒤 쉼표)이고 이번에 새로 쓴 문장이 원인이라 baseline이 아니라 문장을 고쳤어요

### 남긴 것

- 기존 커밋과 PR 제목은 소급해 안 고쳤어요. 제목만 바꾸면 git 이력과 어긋나서 오히려 헷갈려요. 그 사실을 `CLAUDE.md`에 적어뒀어요
- 생성되는 output style에는 제목 예외가 안 실려요. 그쪽은 대화 어투 기준이라 PR 제목을 쓸 일이 없어요. 금지 31개와 게이트 18개는 그대로예요

## [0.72.6] - 2026-09-04

### Added

- **관용구를 코드나 문서 대상에 씌우는 자리에 `F-10`을 세웠어요.** 리뷰 코멘트에 "스펙을 못박아주다"라고 쓴 자리가 어색하게 읽힌 게 시작이었어요. 관용구는 원래 사람 사이 합의에 걸리는 말이라 목적어가 타입이나 값이 되면 누구에게 못을 박는다는 건지 가리킬 데가 없어져요.
  - 기존 룰로는 안 잡혀요. `F-7`은 겨냥하는 어휘가 이공계 비유로 한정되고 `F-8`은 목적어가 근거와 의견과 판단으로 좁혀져 있어요
  - **가르는 것은 누가 정하는 자리냐예요.** 문서나 코드가 스스로 정하면 대상이고 사람들이 협의해 정하면 예외예요. 처음엔 주어를 1차 축으로 뒀는데 리뷰에서 그 축이 자기 예시에서 안 선다는 걸 잡았어요 — 대상 예시로 든 "이 지시는 1번으로 못박는다"의 "이 지시"는 주어가 아니라 화제화된 목적어예요. 주어를 생략하는 게 기본인 한국어에서는 판정 대부분이 축 밖에 남아요. 주어가 드러나면 그걸 보고 없으면 목적어로 보는 쪽으로 바꿨어요
  - **탐지기를 붙였어요.** 예외로 둔 자리도 함께 잡는데 그 사실을 룰북 본문에 적었어요. `I-5`가 쓰는 방식이에요. 형태로 빠지는 건 앞에 "못"이 없는 하드코딩 갈래뿐이에요
- **`explicitly`를 직역한 잉여 부사에 `A-20`을 세웠어요.** "명시적으로 선언한다"에서 선언은 그 자체가 명시하는 행위라 부사에 남는 뜻이 없어요. 암묵 경로와 대비하는 자리는 예외로 뒀어요.
  - 탐지기는 안 붙였어요. 정당한 용법인 "추론에 맡기지 말고 명시적으로"와 글자열이 같아서 정규식으로는 못 갈라요
  - 대화와 리뷰에서도 `S2`예요. 기술 문서는 암묵 경로와 짝지어 쓰는 자리가 많아 `F-10`처럼 격상하면 정당한 쓰임까지 걸려요

### Changed

- **`F-7`에 잘못 놓여 있던 자물쇠 비유를 `F-10`으로 옮겼어요.** "테스트를 자물쇠에 빗댄 잠그다"는 일상 관용구를 코드 대상에 씌운 꼴이라 `F-7` 자기 정의와 방향이 반대였어요. 원래부터 어긋나 있었는데 `F-10`을 넣으니 실제 라우팅 충돌이 됐어요.
  - 룰을 옮기면 함께 움직여야 하는 자리가 셋이에요 — 탐지기(`src/humanize/detectors.ts`), 문서 레지스터 검사(`scripts/verify-rule-refs.ts`의 `COINED_TERMS`), output style 생성기(`scripts/build-output-style.ts`). 세 번째를 빠뜨려서 생성되는 금지 목록에서 자물쇠 안내가 통째로 사라져 있었어요. 리뷰 3라운드에서 잡았어요
  - 금지 목록이 30개에서 31개로, 게이트가 17개에서 18개로 늘었어요
- **`F` 절이 축 둘을 담고 있다는 사실을 절 머리에 적었어요.** `F-4`부터 `F-6`은 명사화이고 `F-7`부터 `F-10`은 비유 오용이에요. 다음 룰이 들어올 때 자리 고민을 줄이려는 표기예요.
- **꼬리말 버전 로그를 append-only 줄로 바꿨어요.** `v2.0` 목록에서 멈춰 있어서 그 뒤로 들어온 룰을 git 이력에서 재구성해야 했어요.

### Fixed

- **룰북이 코드에 없는 동작을 주장하던 자리가 둘 있었어요.** 둘 다 리뷰어가 정규식을 직접 돌려 잡았어요.
  - `F-10`에 "목적어가 근거나 판단이면 `F-8`도 함께 걸린다"고 적었는데 `F-8` 탐지기는 재다와 달다 꼴만 봐서 "판단을 못 박았다"를 0건으로 세요. 겹침 주장을 걷고 `F-10` 하나로 판정한다고 적었어요
  - "잠금 파일"이 통과하는 이유를 부정 선읽기라고 적었는데 실제로는 문자 클래스에 "금"이 없어서예요. 선읽기가 막는 건 "잠긴파일"처럼 붙여 쓴 꼴뿐이고 띄어 쓴 "잠긴 파일"은 그대로 걸려요. 주석과 테스트 제목과 코퍼스 라벨이 셋 다 틀린 근거를 통과 사유로 적고 있었어요
- **레포 자신이 새 룰을 어기던 자리를 함께 고쳤어요.** 플러그인 문서 다섯 곳과 `src/review/snippet-reader.ts` 주석과 `CHANGELOG` 세 자리예요. 목적어가 규칙이나 지시인 갈래를 대상으로 정하면서 드러났어요.
- **`A-20` 처방문이 `D-5` 의인화에 스스로 걸렸어요.** "부사가 놀고 있다"가 추상 주어에 사람 행위 동사를 붙인 꼴이었어요. 룰 문서가 자기 룰을 어기면 산출물로 새요.

### 검증 범위

로컬 PR 리뷰를 4라운드 돌렸어요. 이슈가 15건에서 13건, 4건, 3건으로 줄었어요. 반영 12건이고 유예 3건이에요.

- 1라운드에서 정합 심급이 escalate를 냈어요. `F-7`과 `F-10` 배치를 함께 정해야 하는 자리라 표 한 줄로 될 일이 아니었어요
- 라운드마다 `pnpm gate`를 돌렸어요. 마지막이 파일 124개에 테스트 1709개예요
- GitHub PR #12로 냈고 CI 4개가 통과했어요. Copilot 리뷰는 요청이 접수되지 않아 못 받았어요

### 남긴 것

- **`A-20`을 `D` 카테고리로 안 옮겼어요.** 처방이 `D-3`과 거의 같아서 배치 지적을 받았는데 `F` 절 축 표기로 갈음했어요. 카테고리 배정 축을 유래로 볼지 결함으로 볼지는 룰북이 아직 안 정했어요.
- **`A-20` 행 길이를 안 줄였어요.** `A` 절 다른 행보다 긴 건 맞지만 줄이면 예외 판정에 필요한 조건이 빠져요. 탐지기가 없는 룰이라 사람이 룰 텍스트만 보고 판정해야 해요.
- **`detectors.ts`와 `COINED_TERMS`가 같은 정규식을 두 곳에 가져요.** `detect()`로 위임하면 사본이 사라지지만 검사 범위와 인용 처리가 달라 따로 봐야 해요.
- **자물쇠 갈래는 목적어를 안 가려요.** "문을 잠갔다"나 "물에 잠긴 마을"도 걸려요. 좁히려면 목적어 목록이 필요한데 그만큼 미탐이 늘어서 룰북 예외에 적어두고 사람이 보게 뒀어요.

## [0.72.5] - 2026-08-31

### Added

- **결함을 은유로 부르는 자리에 `F-9`를 세웠어요.** 리뷰에 "맨몸 `setBoundVariableForPaint`"라고 쓴 별칭을 PR 작성자가 답글에서 그대로 받아썼어요. 코멘트 한 줄 고치는 것보다 되돌리기 어려운 자리예요.
  - `F-7`로는 안 잡혀요. `F-7`은 기술 비유를 일상 말로 되돌리는 쪽이고 `F-9`는 일상 비유를 기술 대상에 씌운 쪽이라 방향이 반대예요
  - **예외는 남이 정의해 둔 이름을 그 뜻 그대로 쓸 때뿐이에요.** "널 포인터"나 "데드락"처럼 명세와 교과서에 뜻이 박혀 가리킬 데가 있는 말이에요. 다른 결함에 비유로 얹으면 예외가 아니고 팀에서 몇 번 쓰였다는 것도 아니에요 — 그렇게 열면 답글에 한 번 재생산된 별칭이 곧바로 빠져나가는데 그게 이 룰이 막으려는 자리예요
  - 탐지기는 안 붙였어요. `C-14`가 그렇듯 경계가 뜻이라 정규식으로는 못 갈라요. 표 안에 그 사실을 적어뒀어요
  - `SPOTLIGHT`와 `GATE` 양쪽에 넣었어요. 자체검증 5번에만 있으면 항상 켜진 output style의 자가점검에는 안 걸려요
  - `code-review-writer`의 자가점검에도 9번으로 세웠어요. 룰북과 output style에만 넣었더니 정작 별칭이 태어나는 자리에서 안 걸렸어요. `review` 스킬이 이 에이전트는 humanize 패스를 건너뛴다고 정해뒀어요. 자가점검도 ID를 하나씩 적는 닫힌 목록이라 `F-6`과 `F-7`만 있는 8번이 `F-9`를 안 덮어요

### Fixed

- **`F-9`가 `F-6`을 한 처방 안에서 반대 뜻으로 두 번 부르고 있었어요.** 사촌 표기를 한 문장으로 압축하면서 "함께 본다"가 "따로 본다"로 바뀌었어요. `D-5`와 `F-6`은 함께 걸리는 쪽으로 되돌리고 `B-3`는 화이트리스트로 옮겼어요.
- **널 포인터와 데드락이 두 룰 사이에 끼어 있었어요.** 굳어진 음차 목록에 없으면 `B-3`가 한글 의역을 요구하는데 `F-9`는 그대로 두라고 해서, 같은 말 위에 다른 잣대가 겹쳐 있었어요. 목록에 넣어 풀었어요.
  - 룰북 목록에만 넣었더니 `humanize-monolith` 사본과 갈라졌어요. 그 에이전트는 자기 Do-NOT 목록도 함께 읽어서 거기서는 널 포인터가 여전히 `B-3` 교정 후보였어요. 정합 검사는 사본이 없는 말을 우기는 방향만 봐서 이 갈라짐을 못 잡아요
- **`B-4`와 `F-9`를 가르는 근거가 틀려 있었어요.** "팀이 쓰는 일반 어휘"라고 적었는데 측정 근거가 든 "소비처"는 영어 개념을 옮긴 조어예요. 일반 어휘라서 지킨 게 아니에요. 진짜 차이는 무엇을 막느냐예요. `B-4`가 막는 건 어색함이라 팀이 받아쓰면 풀려요. `F-9`가 막는 건 굳는 것 자체라 팀이 받아쓰면 그게 피해예요.

## [0.72.4] - 2026-08-31

### Fixed

- **`.claude/skills`의 파일명이 소문자 `skill.md`였어요.** macOS 파일시스템이 대소문자를 안 가려서 로컬에서는 안 드러났는데, 대소문자를 구분하는 환경에서는 스킬을 아예 못 찾아요. `plugin/skills`의 19개와 로더(`src/skills/registry.ts`의 `filename: 'SKILL.md'`)가 전부 대문자 기준이라 둘만 어긋나 있었어요.
  - Grok과 Codex 스킬이 이 경로를 읽으라고 가리키고 있어서 참조 10곳도 함께 고쳤어요. 파일명만 바꾸면 그쪽이 대신 깨져요
  - `git mv`가 rename으로 잡아줘서 이력은 이어져요

### Changed

- **릴리즈 스킬에 CHANGELOG 단계를 넣었어요.** 체크리스트에 없어서 0.72.2와 0.72.3이 연속으로 누락됐어요. 사람 기억에만 맡기는 구조라 다음에도 빠질 자리였어요.
  - 버전 범프 **앞**에 2.5단계로 뒀어요. `npm version`이 찍는 태그가 CHANGELOG를 포함해야 GitHub Release 본문과 태그 내용이 안 어긋나요
  - 커밋은 5단계에서 매니페스트와 함께 해요. `npm version`이 만드는 커밋에 얹으면 태그가 이미 지나간 뒤라 안 실려요
  - 이전 태그부터의 커밋 **본문**을 훑으라고 적었어요. 제목만 옮기면 측정값과 판단 근거가 빠지는데 그게 CHANGELOG가 실어야 할 것이에요
  - `verify:rules`가 CHANGELOG로 걸리면 baseline을 낮추지 말고 문장을 고치라고 정했어요. 매번 `C-11`이 걸리고 원인은 늘 새로 쓴 문장이에요
  - 처음엔 CHANGELOG를 스테이징만 해두라고 적었는데 `npm version`이 clean tree를 요구해서 막혀요. 0.72.4를 내면서 그 자리에서 걸렸고 바로 커밋하는 쪽으로 고쳤어요
- **0.72.2와 0.72.3 항목을 뒤늦게 채웠어요.** 두 버전 다 릴리즈가 나간 뒤에도 CHANGELOG에 안 올라와 있었어요.

### 남긴 것

- 이번 버전에 런타임 동작 변경은 없어요. 문서와 스킬 정비예요

## [0.72.3] - 2026-08-31

### Added

- **명사구로 끊는 자리에 룰 셋을 세웠어요.** "두 가지 짚을 것" 한 문장에 서로 다른 세 가지가 겹쳐 있었어요. 하나로 뭉치면 예시 하나만 잡고 나머지 자리는 못 잡아요.
  - `C-14` 수량 예고 — 개수를 앞세워 문단을 여는 꼴이에요. 개수가 대상의 고정 속성이면 그냥 사실이라 대상이 아니에요("다섯 가지 게슈탈트 원리")
  - `E-8` 명사구 종결 — 서술어 없이 관형형과 의존명사로 끊는 꼴이에요. 헤딩과 표 셀, 체크리스트, 규범 문서의 볼드 도입구는 예외예요
  - `G-4` 화자 소거 — 의견인데 화자가 없어 사실 선언으로 읽히는 자리예요. `G-2`와 방향이 반대라 경계를 적어뒀어요
- **셋 다 탐지기를 안 붙였어요.** 뜻을 봐야 갈려서예요. `C-14` 후보 정규식으로 레포를 훑어보니 22개 중 절반 넘게 개수가 대상의 고정 속성인 사실 서술이었어요. `detectors.ts`는 재현율을 올리는 도구가 아니라 잘못 걸리는 게 없는 회귀 게이트예요.

### Changed

- **`I-5`의 "건"과 "개" 경계를 다시 그었어요.** 세 번 고쳐 자리를 잡았어요.
  - 1차 "안건을 넣어 말이 되는가" — 관형절을 어떻게 붙이느냐에 좌우돼 같은 문서 안에서 다른 답이 나왔어요
  - 2차 "세는 사물이 명사로 드러났는가" — 지시 대상이 아니라 표현에 걸려 고쳐쓰기로 우회됐어요
  - 3차 판정 범위를 좁혔어요. 사물이 바로 앞에 적힌 자리("버그 8건")만 봐요. 무엇을 세는지 문장에 없으면("확인이 필요한 게 2건 있습니다") 판정하지 않아요. 우회할 기준 자체가 없어져요
  - 집계 표기는 형태가 아니라 **적용 범위**로 뺐어요. `I-7`이 이미 갖고 있는 "산출물 문장에만 적용된다"와 같은 꼴이에요
- **`B-5`를 다의어 동사까지 넓혔어요.** 원래 명사만 겨냥하던 룰이에요. `close`는 자리마다 갈리는데(코멘트는 끝내다, 이슈는 종료하다, 연결은 끊다) "닫다" 하나로 몰려 있었어요. `leak`도 누출, 미탐, 빈발 세 뜻에 몰려 있어 누출일 때만 남겼어요.
  - 작업 도중 "닫다"를 "맺다"로 일괄 치환했다가 그것도 만능 동사를 새로 만드는 거라 룰 본문에 그 사실을 적어뒀어요
  - 스윕은 마크다운에서 시작해 CLI 도움말, MCP 도구 설명, 실행 출력까지 갔어요. 상태를 가리키는 "닫힌 PR"은 `CLOSED` 상태값을 옮긴 말이라 대상에서 뺐어요
- **`output-style`이 금지 29개, 게이트 16개로 늘었어요.** 새 룰 셋이 `GATE`와 `SPOTLIGHT`에 들어갔어요.
- **측정 근거 절의 출처 링크를 걷었어요.** 대조 코퍼스 수치와 조정 근거는 그대로 있어요.

### Fixed

- **`I-5`가 탐지기 동작을 틀리게 서술하고 있었어요.** "탐지기는 수량 자리를 안 본다"고 적었는데 실측하면 한글 한 글자에 조사가 붙은 꼴("여섯 건은", "두 건이")이 걸려요. 룰 문서가 탐지기를 틀리게 적으면 모델이 탐지기 결과를 잘못 감지로 무시해요.
- **주석 두 자리가 코드와 어긋났어요.** `review-passthrough.ts`가 스레드 `resolve`를 "종료"라고 적어 PR 종료로 읽혔어요. `detectors.ts`는 잘못 감지를 적는 자리에 미탐을 적었고요.
- **룰북과 `author-voice`가 서로를 되돌리던 자리를 막았어요.** `E-8`이 내놓는 교정 결과를 `G-4`가 위반 예시로 들었어요. 볼드 도입구 셋은 자기가 세운 `E-8`을 어기고 있었고요.

### 검증 범위

로컬 리뷰를 5라운드 돌렸어요. 이슈가 20건에서 1건으로 줄었고 critical은 라운드 1에서만 나왔어요. 남은 하나는 내부 주석의 close 잔여라 사용자에게 안 보여요. `pnpm verify:rules`가 세 번 걸렸는데 세 번 다 새로 쓴 설명 문장이 `C-11`을 어긴 자리였어요 — 룰북이 자기 규칙으로 자기를 검사하는 구조가 잡아준 거예요.

### 남긴 것

- `SPOTLIGHT` 역방향 검사 — 대화 S1인데 목록에 없는 룰을 아무도 안 잡아요
- `policy.ts`와 `repository.ts` 내부 주석의 close 잔여
- `references/scholarship.md` 부재 — 룰북이 참조하는데 파일이 없어요. 이번 변경 이전부터 있던 문제예요

## [0.72.2] - 2026-08-30

### Fixed

- **npx 기동 실패로 끊기던 MCP 연결을 런처로 잡았어요.** npx는 버전을 정확히 박아도 기동할 때마다 레지스트리를 조회해요. 캐시가 warm이면 1.9초지만 비면 20초, 레지스트리에 못 닿으면 70초를 매달린 뒤 실패해요. Claude Code가 stdio 서버에 주는 기동 제한은 30초라 콜드 상태와 오프라인 상태가 둘 다 `Connection closed`로 나타났어요.
  - GUI로 띄운 세션은 더 빨리 죽었어요. 데스크톱 앱이 물려주는 PATH에는 버전 매니저가 없어서 npx를 아예 못 찾고 0초에 끝났어요
  - `scripts/mcp-serve.sh`가 셋을 처리해요. nvm, fnm, Volta, Homebrew에서 Node >= 20을 찾아요. 전역 gestalt가 있으면 그걸 쓰고 없으면 `npx --offline`으로 캐시에서 해석해요
  - npx로 서버를 띄우지 않고 bin 경로만 받아와 직접 exec해요. npx가 cwd의 로컬 패키지를 먼저 보기 때문에 `node_modules` 없는 gestalt 체크아웃 안에서는 command not found로 죽어서예요. 그래서 해석은 `cd /`에서 해요
  - 측정값(initialize 응답까지) — 터미널 warm 1.9초 → 1.5초, GUI 최소 PATH 즉시 실패 → 1.5초, gestalt 레포 안 즉시 실패 → 2.1초
- **Codex와 Grok 매니페스트의 npx 스펙을 버전으로 핀했어요.** 버전 없는 스펙은 npx가 매번 npm의 latest를 끌어와요. 그래서 플러그인 캐시는 0.72.0인데 서버만 0.72.1로 도는 조합이 실제로 만들어져 있었어요. 번들된 스킬과 서버가 어긋나요. `sync-version.ts`가 릴리즈마다 이 핀을 갱신해요.

## [0.72.1] - 2026-08-29

### Changed

- **"정본"과 "표면"을 걷었어요.** 둘 다 단어 하나로 여러 뜻을 뭉개고 있었어요. 그 자리마다 무엇을 가리키는지는 이미 정해져 있었는데도요. `style-guide.md`가 "첫 번째 선택지는 단어를 안 붙이는 것"이라고 적어두고도 정작 그 표 안에 뭉개는 단어가 있었고요.
  - `정본` — 여섯 자리 중 넷은 사본 대비 원본이 아니라 그냥 "이게 기준이다"였어요. "본문이 정본입니다"는 한 번 더 옮겨야 읽히는데 "어긋나면 본문을 따릅니다"는 그대로 행동이에요
  - `표면` — 한 단어에 세 뜻이 얹혀 있었어요. 인터페이스(CLI와 MCP와 웹), 사용자 노출, 탐지 범위예요. 자리마다 대상 이름을 부르거나 "호출하는 쪽"으로 풀었어요
- **`surface`와 `deep`을 음차표에 올렸어요.** `gate`와 `layer`가 이미 정리돼 있던 그 표예요. 이번에 자리에 따라 아홉 갈래로 옮긴 판단을 그대로 적었어요. 다음에 같은 말을 쓸 때 처음부터 다시 판단하지 않아도 돼요.
- **음차표의 적용 범위를 정했어요.** 세 가지는 대상이 아니에요.
  - 코드 식별자 (`sanitizeSurfaceContext`, `DEEP_PROMPT_KEYS`)
  - 그 도메인의 정착 용어 — 디자인 시스템의 `surface`와 `onSurface`(Material Design 색 토큰), CI의 gate, API gateway가 그래요. **이 파일은 플러그인으로 배포돼 다른 레포에서도 읽히므로** 프론트엔드 레포에서 색 토큰을 "표면"으로 옮기라는 말이 되면 안 돼요
  - 이미 나간 CHANGELOG와 릴리즈 노트
- **"대비쌍은 짝을 함께 옮긴다"를 적었어요.** "표면"만 걷었다가 짝인 "심층"이 여섯 곳에 남아 무엇의 반대인지 가리킬 데를 잃은 게 이번 사례예요. `사용자 노출 ↔ 게슈탈트 내부`로 함께 세웠어요.

### Fixed

- **`local-pr-web/engine.ts`의 주석이 틀린 걸 가리키고 있었어요.** "CLI와 웹이 서버를 공유"라고 적혔는데 그 파일이 웹 엔진 자체라 웹이 자기 자신과 공유한다는 말이었어요. 실제 시나리오는 CLI와 MCP예요.
- **`docs/local-pr.md`가 "코멘트 작성과 판정은 CLI 몫"이라고 적었어요.** `ges_pr`에도 `comment`와 `resolve`와 `review`가 있어요. 대비 대상은 원래 읽기 전용인 웹 UI였고요.

### 검증 범위

로컬 리뷰를 6라운드 돌렸어요. 이슈가 6건에서 0건으로 줄었고 blocking은 라운드 2부터 0이었어요. 라운드 1에서 정합 심급이 escalate를 냈고 두 갈래였는데 위의 대비쌍과 음차표가 그 대응이에요.

리뷰가 잡아낸 것 중 셋은 이번 작업이 새로 만든 오류였어요 — `engine.ts`가 원문보다 나빠진 자리, `pr.ts`가 한정을 잃어 CLI가 유일한 진입점처럼 읽히던 자리, `README.ko.md`에서 서술어만 바꾸고 주어를 안 세운 자리예요. 마지막 건 여섯 번째 라운드에서야 잡혔어요.

## [0.72.0] - 2026-08-29

### Added

- **`ship` 스킬** — 브랜치 하나를 리뷰가 더 나올 게 없는 상태까지 밀어 GitHub PR로 내보내요. 로컬 PR을 만들어 리뷰받고 고치고 다시 리뷰받는 걸 통과할 때까지 반복해요. 그다음 draft PR로 올려 Copilot 리뷰를 받아 또 고쳐요. 그동안 손으로 돌리던 절차예요 — 순서와 종료 조건이 사람 머릿속에만 있어서 매번 어디까지 왔는지 세어야 했어요.

```
/ship                     # 현재 브랜치 → 레포 기본 브랜치
/ship --max-local 3       # 로컬 라운드 상한
/ship --max-copilot 8     # Copilot 라운드 상한
```

이 스킬이 직접 지는 건 **루프 제어와 Copilot 왕복** 둘뿐이에요. 로컬 PR은 `local-pr`, 리뷰는 `review`, 코멘트 대응은 `review-reply`, PR description은 `pr`의 0~4.5단계가 맡아요.

- **멈추는 자리를 전부 적었어요.** 이 스킬은 무인으로 안 돌아요. 스스로 두는 자리가 넷이에요 — ⓥ 검증 명령 확인, ⓐ GitHub 게시, ⓑ Copilot 반영 계획, ⓒ ready 전환. 그 밖에 부르는 스킬이 자기 계약으로 요구하는 승인이 라운드마다 붙어요. `review-reply` 5단계처럼 그쪽이 "어떤 경우에도 건너뛰지 않는다"고 적은 자리는 부르는 쪽에서 억제할 수 없어요. 줄이려면 하위 스킬에 대화 없이 부를 입력을 새로 만들어야 하고 그건 별건으로 뒀어요.
- **미니 인터뷰에는 미리 답을 실어 넘겨요.** `review` 0단계와 `pr` 1단계, 그리고 `pr`의 "안 끝난 로컬 PR" 사전 점검이에요. "스킵" 같은 말을 붙이면 두 스킬이 그걸 전체 건너뛰기 신호로 읽고 방금 준 값을 통째로 비우거든요.
- **라운드 상태는 git 디렉토리 아래에 둬요.** 이 스킬은 플러그인으로 배포돼 다른 레포에서도 도는데 거기엔 `.gestalt/`가 무시 목록에 없어요. 워킹트리 안에 쓰면 검증 로그가 PR에 실려 나가거나 `review` 4.7단계의 신선도 가드가 매 라운드 stale로 판정해요.
- **검증 명령을 지어내지 않아요.** 레포 문서와 `package.json` scripts와 CI 설정을 순서대로 봐요. 못 찾으면 사용자에게 물어요. 찾은 명령은 한 번 보여 승인받은 뒤, 그 정의가 실린 파일의 해시를 라운드마다 대조해요 — 승인받은 건 이름이지 그 이름이 실행할 내용이 아니니까요.

### Changed

- **`proactive-routing.md`에 `ship` 행이 생겼어요.** "리뷰 통과할 때까지", "코파일럿 리뷰까지 받아줘" 같은 요청이 이제 여기로 와요.
- **`review`, `review-reply`, `pr`, `local-pr`에 상위 경로를 한 줄씩 적었어요.** 각 스킬의 범위가 어디까지고 반복이 필요하면 `ship`이라는 걸 그 자리에서 알려줘요.
- **`agent-delegation.md`의 위임 적용 목록에 `ship`이 들어갔어요.** 라운드가 여러 번 도는 스킬이라 한 번 메인 대화에 실린 systemPrompt가 남은 라운드마다 다시 실려 가요. 위임 여부가 다른 스킬보다 크게 벌어지는 자리예요.

### 검증 범위

이 스킬을 만든 뒤 **자기 자신에게 돌려 로컬 리뷰 10라운드**를 거쳤어요. 이슈가 20건에서 시작해 라운드 10에서 blocking 0으로 통과했어요. 아홉 개의 `fix` 커밋이 각 라운드의 대응이에요.

세 라운드 연속 걸린 자리가 둘 있었어요. 둘 다 원인이 같아요 — 부르는 스킬의 실제 계약을 안 읽고 이쪽 이상형만 적었어요.

- **수렴 조건**: `unresolvedCount === 0` → 스레드 유형 → 답글 유무. `review-reply`의 `resolveThreads` 기본값이 `false`이고 `defer`와 `clarify`는 닫지 않으며 그 유형이 로컬 PR에 저장되지 않는다는 걸 차례로 놓쳤어요.
- **승인 횟수 산술**: 열 번 → 스물다섯 번 → 스물여덟 번으로 매번 다른 답이 나왔고 리뷰어들도 24와 27로 갈렸어요. 숫자를 빼는 게 답이었어요.

문서에 적은 셸 스니펫을 실제로 돌려 셋을 잡았어요 — `git rev-parse --git-common-dir`이 상대 경로를 준다는 것, `--path-format=absolute`가 git 2.23에 없다는 것, `gh api --slurp`가 페이지의 배열을 준다는 것이에요.

**Phase 4(Copilot 루프)는 4.1까지만 실제로 돌려봤어요.** 그 자리에서 하나를 잡았어요 — `gh pr edit --add-reviewer "@copilot"`이 요청이 반영 안 돼도 exit 0에 PR URL을 찍어요. REST로 직접 POST해도 200이 와요. 그래서 종료 코드가 아니라 `requested_reviewers`를 직접 확인하도록 했어요. 4.2부터 4.6(완료 대기, 증분 조회, 조기 종료, ⓑ 승인)은 Copilot code review를 쓸 수 있는 환경에서 아직 안 돌려봤어요.

## [0.71.0] - 2026-08-29

### Added

- **AI-tell 룰 네 개를 새로 매겼어요.** 넷 다 `author-voice.md`에 산문으로만 적혀 있어서 룰 ID가 없었어요. 그래서 `humanize-scan`도 output style도 못 보던 자리예요. 읽은 에이전트만 지키는 규칙이었어요.
  - `I-7` 리뷰 코멘트를 "지적"이라 부르기 → 내가 남긴 건 "남겼던 의견", 상대가 남긴 건 "짚어주신 부분"
  - `I-8` 형식명사 "수준"으로 정도 뭉개기 → "정도"를 쓰거나 동사로 풀기
  - `D-9` 추상명사에 이동 동사 → "방향도 맞게 갔습니다"처럼 방향이 스스로 움직이는 자리
  - `F-8` 추상명사에 물리 측량 동사 → "근거를 재봤는데"처럼 저울에 안 올린 걸 재는 자리
- **`humanize-scan`이 맞춤법을 따로 세어 줘요.** 커밋 해시 뒤 조사와 외래어에 붙는 "하다"의 띄어쓰기를 봐요. 어투가 아니라 맞춤법이라 S1 총계와 윤문 등급에는 안 섞고 별도 절로 내놔요. 어투는 깨끗한데 맞춤법만 걸린 원고는 종료 코드 11로 답해요 — 10(깨끗함)으로 닫으면 "윤문하지 않는다"로 읽혀서 그대로 나가거든요.
- **`humanize-scan`에 입력 상한이 생겼어요.** 2MB를 넘거나 파일이 아니면 읽기 전에 돌려보내요.
- **절 참조 표기가 규칙이 되고 검사에 걸려요.** 마크다운끼리는 앵커 링크(`[측정 근거](ai-tell-quick-rules.md#측정-근거)`), 소스 주석은 `파일.md §「제목 전문」`으로 씁니다. `pnpm verify:rules` 8번이 앵커와 제목이 실제로 있는지 봐요. 그동안 `§`는 아무도 검사하지 않아서 제목을 고쳐도 참조만 낡았어요 — 기존 참조 열 곳 중 일곱 곳이 이미 어긋나 있었어요. README의 죽은 앵커도 이 검사가 처음 잡았고요. 규칙은 `style-guide.md`의 "다른 문서의 절을 가리킬 때"에 적어뒀어요.

### Changed

- **`I-6`, `I-7`, `F-8`이 놓치던 형태를 잡아요.** 피동 `산출된다`, 존댓말 `산출합니다`와 `산출됩니다`, 조사가 붙은 `산출도`, 주어를 안 보고 잡는 `지적했던 부분`, 진행형 `재보고 있다`, 관형형 `재본 결과`예요. 셋 다 룰이 말하는 자리인데 첫 판 정규식이 못 보던 곳이에요.
- **레포 안에서 룰이 막는 말을 걷었어요.** 테스트 제목과 픽스처의 `지적`을 `의견`으로, 주석의 `오탐`을 `잘못 감지`로 바꿨습니다. 검사가 강제한 건 아니고 룰을 레포에 되먹인 자리예요.
- **`I-6` 측량투 명사에 탐지기가 붙었어요.** 대화와 리뷰에서 S1인데 그동안 코드가 못 보던 룰이에요. "산출물"처럼 명사로 굳은 자리는 빼고 봐요.
- **MCP 스키마 설명과 타입 주석에서 "지적"을 걷었어요.** 도구 설명은 모델 컨텍스트에 그대로 실려서, 룰북이 막는 말을 도구 정의가 먹여주고 있었어요.
- **output style이 새 룰 넷을 같이 실어요.** `pnpm build:output-style`로 다시 뽑으면 금지 26개에 자가점검 13개예요.

## [0.70.0] - 2026-08-27

### Added

- **`gestalt humanize-scan`** — 원문을 훑어 그 말투에서 실제로 걸린 S1 룰만 처방과 함께 추려요. 룰북 전체를 매번 펼치는 대신 이번에 볼 목록만 좁혀줘요. 종료 코드로도 답해요 (0 걸림 / 10 없음 / 3 파일 없음).

```bash
gestalt humanize-scan --file draft.md --register chat
```

### Changed

- **`gestalt humanize-check`의 채택 금지가 양방향이 됐어요.** 전에는 과윤문(변경률 50%, 보호 토큰 유실)만 막아서 원문을 그대로 돌려준 윤문본이 경고 하나로 통과했어요. 이제 탐지 가능한 S1을 한 건도 못 줄이고 변경도 문턱 아래면 채택 금지예요. 그 말투의 S1을 새로 심은 경우도 막아요.
- 리포트 마지막 줄에 `[다음]`으로 할 일을 찍어요 — `accept` / `accept-with-warning` / `retry` / `fallback`. `--attempt`로 몇 번째 시도인지 알려주면 재시도를 소진했을 때 원문으로 돌아가라고 알려줘요.

## [0.69.0] - 2026-08-26

에이전트끼리 레포 안에서 PR을 만들고 리뷰하고 머지하는 자리가 생겼어요. 원격에 안 나가요.

### Added

- **로컬 PR** — 원격 GitHub PR은 사람에게 넘기는 용도예요. 에이전트끼리 주고받는 데는 `gh`도 인증도 원격 왕복도 다 군더더기라 레포 안에서 끝내요.

  `gestalt pr` 17개 명령과 `ges_pr` 13개 액션이 생겼어요. 이벤트 소싱이라 상태를 따로 저장하지 않아요. 저장소는 `--git-common-dir` 기준으로 잡아서 워크트리 여럿이 `.gestalt/reviews.db` 하나를 공유해요. PR의 커밋은 `refs/gestalt/pr/<id>/head`가 붙잡아요 — 워커가 브랜치를 지워도 diff가 살아요.

  리젝이 새 PR을 만들지 않고 같은 PR에 라운드를 늘려요. 3차에서 다시 열린 코멘트가 어느 라운드에서 났고 어디서 닫혔는지가 한 자리에 남아요. 승인 게이트는 없어요 — 대신 머지 시점의 미해결 수가 이벤트에 남아서 나중에 그 판단을 되짚을 수 있어요.

- **`gestalt pr checkout`** — `pr diff`는 텍스트만 줘요. 그런데 테스트가 뭔가를 실제로 잡는지 보려면 코드를 일부러 깨고 돌려봐야 하거든요. 리뷰어들이 매번 손으로 임시 워크트리를 뜨고 있길래 명령으로 만들었어요.

  떼어낸 자리에 커밋 안 된 변경이나 거기서 쌓은 커밋이 있으면 안 지워요. 리뷰어가 검증 중이면 그건 일부러 깨놓은 코드예요. `--force`로 지울 때도 어느 ref도 안 품은 커밋은 `refs/gestalt/pr-checkout/<id>/<sha 8자>`가 붙잡아요.

- **`gestalt pr prune`** — `refs/gestalt/` 아래는 놓지 않으면 늘기만 해요. 기준은 하나예요. 놓아도 커밋이 안 사라지는가.

  머지된 PR의 base와 head를 놓는데, 놓기 전에 head가 정말 base 이력에 있는지 확인해요. 머지 뒤 base가 되돌아갔으면 근거가 깨지니까 안 놓고 이유를 돌려줘요. 닫힌 PR은 아무것도 안 놓아요. 체크아웃 자국은 어느 이력에도 없는 커밋이라 `--checkouts`로 뜻을 밝혀야 놓아요.

  CLI에만 뒀어요. 되돌릴 수 없게 놓는 자리라 도구 표면에 안 올렸어요.

- **`gestalt pr edit`** — PR 본문에 틀린 문장이 있어도 고칠 길이 없었어요. 리뷰 라운드를 돌다 워커 셋이 같은 벽에 부딪혀서 코멘트로 정정하고 스레드를 열어둬야 했어요.

  `pr update`에 `--body`를 그냥 더하면 안 됐어요. `PrEvent.UPDATED`는 `foldStatus`에서 `changes_requested`를 `open`으로 되돌리는 이벤트라, 그대로 쓰면 **본문 오타 수정이 리뷰 판정을 리셋해요.** 그래서 `pr.edited`를 새로 냈어요 — `fold`만 읽고 `foldStatus`는 안 읽어요. 라운드도 안 늘어요.

- **`gestalt pr repos`와 `gestalt pr unregister`** — 웹 UI가 보여주는 레포 목록을 확인하고 되돌리는 자리예요. 목록에 한 번 들어가면 뺄 방법이 없었어요.

- **로컬 PR 웹 UI** (`gestalt pr serve`) — 127.0.0.1에만 붙는 읽기 전용 뷰예요. 서버 하나가 등록된 레포를 전부 보여줘요. URL에는 경로가 아니라 레포 키가 실려요 — 요청이 레포 경로를 지정할 수 있으면 인증 없는 이 서버가 이 머신의 아무 git 레포나 읽어주는 도구가 되거든요.

- **리뷰 파이프라인 ↔ 로컬 PR** — `review_start`가 `prId`를 받고 `review_publish`가 합의 결과를 인라인 코멘트와 판정으로 되돌려 써요. 코멘트 작성자가 그 코멘트를 낸 에이전트로 남아요(`agent:security-reviewer` 꼴).

  두 번 불러도 코멘트가 안 늘어요. 코멘트에 합의 지문을 남겨서 프로세스가 죽은 뒤 다시 불러도 쓴 것을 다시 안 써요. PR은 이벤트 소싱이라 한 번 붙은 코멘트를 지울 수 없거든요.

- **`pnpm gate`와 pre-commit 훅** — 커밋 전 검사를 한 줄로 묶었어요.

  게이트를 만들어 놓고도 출력을 `grep`에 물리면 grep의 종료 코드가 남아서 검사가 실패해도 커밋이 나가요. 실제로 두 번 났어요. 규율에 맡길 자리가 아니라 커밋이 막혀야 하는 자리였어요. 훅에는 빠른 셋(11초)만 넣었어요 — 분 단위를 매 커밋에 물리면 `--no-verify`를 습관처럼 붙이게 되니까요.

### Fixed

- **스펙 프롬프트에 `[object Object]`가 실려 가던 자리** — 아키텍처 결정을 객체 그대로 문자열에 박고 있었어요. 바로 옆 `memory-context-injector`는 같은 타입을 제대로 펼치고 있어서 한쪽만 어긋난 상태였어요.

### 만든 방식

Phase 1을 만든 뒤 **나머지를 이 시스템 자신으로 만들었어요.** 워크트리 다섯 개를 나눠 각각 로컬 PR을 올리고 서로 다른 에이전트가 리뷰했어요. 그다음 브랜치 전체를 리뷰 파이프라인으로 한 바퀴 더 돌렸고요(서브에이전트 여덟, critical 2 / high 18 / warning 6).

리뷰가 잡은 것 중 통과 결과만 봐서는 안 보이는 것들이에요.

| 자리             | 내용                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------- |
| 깨진 게이트      | `verify:rules`가 깨진 채 올라온 PR — 부모 커밋에서 돌려 이 PR이 들여온 실패임을 보였어요 |
| 빈 테스트        | 인자 전달을 통째로 지워도 통과하던 테스트                                                |
| 옮겨간 구멍      | 1라운드에 고친 판별 로직이 2라운드에 새 구멍을 만든 것                                   |
| 서버 크래시      | `GET /%` 한 번에 프로세스가 죽던 것                                                      |
| 안 불리는 이음매 | `review_publish`를 만들어 놓고 유일한 소비자가 안 부르던 것                              |

## [0.68.0] - 2026-08-20

코드가 실제로 안 하는 걸 산문이 약속하던 자리를 룰로 막았어요. 사람이 읽을 문장을 보는 리뷰어도 생겼고요.

### Added

- **writing-reviewer** — 변경된 문서와 사용자에게 보이는 문자열, 코드 주석의 어투를 AI-tell 룰북 기준으로 판정해요. 그 자리에서 사람이 실제로 고를 단어를 썼는지, 읽는 사람이 뜻을 바로 잡을 수 있는지를 룰 ID 단위로 봐요.

- **CM-8** — 주석이 코드가 보장하지 않는 걸 단언하면 안 돼요. 단언한 보장에는 관련 테스트가 있어야 하고요. 리뷰를 다섯 바퀴 돌리는 동안 같은 유형이 네 번 나왔거든요. 룰만 더하지 않고 `verify:rules`의 검사 범위를 `docs/`, README, `src/`, `scripts/`, `tests/`와 테스트 제목까지 넓혔어요.

- **frugal tier 연결** — 이름만 있고 실제 호출 경로가 없던 걸 이었어요. 해상도 채점과 KB 요약이 이 티어를 타요. KB 요약은 opt-in이에요. 요약문은 KB에 넣기 전에 형태를 무해하게 만들고요.

### Fixed

- **passthrough 경로에 `tierModels`가 안 실리던 것** — `handleStatus`에만 넣었는데 claude-code는 `handleStatusPassthrough`를 타요. 살아 있는 경로에는 안 들어갔던 거예요.

## [0.67.0] - 2026-08-16

### Changed

- **남은 여섯 스킬을 서브에이전트 위임으로 옮겼어요** — 에이전트 본문과 룰북을 메인 대화에 실으면 그게 작업이 끝난 뒤에도 매 턴 다시 실려 가요. 위임 규칙에 파일을 쓰는 자리도 함께 적었어요.

## [0.66.0] - 2026-08-16

잘린 결과를 완전한 답처럼 돌려주던 자리들을 막았어요.

### Added

- **잘린 결과를 잡는 룰북** — 첫 페이지만 보고 대상을 확정하거나, 앞에서 잘라 이유를 버리는 패턴을 룰로 세웠어요.

### Fixed

- `status`가 잘린 개수를 전체 개수로 출력하던 것
- 실행 실패 출력을 앞에서 잘라 실패 이유를 버리던 것
- 코드 그래프에서 빠진 파일이 결과에 안 실리던 것
- slack-send와 jira-create가 첫 페이지만 보고 대상을 확정하던 것

## [0.65.1] - 2026-08-15

### Fixed

- 리뷰 스레드 수집이 조용히 잘리던 것 — 왕복이 상한을 넘은 스레드에서 중간 코멘트를 마지막으로 착각하면 판정이 양쪽으로 뒤집혀요.

## [0.65.0] - 2026-08-15

### Changed

- better-sqlite3를 13.x로 올리고 CI에 arm64를 넣었어요. Node 24는 24.18.0에 묶어 CI를 되살렸고요.

## [0.64.0] - 2026-08-15

### Added

- **B-5** — 영어 개념어를 그대로 옮긴 직역을 막아요.

## [0.63.1] - 2026-08-15

### Added

- Grok 로컬 MCP와 호스트 shim, 공유 AGENTS.md 항목.

## [0.63.0] - 2026-08-15

### Added

- **D-8** — 과잉 자책을 막아요. 보고여야 할 자리가 자기 반성문이 되면 읽는 쪽이 무슨 일이 났는지 알 수 없어요.

### Changed

- 리뷰 서브에이전트를 Explore 타입으로 띄워요.

## [0.62.0] - 2026-08-15

리뷰 스킬이 에이전트를 부르는 방식을 바꿨어요. 리뷰가 짚은 것들도 반영했고요.

### Changed

- **리뷰 스킬의 에이전트 호출을 서브에이전트로 위임** — systemPrompt와 룰북을 전부 메인 대화에 실으면 100KB가 넘어요. 그게 리뷰가 끝난 뒤에도 매 턴 다시 실려 가고요.

### Fixed

- 리뷰 코멘트에 출처 태그와 내부 에이전트 이름이 드러나던 것 — 리뷰는 계정 주인이 남기는 거예요.
- `untrusted-input` 가드가 원본 규칙의 절반만 담고 있던 것, 위장 지시 보고가 사용자에게 안 닿던 것.
- humanize 검사가 펜스와 인용줄 안 산문을 안 보던 것.

## [0.61.0] - 2026-08-15

### Added

- **Grok 호스트 지원** — 어댑터와 passthrough, 플러그인 매니페스트. `client` 설정과 스키마에 `grok`이 들어갔어요.

## [0.60.0] - 2026-08-12

### Changed

- **리뷰에서 코드 그래프 의존을 제거** — 리뷰는 git 저장소이기만 하면 돌아야 해요. 그래프를 빌드해야 리뷰가 되면 전제가 하나 더 붙는 셈이거든요.

### Fixed

- gestalt MCP 서버의 시작 타임아웃을 늘렸어요.

## [0.59.0] - 2026-08-12

### Added

- **comment-reviewer** — 코드를 그대로 옮긴 주석, 변경 이력 메모, 주석 처리된 죽은 코드, 코드와 어긋난 주석을 CM 룰 ID 단위로 잡아요. 주석 룰은 `comment-rules.md` 룰북으로 분리했어요.

### Fixed

- **리뷰 에이전트 본문이 프롬프트에 안 실리던 것** — `ges_agent get`을 건너뛰면 frontmatter 한 줄만 남아요. 그러면 룰북을 참조하는 에이전트가 룰을 못 본 채로 리뷰해요.

## [0.58.0] - 2026-08-12

### Added

- 추상명사에 붙는 물리 동사 오용 패턴 두 종을 author-voice에 추가했어요.

## [0.57.0] - 2026-08-11

### Added

- **report 레지스터** — 문서와 대화 말고 보고서 어투를 따로 뒀어요.

## [0.56.0] - 2026-08-10

### Added

- **C-13** — 수치 단위 혼용을 잡아요.

### Fixed

- Role Agent 자동 라우팅 표를 플러그인 공유 참조로 통합했어요. 다른 레포에 설치된 세션도 같은 표를 봐요.
- PR description에 humanize 최종 패스를 넣었어요.

## [0.55.0] - 2026-08-09

### Added

- **I-6** — 측량투와 사무투 명사 패턴을 룰로 승격했어요.
- **output style 빌드** — 룰북에서 `~/.claude/output-styles/`를 생성해요. 룰이 한 곳에만 있어야 문서와 스타일이 안 갈려요.

## [0.54.0] - 2026-08-07

검사 출력이 읽히게 바뀌었어요. 문서에 AI 티가 다시 쌓이지 않게 기준도 세웠고요.

### Added

- **검사 출력에 룰 이름** — `C-11: 11 → 5`만 찍히면 룰북을 열어봐야 무슨 룰인지 알아요. 이제 `C-11 연결어미 뒤 쉼표: 11 → 5`로 나와요.

  이름은 룰북 패턴 칸에서 뽑아 씁니다. 코드에 따로 적어두지 않아서 문서와 따로 놀 일이 없어요. 패턴 칸은 조건과 예시까지 담고 있어 이름만 남기고 걷어냅니다.

  | 걷어내는 것      | 전                                      | 후            |
  | ---------------- | --------------------------------------- | ------------- |
  | 대시 뒤 부연     | 복합명사 압축 — 명사구를 조사 없이…     | 복합명사 압축 |
  | 긴 괄호 예시     | hype 어휘(파격적, 압도적, 강력한) 3회+  | hype 어휘     |
  | 뒤따르는 긴 인용 | 문두 접속사 "또한, 따라서, 즉, 나아가…" | 문두 접속사   |

  짧은 괄호는 이름의 일부라 남겨요 (`가운뎃점(·) 나열 남발`). 10자 이하 인용도 그 자체가 이름이라 남기고요 (`이중 피동 "~되어진다"`).

- **S1 어투 베이스라인 게이트** — `pnpm verify:rules`가 에이전트 문서의 S1 건수를 파일별로 세고 기준보다 늘면 실패해요. 한 번 청소해도 게이트가 없으면 다시 쌓이거든요.

  0건을 강제하지는 않아요. 남은 건 탐지기가 못 가리는 오탐이에요. "보고"나 "경고"는 `-고`로 끝나지만 명사라 쉼표를 빼면 뜻이 깨져요. 0건을 걸면 오탐을 피하려고 문장을 비트는 일이 생깁니다.

  문서를 더 정리한 뒤 `pnpm humanize:baseline`으로 기준을 다시 낮춰요.

### Changed

- **에이전트 문서 어투 정리** — 룰을 가르치는 문서가 정작 그 룰을 제일 많이 어기고 있었어요. 에이전트가 읽는 문서라 그대로 산출물로 샙니다. S1 649건에서 11건까지 내렸어요.

  | 룰                    | 전    | 후  |
  | --------------------- | ----- | --- |
  | C-11 연결어미 뒤 쉼표 | 106줄 | 4   |
  | C-12 가운뎃점 나열    | 383개 | 3   |

  ```
  한 문장이 전경이고, 지표 표는  →  전경이고 지표 표는
  의도·동작 변화·정책 변화        →  의도, 동작 변화, 정책 변화
  신규·삭제된 단계               →  새로 생기거나 삭제된 단계
  ```

  룰 예외는 남겼어요. 굳어진 음차 화이트리스트와 룰 ID 나열은 용어 목록이지 산문이 아니에요. 표 안, 코드블록, 백틱과 따옴표, 괄호 안도 건드리지 않았고요.

  두 개짜리 묶음은 쉼표가 어색한 자리가 있어서 12곳을 손으로 고쳤어요. 둘이 한 덩어리로 읽히는 자리예요.

- **어투 레퍼런스에서 개인 정보를 걷어냈어요** — `plugin/`이 npm 배포에 포함돼서 어투 예시가 그대로 공개되고 있었어요. 예시에 인용된 사람 이름과 연락처, 조직 식별자를 일반 표현으로 바꿨습니다. 어투 예시는 이름 없이도 성립해요. 무엇을 어떻게 말하는지가 모델이지 누구에게 말했는지가 모델은 아니니까요.

## [0.53.0] - 2026-08-07

코드 리뷰가 불필요한 주석까지 잡아내요.

### Added

- **주석 위생 검사 (quality-reviewer)** — `/review`가 코드 품질을 볼 때 주석도 함께 검사해요. 코드를 읽거나 `git log`로 확인되는 내용은 주석으로 남길 이유가 없어요. 코드가 바뀔 때 같이 고쳐지지 않아서 결국 사실과 어긋나요.

  코멘트가 붙는 주석은 여섯 가지예요.

  | 유형                  | 예                                        | 심각도    |
  | --------------------- | ----------------------------------------- | --------- |
  | 코드를 그대로 옮긴 것 | `count += 1` 위의 `// 카운트를 1 증가`    | `warning` |
  | 변경 이력 메모        | `// 2026-03-12 수정`, `// 기존 로직 제거` | `warning` |
  | 섹션 배너             | `// ===== helpers =====`                  | `warning` |
  | 티켓 번호 없는 TODO   | `// TODO: 나중에 정리`                    | `warning` |
  | 코드와 어긋난 주석    | 설명하는 동작이 지금 코드에 없는 것       | `high`    |
  | 주석 처리된 죽은 코드 | `// const legacy = ...`                   | `high`    |

  앞의 넷은 읽는 시간만 써요. 뒤의 둘은 읽는 사람을 잘못된 방향으로 끌기 때문에 심각도를 높였어요.

  남기는 주석은 왜 그렇게 짰는지 하나뿐이에요. 외부 API 버그 우회, 성능 제약, 겉보기에 틀려 보이는 코드가 의도된 것이라는 근거, 그리고 공개 API와 공용 유틸의 JSDoc이에요.

  코멘트는 지우자는 말로 끝나지 않고 대체안까지 내요. 이름 풀어쓰기, 블록을 함수로 빼기, 매직 넘버를 이름 붙은 상수로 올리기, 배경이 길면 README나 ADR로 옮기고 링크만 남기기예요.

  PR에 인라인으로 게시할 때는 강제성 접두어가 붙어요. `high`는 `r:`(꼭 반영), `warning`은 `c:`(웬만하면 반영)이에요.

## [0.52.0] - 2026-08-06

윤문 결과를 모델 자평이 아니라 코드로 검증해요.

> 📝 **Note** — 이 릴리즈부터 어투 룰 용어가 자주 나와요. **S1**은 반드시 고쳐야 하는 룰, **S2**는 문맥을 보고 판단하는 룰이에요. **음차**는 영어를 소리대로 옮긴 말(에스케이프 해치 등), **윤문**은 뜻을 유지한 채 어투만 다듬는 작업이에요.

### Added

- **`gestalt humanize-check`** — 윤문 전후 두 파일을 넣으면 변경률, S1 잔존, 보호 토큰 생존, 구조 보존을 각각 재고 exit code로 답해요.

  ```bash
  gestalt humanize-check --before draft.md --after revised.md --register chat
  ```

  모델이 스스로 매긴 변경률과 등급은 참고값이라 과윤문을 실제로 막지 못했어요. 문자 기반 변경률 하나로는 구조 편집이 드러나지 않아요. 변경률 2.8%인데 문장 3할이 통째로 바뀐 경우가 있었어요.
  - 룰 목록은 `ai-tell-quick-rules.md`를 읽어서 만들어요. 코드에 룰을 복사하지 않아요
  - 정규식으로 오탐 없이 셀 수 있는 21개만 탐지해요. 뜻을 봐야 하는 룰은 뺐어요
  - `--register`가 `doc`이냐 `chat`이냐에 따라 S1 대상이 달라져요
  - 변경률은 어절 단위 LCS(Longest Common Subsequence)로 재요. 6천 어절이 넘으면 겹침 비율로 떨어져요
  - 보호 토큰(수치, 인용, 코드, URL)이 유실되면 경고가 아니라 채택 금지예요

- **`pnpm verify:rules`** — 룰북과 에이전트 문서 14곳의 룰 ID와 심각도가 어긋났는지 봐요. 기준 문서에서 ID를 지우거나 심각도를 바꿔도 손으로 옮겨 적은 사본은 그대로 남아요. 그래서 아무도 모르는 채 어긋나요. 처음 돌렸을 때 7개가 어긋나 있었어요.

  룰북에 없는 ID 인용, 자체검증 목록에서 빠진 S1, 표와 목록의 심각도 불일치, S1 자리에 섞인 S2, 룰 문서 본문의 금지 표현을 잡아요. `pnpm test`와 `pnpm build` 양쪽에 걸려 있어요.

### Changed

- **어투 룰 심각도 재조정** — AI 산문 60편과 2022년 이전 한국어 산문 60편을 대조한 결과를 반영했어요. 원어민이 오히려 더 쓰는 표현을 무조건 지우면 사람 글이 AI 글이 돼요.

  | 룰           | 전  | 후                        | 근거                                            |
  | ------------ | --- | ------------------------- | ----------------------------------------------- |
  | `~를 통해`   | S1  | S2                        | 비번역 84.4 vs 번역 42.1로 원어민이 2배 더 써요 |
  | `~한 것이다` | S1  | S2 (연속 3회 이상일 때만) | AI 20.4 vs 사람 43.0                            |
  | 부정 대구    | S2  | S1                        | 사람이 쓰는 빈도 대비 9.2배로 가장 센 신호      |

  앞의 두 룰은 대화와 리뷰 코멘트에서 S1로 남겼어요. 측정 대상이 문서 산문이라 말투에는 그대로 적용되지 않아요.

- **굳은 음차를 화이트리스트에 넣었어요** — 소스, 롤백, 파싱, 레지스트리, 불릿이에요. 업계에서 굳은 말인데 목록에 없어서 이론상 위반으로 잡혔어요. 즉석 조합인 "불릿 리스트"만 "불릿 목록"으로 바꿨어요. 화이트리스트나 체크리스트처럼 통째로 하나가 된 합성어는 그대로 뒀어요.

- **화이트리스트 밖 음차 정리** — 대표 예시가 "소스 오브 트루스"인데 정작 문서들이 약어로 우회하고 있었어요.

  | 전            | 후                              |
  | ------------- | ------------------------------- |
  | SSOT, SoT     | 기준, 기준 문서                 |
  | 승인 게이트   | 승인 단계                       |
  | 결정적 게이트 | 코드 검사                       |
  | 레이어        | 자리마다 계층, 묶음, 단계, 역할 |

  "레이어 → 계층"을 일괄 치환했더니 받침이 생기면서 조사가 두 군데 깨졌어요 (`계층라면`, `계층(…)는`). 찾아 바꾸기 한 번으로 끝낼 수 있는 작업이 아니에요.

- **지라 티켓 템플릿 헤딩** — `## 인수조건 (AC)`를 `## 완료 조건`으로 바꿨어요. WDS 전체에 "인수조건"이 5개뿐이었고 그중 넷이 한 묶음이라 팀이 쓰는 말이 아니었어요. 본문의 약칭 AC도 함께 걷어서 용어를 하나로 뒀어요.

## [0.51.0] - 2026-08-06

에이전트 tier가 라벨을 넘어 실제 모델 선택으로 이어져요.

### Changed

- **tier를 모델로 해석해요** — 에이전트 frontmatter의 `tier`가 그동안 라벨로만 남아 있었어요. tier를 모델로 바꾸는 라우터는 있었지만 인스턴스화하는 곳이 0곳이라, `frontier`로 선언한 architect, harness-architect, continuity-judge가 아무 효과가 없었어요.

  이제 `ges_agent get`이 tier와 함께 해석된 `model`을 돌려줘요. 스킬이 서브에이전트를 띄울 때 그 값을 Agent 도구 `model` 파라미터로 넘겨요. 세션에서 직접 수행하면 tier는 여전히 참고값이에요.

  ```jsonc
  // gestalt.json — 기본 표를 바꾸려면
  {
    "tierModels": { "frugal": "haiku", "standard": "sonnet", "frontier": "opus" },
  }
  ```

  `tierModels` 대신 환경변수 `GESTALT_TIER_MODEL_*`로도 덮어써요. 이 값은 API 모델 ID가 아니라 호스트 Agent 도구가 받는 별칭이라 `llm.model`과 층위가 달라요.

- **기본 모델이 `claude-sonnet-4-6`에서 `claude-sonnet-5`로 올라가요** — 문서에 남아 있던 deprecated 모델 ID 4곳도 함께 정리했어요.

  > ⚠️ **Warning** — 옛 모델을 그대로 쓰려면 `gestalt.json`의 `llm.model`에 명시하세요. 지정하지 않으면 새 기본값이 적용돼요.

### Removed

- **죽은 모델 라우팅 경로를 지웠어요** — `FiguralRouter`는 인스턴스화하는 곳이 0곳이었어요. `resolvePromptModel`은 결과를 읽어갈 훅이 레포에 없었고요. 둘 다 `index.ts`에서 내보내지 않아서 패키지 공개 API는 그대로예요.

## [0.50.0] - 2026-08-06

### Changed

- **공유 룰북을 옮겼어요** — author-voice, ai-tell-quick-rules, style-guide 세 문서를 `plugin/role-agents/_shared/references/`로 옮겼어요. 다섯 개가 넘는 에이전트가 함께 쓰는데 경로가 technical-writer 하위였어요. author-voice는 헤더에 "공유 레퍼런스"라고 적어두고도 경로가 그걸 반영하지 않았고요.

  `plugin/skills/_shared`와 같은 규칙이에요. `AGENT.md`가 없어서 레지스트리가 에이전트로 로드하지 않아요. 참조 26곳을 고치면서 원래 깨져 있던 링크 2개도 같이 고쳤어요.

## [0.49.1] - 2026-08-06

### Fixed

- **"수준"으로 정도를 뭉개지 않아요** — "매끄럽게 다듬는 수준이고"는 등급 어감이 실려서 채점처럼 읽혀요. 범위를 말할 때는 "정도"로 써요. 가능하면 형식명사를 빼고 동사로 풀고요.
- **세는 단위 룰(I-5)에 가드를 붙였어요** — "안 돌려본 건 PR에 적어두셔서"의 "건"은 "것은"의 준말이에요. 늘려 쓰면 오히려 딱딱해지는데 글자로 매칭하면 이걸 잘못 고쳤어요. 세는 단위일 때만 고치도록 두 층위를 표로 나란히 뒀어요.
- **가운뎃점을 금지하는 문서가 본문 산문에서 가운뎃점을 쓰고 있었어요** — 기존 문서의 용어 목록은 예외지만 산문 나열은 예외가 아니에요.

## [0.49.0] - 2026-08-06

리뷰 리포트에서 이슈 라인을 코드와 함께 읽어요.

### Added

- **이슈별 코드 스니펫** — 리뷰 리포트가 각 이슈 아래에 해당 라인 주변 코드를 붙여요. 지목한 라인에는 `>` 마커가 붙어요.

  고정 3줄은 코드마다 맞지 않았어요. 그래서 위아래 5줄에서 시작해 들여쓰기로 감싸는 블록을 추정해 창을 조정해요.
  - 위로는 감싸는 선언을 2단계까지 붙여요. 함수 안 for 문에서 걸린 이슈면 for와 함수 선언이 함께 보여요. 이슈가 어느 함수 안에 있는지가 가장 알고 싶은 정보인데 고정 창으로는 선언이 잘려 나갔어요
  - 아래로는 감싸는 블록이 끝나는 라인에서 멈춰요. 다음 함수를 넘보지 않아요
  - 창과 선언 사이가 잘리면 생략 표시(…)를 넣어요

### Fixed

- **리뷰 코멘트를 "지적"이라 부르지 않아요** — 상대를 잡아세우는 뉘앙스가 붙어서 제안형 어투와 어긋나요. 내가 남긴 것은 "남겼던 의견", 상대가 남긴 것은 "짚어주신 부분"으로 써요. 룰 문서가 스스로 쓰던 "지적"도 함께 걷어냈어요. 금지 어휘를 본문에서 쓰면 산출물로 새거든요.
- **식별자 뒤 조사를 붙여 써요** — 리뷰 코멘트는 커밋 해시나 브랜치명을 문장에 그대로 섞어서 조사 처리가 반복적으로 어긋났어요. `6564d04 에서`는 `6564d04에서`로, `c: 로`는 `c:로`로 고쳐요. 어투가 아니라 맞춤법이라 윤문 등급과 무관하게 고쳐요.
- **한자어 명사와 추상명사 이동 동사** — "강등 방향도 맞게 갔습니다"를 "심각도 내린 것도 맞습니다"로 고쳐요. 방향이나 결론 자체가 가는 게 아니라 무언가가 그 방향으로 가는 것이라, 사람이나 대상을 주어로 되돌려요.

### Documentation

- **릴리즈 절차에 태그 이동 단계(5.5)를 넣었어요** — `npm version`이 찍는 태그는 매니페스트 커밋보다 앞을 가리켜요. 그런데 Actions는 태그를 체크아웃해 빌드해요. 그대로 두면 배포 패키지에 한 버전 뒤처진 매니페스트가 실려요. v0.47.1 태그에 0.47.0 매니페스트가 실려 나간 적이 있어요. 푸시 전에만 안전하다는 조건도 함께 적었어요.

## [0.48.0] - 2026-08-06

윤문 말고 짚어만 달라는 요청을 받아요.

### Added

- **AI-tell 탐지 모드 (humanize-monolith)** — 원문을 한 글자도 바꾸지 않고 룰 ID와 원문 인용, 한 줄 처방만 돌려줘요. "이거 AI 같아?", "패턴만 짚어줘" 같은 요청이 이쪽으로 와요.

  탐지 모드에서 막아둔 것은 세 가지예요.
  - 교정문을 예시로도 붙이지 않아요. 붙이면 사용자가 그대로 복사해 쓰게 되어 사실상 윤문 모드가 돼요
  - AI가 썼는지 판정하지 않아요. 이름 붙은 패턴은 사용자가 확인할 수 있는 근거지만 저자 추측은 근거가 없어요
  - A~D 등급을 매기지 않아요. 등급은 윤문 결과 품질 지표라서 남의 원문에 붙이면 점수를 매기는 셈이 돼요. S1과 S2 개수만 세요

- **`pnpm verify:plugin`** — `dist/plugin`이 원본과 바이트 단위로 같은지 확인해요. npm 설치 환경의 런타임이 실제로 읽는 자산은 `plugin/`이 아니라 `dist/plugin/`이에요. 그런데 postbuild가 `cp -r`만 해서 삭제를 반영하지 못했어요. `plugin/`에서 지운 스킬이 dist에 남아 배포되면 유령 스킬이 로드돼요.

  postbuild 앞에 `rm -rf dist/plugin`을 넣어 원인을 막아요. 복사한 뒤에는 한 번 더 확인하고요. 복사 누락, dist에만 남은 파일, 내용 불일치를 각각 보고하고 하나라도 있으면 빌드를 끊어요.

### Changed

- **삭제 처방은 삭제예요** — 처방에 "삭제"가 적힌 항목에서 모델이 리듬을 살리려고 새 마무리 문장이나 새 부제를 지어 넣는 일이 잦았어요. 원문에 없던 수사를 더하는 것이라 자체검증에 걸리는데도, 룰 문구가 "삭제 또는 구체화"라 재작성 여지를 남겨뒀어요.
  - 콜론 부제는 콜론 뒤를 버리고 앞부분만 남겨요. 부제를 갈아끼우면 패턴이 그대로 남아요
  - hype 어휘는 원문에 수치가 없으면 만들지 말고 수식어만 지워요
  - `본질적으로` 같은 부사는 다른 부사로 갈아끼우지 말고 삭제해요

  자체검증 항목이 6개에서 7개로 늘어난 만큼 등급 기준도 맞췄어요. A는 7항, B는 6항 이상, C는 5항 이하예요.

## [0.47.1] - 2026-08-04

### Added

- **Codex 슬래시 커맨드 6개** — `skills`만 내보내면 Codex의 `/` 목록에 뜨지 않아요. 그래서 자연어나 `$gestalt:review` 멘션으로만 부를 수 있었어요. `commands/` 디렉토리를 두면 파일명이 그대로 슬래시 커맨드가 돼요. 매니페스트에 따로 선언할 필요는 없고요.

  이름에 `gestalt-` 접두어를 붙였어요. Codex에 내장 review 명령이 있어서 `/review`로 두면 충돌하거든요. 각 커맨드는 인자와 요약만 담고 절차는 해당 `SKILL.md`를 읽게 위임해요. 스킬을 고칠 때 커맨드까지 같이 고쳐야 하는 상황을 만들지 않으려고요.

## [0.47.0] - 2026-08-04

Codex에서도 스킬을 써요.

### Added

- **Codex 플러그인 매니페스트** — `codex plugin add`로 MCP 서버와 워크플로 스킬 18개를 한 번에 받아요. 그전까지 Codex 사용자는 MCP 도구만 쓸 수 있어서 review 같은 스킬을 쓰지 못했어요. 설치 크기는 680KB예요.
  - `.agents/plugins/marketplace.json` — Codex는 이 경로에서만 마켓플레이스를 찾아요. `.codex-plugin/marketplace.json`은 인식하지 않아요
  - `plugin/.codex-plugin/plugin.json` — `skills`와 `mcpServers` 키는 Claude Code 형식과 같고 `interface` 블록만 Codex 전용이에요
  - `plugin/mcp.json` — npx로 받아 실행하므로 설치 위치에 의존하지 않아요

### Changed

- **배포 자산을 `plugin/` 하나로 모았어요** — Codex는 마켓플레이스가 가리킨 디렉토리를 통째로 복사해요. 레포 루트를 가리키면 `.git`과 `node_modules`까지 딸려가서 1.6GB가 돼요. 심링크도 따라가지 않아서 자산을 링크로 공유할 수 없었고요.

  두 클라이언트가 같은 디렉토리를 각자 매니페스트로 가리키므로 복사본이 생기지 않아요. skills와 role-agents를 함께 옮겨서 review 스킬의 `../../role-agents/` 참조는 상대 깊이가 그대로예요. `src/core/config.ts`의 자산 디렉토리 기본값 다섯 개가 함께 바뀌었어요.

### Fixed

- **버전 동기화에서 Codex 매니페스트가 빠져 있었어요** — `npm version` 후 `plugin/.codex-plugin/plugin.json`만 옛 버전으로 남았어요. `codex plugin list`가 이 파일의 `version`을 보여줘서 설치된 플러그인 버전이 실제와 달라 보였어요.

## [0.46.1] - 2026-08-04

### Fixed

- **어투 문서가 자기가 금지한 말을 쓰고 있었어요** — 에이전트가 그걸 배워 산출물로 내보내는 경로예요. F-7이 "증류"를 금지하는데 문서 7곳이 그 단어를 쓰고 있던 게 대표적이에요.

  | 전                                     | 후                              |
  | -------------------------------------- | ------------------------------- |
  | 증류 (7곳)                             | 추려낸, 뽑아낸, 바꿔 넣는다     |
  | 코퍼스, authentic (9곳)                | 직접 쓴 리뷰 1,300건, 표본 범위 |
  | lexicon, metric, anchor                | 표현, 지표, 근거                |
  | 레지스터(음차 8개), register(영어 7개) | "말투"                          |

  금지어 예시로 인용하는 자리는 그대로 뒀어요.

- **"실측"을 걷어냈어요** — code-review-writer가 이 문서를 필수로 읽다 보니 실제 PR 리뷰에 "레포 실측으로 1444개 중"으로 두 번 새어나갔어요. 세어본 것을 그렇게 부르면 뜻은 맞고 단어만 어색해요. 하지만 대조한 것을 그렇게 부르면 뜻 자체가 어긋나요. 후자는 근거 과장이라 리뷰이가 검증 없이 받아들이는 쪽으로 가요.

## [0.46.0] - 2026-08-04

### Added

- **리뷰 코멘트 헤지 밀도 상한** — "~것 같아요"를 보존 대상으로만 규정해두니 모든 문장에 붙었어요. 문장 하나하나는 자연스러운데 리뷰 전체가 기계로 읽혔고요. 코멘트당 1회, 리뷰 전체의 절반 이하로 상한을 뒀어요. 분포는 문장 단위로 잡히지 않아서 자가점검 8개 항목을 따로 뒀어요.
- **원문 음차 처리 규칙** — 굳지 않은 음차(에스케이프 해치, 스파이크)가 리뷰 대상 원문에 있다는 이유로 화이트리스트를 통과하고 있었어요. 이제 막아요. 코드블록과 인용은 그대로 둬요. 리뷰어 자기 문장은 첫 등장에 풀어쓰고요.

## [0.45.0] - 2026-07-31

실행 태스크를 외부 런타임 터미널로 뿌려요.

### Added

- **`dispatch` 스킬** — execute의 실행 단계를 외부 에이전트 런타임 터미널로 돌리는 opt-in 백엔드예요. 계획 수립과 평가, 개선은 그대로 execute가 담당해요.

  병렬 자체가 목적은 아니에요. execute가 이미 Agent 도구로 병렬을 돌리거든요. 이 스킬로 얻는 건 워커별로 다른 에이전트 CLI, 사람이 들여다볼 수 있는 터미널, `worker_done` 생애주기 셋이에요. 필요 없으면 기본 경로가 더 가벼워요.
  - 런타임 감지에 실패하면 흉내내지 않고 기본 경로를 권하며 멈춰요
  - 리눅스에서 `orca`는 GNOME 스크린리더 이름이라 존재 확인이 아니라 status 응답으로 판단해요
  - 워커는 캐시된 세션 상태를 믿지 않고 `worker_done`마다 다시 읽어요. 서버 프로세스마다 인메모리 세션을 따로 들고 있거든요

### Fixed

- **SQLite 연결에 `busy_timeout`을 설정했어요** — `journal_mode`와 `foreign_keys`만 걸고 `busy_timeout`을 걸지 않았어요. 그래서 프로세스가 둘 이상 같은 DB에 쓰면 잠금이 풀리기를 기다리지 않고 SQLITE_BUSY로 즉시 실패했어요. pragma는 연결마다 설정해야 적용돼요.

  이벤트 DB는 홈 글로벌 경로(`~/.gestalt/events.db`)이고 MCP 서버는 클라이언트 세션마다 프로세스가 따로 떠요. 같은 레포에서 창을 두 개만 열어도 이미 겹쳐요. 코드 그래프 DB도 같이 걸었어요. post-commit 훅이 증분 빌드를 도는 동안 다른 창에서 blast radius를 돌리는 상황이 실제로 생기거든요.

  WAL(Write-Ahead Logging) 설정 직후에 넣었어요. 앞에 두면 `journal_mode` 전환 자체가 경합에 걸려요.

## [0.44.0] - 2026-07-31

받은 리뷰에 답글까지 달아요.

### Added

- **`review-reply` 스킬** — PR에 달린 리뷰 코멘트를 수집해 유형별로 처리하고 답글을 인라인으로 게시해요. review 스킬은 diff를 읽어 리뷰를 만드는 방향이라 게시 경로가 `pulls/{n}/reviews`뿐이었어요. 답글은 스레드 API(`comments/{id}/replies`)라 붙일 데가 없었고요.
  - 미해결 스레드는 REST가 resolved 여부를 주지 않아서 GraphQL `reviewThreads`로 조회해요
  - 승인 단계를 두 군데 뒀어요. 무엇을 수용하고 무엇을 반박할지 정하는 유형 분류, 그리고 게시 직전 답글 미리보기예요
  - accept로 분류했는데 커밋이 없으면 답글을 쓰지 않아요. "반영했습니다"는 리뷰어가 approve 근거로 삼는 사실 주장이거든요
  - 스레드 resolve 기본값은 false예요. 해결 판단은 리뷰어 몫이니까요

- **`code-review-responder` 에이전트** — 리뷰 받는 쪽 답글을 전담해요. 기존 code-review-writer는 리뷰어 관점 전용이라 severity 판정과 `r:`/`c:`/`a:` 접두어가 답변에 맞지 않았어요.
- **`sessionId` 셀렉터** — `active`와 `latest`로 세션을 지정해요.

### Documentation

- **`_shared/` 공유 규칙** — 외부에서 읽어온 텍스트를 다루는 규칙과 도구가 없을 때의 대응을 뺐어요. 스킬마다 반복해 적지 않으려고요.

## [0.43.0] - 2026-07-30

지금 동시에 붙일 수 있는 태스크를 호스트가 알아요.

### Added

- **`nextTaskIds`** — 착수 가능한 태스크 집합을 `execute_task`, `resume`, `status` 세 경로에 실어요. 2개 이상일 때만 안내 문구를 덧붙여요. 실행 자체는 그대로 순차예요. 병렬로 붙일지는 호스트가 판단하고요.

  기존 `nextTaskId`는 이 배열의 첫 원소에서 파생되므로 둘의 의미가 어긋나지 않아요. 세션 갱신과 이벤트 replay가 `computeReadyTaskIds` 한 함수를 써요. 순회 기준은 `topologicalOrder`예요. 순환이나 자기참조가 있으면 validator가 이 배열을 비우므로 빈 집합이 나와요.

  replay 경로가 그동안 `nextTaskId`를 초기값 null에서 갱신하지 않았어요. 그래서 서버 재시작 후 `ges_status`는 null인데 `resume`은 정상값을 내보내 같은 세션에 두 응답이 어긋났어요. 이번에 함께 풀렸어요.

### Documentation

- **스킬 description에 경계를 선언했어요** — 겹치는 스킬이 여럿인데 언제 쓸지만 적혀 있어서 오발동 여지가 있었어요. 어느 스킬을 대신 쓸지 한 줄씩 명시했어요. blast-radius는 안 고친 코드이고 diff-radius는 이미 고친 변경, pr은 만들기이고 review는 검토, setup은 최초 1회이고 build-graph는 그래프만이에요.

## [0.42.1] - 2026-07-26

### Fixed

- **인터뷰 Continuity 모순 감지가 항상 false였어요** — 존재하지 않는 차원명을 비교하고 있었어요. `contradictions` 배열 존재 여부로 바꿨어요. 감지된 모순은 세션과 이벤트에 남겨서 라운드별로 조회할 수 있어요.
- **코드 그래프 증분 빌드에서 역방향 엣지가 사라졌어요** — 파일 F만 바뀌면 F를 참조하는 A가 재파싱 대상에서 빠졌어요. 그래서 `deleteByFile`이 지운 A→F 엣지가 복원되지 않았어요. 이제 변경 파일을 참조하는 파일 목록(1-hop)을 함께 재파싱해요.
- **Drift 감지가 상시 발화했어요** — 목표와 산출물 문장 사이 Jaccard 유사도가 구조적으로 낮게 나와서, 정렬된 산출물조차 임계값을 넘겨 CRITICAL로 오판정됐어요. 임베딩 코사인 유사도로 바꾸고(임베딩 실패 시 Jaccard 폴백) 임계값을 0.3에서 0.6으로 올렸어요. 임베딩 호출이 비동기라 execute와 benchmark 호출 체인 전체에 async가 전파돼요.
- **세션 replay가 `completedTaskIds`를 복원하지 않았어요** — 서버 재시작 후 진행률이 0%로 잘못 표시됐어요. `evolve_fix`가 이벤트 없이 세션을 직접 바꿔 replay가 라이브 상태와 어긋나던 것도 함께 고쳤어요. 과거 이벤트 로그는 마이그레이션하지 않아서 신규 세션부터 적용돼요.
- **텍스트 기반 스펙 생성이 해상도를 하드코딩했어요** — `resolutionScore`를 무조건 1로 박아서 "완벽 해상도" 스펙으로 오기록됐어요. null(명시적 미채점)로 바꿨어요.
- **`force: true` 우회에 감사 기록이 없었어요** — `ges_generate_spec`을 `force: true`로 호출해 임계값을 넘길 때 `SPEC_FORCE_OVERRIDE` 이벤트를 남겨요.

## [0.42.0] - 2026-07-25

### Added

- **`presentation-writer` 에이전트와 `presentation` 스킬** — 슬라이드별 메시지와 카피, 데이터 요약, 발표 노트는 writer가 써요. Reveal.js 구조와 비주얼은 기존 presentation-designer가 맡아서 역할을 나눴어요. 미니 인터뷰로 주제와 청중, 분량을 확정하고 승인 단계를 거쳐 HTML까지 가요.

### Fixed

- **`diff_radius`가 MCP 클라이언트에 광고되지 않았어요** — `server.ts`에 등록된 입력 스키마가 `schemas.ts`의 `codeGraphInputSchema`와 어긋나서 액션과 `diffMode` 파라미터가 빠져 있었어요.

### Documentation

- **문서의 개수와 목록을 실제 코드에 맞췄어요** — 설치 안내 표에 "13 Role+3 Review"라고 적혀 있었는데 실제는 9 Role에 4 Review였어요. MCP 도구 목록, `src/` 디렉토리, 아키텍처 다이어그램도 함께 정합화했어요.
- **누락된 MCP 도구를 문서화했어요** — `ges_graph_visualize`, `ges_generate_kb`, `ges_search`, `ges_sync` 섹션을 새로 썼어요.
- **v0.27.0~v0.41.1 이력을 보강했어요**

## [0.41.1] - 2026-07-23

### Documentation

- 코드 리뷰 코멘트 어투: 명사 압축·기술 비유 명사 교정 룰 추가

## [0.41.0] - 2026-07-21

### Added

- `jira-writer` role agent + `jira-create` 스킬 추가 — 지라 티켓 본문 구조화 후 승인 게이트를 거쳐 생성
- `slack-send` 스킬 추가 — 슬랙 메시지 다듬기 → 승인 게이트 → 전송·예약 발송

## [0.40.0] - 2026-07-18

### Added

- `slack-messenger` role agent 추가 — 슬랙 메시지 작성 및 어투 다듬기, 자동 라우팅 표 등록

## [0.39.0] - 2026-07-15

### Changed

- 게슈탈트 용어(Figure-Ground 등)의 표면/심층 분리 — MCP 경계에서만 sanitize, 매핑 소스는 `src/gestalt/surface-labels.ts`

### Documentation

- 코드 리뷰 코멘트에 r/c/a 접두어 컨벤션 도입, GFM 개행 규칙 적용

## [0.38.0] - 2026-07-14

### Added

- `continuity-judge` 정합 심급(consistency judge) 감독 단계 추가 — 리뷰 결과의 결함 여부뿐 아니라 목표 정합까지 판단
- `review_consensus` 판정에 정합 심급 결과 병합 (blocking)
- `ges_agent` get 액션에 원리 에이전트(gestalt principle agent) 레지스트리 fallback 추가

### Documentation

- `gestalt-develop`, `/review` 스킬에 정합 심급 판단 단계 반영, 재리뷰 시 재평가 명시

## [0.37.0] - 2026-07-03

### Added

- `reasoningModel` / `reasoningModelFallback` 설정 추가 — 스펙·플래닝 등 깊은 추론용 모델 지정
- `ges_status` 응답에 `reasoningModel` 설정값 노출

### Fixed

- 은퇴한 모델 ID를 현행 alias로 교체

### Documentation

- `reasoningModel` 설정 문서화, spec/execute 스킬에 서브에이전트 스폰 지시 추가

## [0.36.2] - 2026-07-02

### Changed

- 어투 규칙: 가운뎃점 나열(C-12) 규칙을 S1(강제)로 승격

## [0.36.1] - 2026-07-02

### Documentation

- 어투 규칙: 어색한 조어 교정 규칙(B-4) 추가

## [0.36.0] - 2026-07-01

### Added

- PR description에 흐름 변화(AS-IS → TO-BE) 섹션 추가, `change-context-writer`에도 동일 섹션 반영

## [0.35.0] - 2026-06-30

### Added

- `impact-writer` role agent + `brief` 스킬 추가 — 성과 분석·KPI 회고·제안서·RFC 등 의사결정용 산문 작성

## [0.34.0] - 2026-06-29

### Added

- `/review` 스킬에 PR 인라인 코멘트 게시 단계 추가 (`code-review-writer` 경로)

### Documentation

- 한글 산문 가운뎃점(·) 나열 절제 규칙(C-12) 전파

## [0.33.3] - 2026-06-24

### Fixed

- `code-review-writer`에 음차 표기 교정 규칙 추가, voice 가이드 내 모순 제거

## [0.33.2] - 2026-06-24

### Added

- `gh pr create` 호출에 `GESTALT_PR` 표식 추가 — PreToolUse 훅 우회용

## [0.33.1] - 2026-06-24

### Documentation

- PR 작성 요청 시 `gestalt:pr` 스킬로 라우팅하도록 CLAUDE.md에 추가

## [0.33.0] - 2026-06-24

### Added

- `humanize-monolith` · `change-context-writer` · 리뷰 파이프라인에 작성자 본인 voice 보존 연결
- `code-review-writer` 어투를 실제 PR 코멘트 voice 기반으로 재작성

### Changed

- CI Node 24로 업그레이드, GitHub Actions 버전 갱신

## [0.32.5] - 2026-06-24

### Added

- PR 생성 시 작성자 본인 자동 어사인

### Documentation

- 굳어진 음차 표기 화이트리스트를 Do-NOT 규칙에 명시

## [0.32.4] - 2026-06-23

### Documentation

- 비표준 영어 구 음차 표기 교정 룰(B-3) 추가

## [0.32.3] - 2026-06-23

### Added

- `AtomicTask`에 `model` 힌트 필드 추가, Passthrough 태스크에 model 힌트 자동 할당 및 프롬프트 반영

## [0.32.2] - 2026-06-21

### Fixed

- `client: "claude-code"`에서도 passthrough를 강제하도록 수정 — API 키가 있어도 호스트가 LLM 주체가 되도록 통일

## [0.32.1] - 2026-06-21

### Fixed

- `ges_create_agent` normal mode 등록 누락 수정, `ges_execute`에 client per-call 지정 지원 추가

### Documentation

- Codex 호스트 패스스루 동작 설명 보강

## [0.32.0] - 2026-06-20

### Added

- `solve` 스킬 추가 — 인터뷰 완료 후 실행 루프를 자율로 드라이빙

## [0.31.2] - 2026-06-20

### Added

- 한국어 응답 생성 시 AI 어투 제거 가이드, 영어 약어·한자어 대신 일상 단어를 우선하는 어휘 선택 규칙 추가

## [0.31.1] - 2026-06-18

### Added

- `ux-writer` role agent 추가 — UX 문구 작성·교정 전담

### Changed

- `technical-writer` / `ux-writer` 에이전트에서 특정 브랜드 레퍼런스 제거, 범용 가이드라인으로 대체

## [0.31.0] - 2026-06-18

### Added

- `/pr` 스킬 추가 — repo 규칙 탐색 + 미니 인터뷰 + `gh pr create` 흐름
- 인터뷰 세션에 PR/review 키워드 intent routing 추가 — 해당 키워드 감지 시 `/pr`·`/review`로 안내

## [0.30.1] - 2026-06-18

### Added

- `/review` 스킬에 0단계 mini-interview 추가 — 리뷰 컨텍스트 확보

## [0.30.0] - 2026-06-18

### Added

- `change-context-writer` role agent 추가 — 기획 컨텍스트 분석 전담
- `/review` 스킬에 1.5단계 기획 컨텍스트 분석 단계 추가

## [0.29.1] - 2026-06-17

### Added

- 페르소나 파이프라인 및 `personasDir` 설정 지원, `medicine-seller`·`trickster` 캐릭터 에이전트 추가

### Changed

- humanize 단계를 `humanize-monolith` 에이전트에 위임하도록 리팩터링 (`ges_agent` 경유)

## [0.29.0] - 2026-06-17

### Added

- `frontend-reviewer` review agent 추가
- `code-review-writer` role agent 추가 — repo rule discovery, `humanize-monolith` S1 규칙 통합

### Fixed

- 파서의 pipeline zod enum에 `review` 값 누락 수정

## [0.28.1] - 2026-06-14

### Changed

- `gestalt-release` 체크리스트에 `format:check` 단계 추가, 테스트 파일에 prettier 포맷 적용

## [0.28.0] - 2026-06-14

### Added

- Memory 격상 3단계, `HostAdapter` 추상화, `usage-report` CLI 추가

## [0.27.0] - 2026-06-14

### Added

- 벤치마크 코어 테스트 스위트, resolution benchmark 추가
- `evolve_viz`(evolution_viz) 액션 추가 — Chart.js 기반 진화 궤적 시각화
- LLM `RetryingAdapter` / `FallbackAdapter` 추가 — tier cascade 폴백

### Changed

- Knowledge Base 임베딩을 `@xenova/transformers` 네이티브 배열 입력으로 배치 처리해 성능 개선

### Documentation

- README를 Interview 차별점과 자기 자신을 개발하는 dogfooding 스토리 중심으로 재구성

## [0.26.0] - 2026-06-14

### Added

- Memory → Interview 피드백 루프: 이전 스펙·실행 이력이 있으면 interview 시작 시 `gestaltContext.systemPrompt`에 자동 주입
- `CodeGraphEngine.listAllFiles()` — 명시적 전체 파일 목록 API 추가

### Fixed

- better-sqlite3 Node 버전 불일치 시 MCP 서버가 초기화 전에 죽는 문제 수정 (`CodeGraphStore` static import → lazy load)
- `searchByKeywords([''])` 빈 문자열 우회로 차단 — 빈/공백 키워드는 항상 `[]` 반환

### Changed

- `execute-passthrough.ts` 1296줄 God File → `src/mcp/tools/execute/` 하위 8개 파일 분리 (dispatch map 패턴)
- review `context-collector` 의존성 분석을 정규식에서 code-graph `blastRadius()`로 교체, DB 없으면 graceful fallback
- ESLint flat config 도입 + CI에 `typecheck → lint → format:check` 3단 게이트 추가
- 다국어 code-graph 플러그인 지원 수준 문서 정직화 (TS/JS: 1급, 나머지 7개: 정규식 best-effort)
- Codex CLI 진입점(`AGENTS.md`) 및 스킬 미러 추가

## [0.25.3] - 2026-06-14

### Fixed

- MCP startup no longer fails when the native `better-sqlite3` binding is missing or incompatible; the event store falls back to a JSONL backend.
- Event store initialization now falls back to project or temp storage when the default user data directory is unavailable.
- Skill and agent file watcher errors are downgraded to warnings so `EMFILE` does not close the MCP server during initialization.
- Dotenv startup output is silenced to keep MCP stdio clean.

## [0.20.2] - 2026-06-07

### Fixed

- `ges_execute` MCP tool registration now uses the shared execute input schema, so implemented actions such as `resume`, `audit`, and `spawn` are exposed consistently.
- Invalid configuration fields now fall back individually instead of discarding otherwise valid configuration values.

### Documentation

- Updated the MCP reference tool overview and `ges_execute` action list to match the current server surface.

## [0.14.0] - 2026-04-12

### Added

- Knowledge Base 모듈 (`src/knowledge-base/`): 코드 그래프 분석 결과 및 도메인 콘텐츠를 MD 파일로 내보내기
- `ges_generate_kb` MCP 도구: 프로젝트 지식베이스 생성 및 임베딩 사전 계산 (`.gestalt-kb/`)
- `ges_search` MCP 도구: 로컬 파일 기반 시맨틱 검색 (네트워크 호출 없음, 코사인 유사도)
- `ges_sync` MCP 도구: 지식베이스 디렉토리를 다른 레포로 동기화
- 5가지 KnowledgeEntry 타입 지원: `code-graph`, `business-logic`, `api-spec`, `adr`, `policy`
- `@xenova/transformers` (Xenova/all-MiniLM-L6-v2) 기반 임베딩 벡터 분리 저장 (`embeddings.json`)

### Changed

- `execute_task` 응답에서 `retrospectiveContext.systemPrompt` 제거 (taskContext와 동일한 내용 — 중복 제거)
- `execute_task` 응답의 `pendingTasks`를 경량화 (`taskId`, `title`, `dependsOn`만 포함)

## [0.13.0] - 2026-04-12

### Added

- **멀티 프로바이더 LLM 지원**: `gestalt.json`에 `frugal`/`standard`/`frontier` tier별 provider 설정 추가
  - `provider: 'anthropic' | 'openai'`, `apiKey`, `baseURL`(Ollama 등), `model` 설정 가능
  - `src/llm/factory.ts`: `createAdapter()`, `createTierMapping()`, `hasLLMApiKey()` 팩토리 함수 신규 추가
  - 기존 `llm.apiKey` + `llm.model` 단일 구조와 완전 하위 호환
  - Ollama 로컬 모델(Gemma 4 등) 연결 지원
- **Prettier 설정**: `.prettierrc.json` 추가, `pnpm format` / `pnpm format:check` 스크립트 추가
- **CI 커버리지 수정**: `@vitest/coverage-v8` devDependency 추가로 `pnpm test --coverage` CI 실패 해결

### Changed

- `src/llm/openai-adapter.ts`: `baseURL` 옵션 파라미터 추가 (Ollama 호환)
- `src/mcp/server.ts`, CLI 커맨드: `new AnthropicAdapter(...)` 하드코딩 → `createAdapter(config.llm)` 팩토리 교체
- `gestalt.json`: `ambiguityThreshold` → `resolutionThreshold` 키 수정
- `skills/interview/SKILL.md`: 인터뷰 중 Claude가 스스로 질문에 답변하는 문제 방지 규칙 추가
- 전체 소스 파일 Prettier 포맷 일괄 적용

### Documentation

- `docs/configuration.md`: 멀티 프로바이더 설정 방법 및 Ollama 연결 가이드 추가
- `docs/code-graph.md`, `docs/configuration.md`: 신규 문서 추가
- `README.md` / `README.ko.md`: `ges_code_graph`, `ges_graph_visualize`, `ges_benchmark` 툴 추가, 멀티 프로바이더 설정 섹션 추가
- `schemas/gestalt.schema.json`: tier 구조 및 `llmTierConfig` 정의 추가

## [0.12.3] - 2026-04-09

### Changed

- `ges_execute` MCP 액션 description 축약으로 토큰 사용량 절감

---

## [0.12.2] - 2026-04-08

### Documentation

- `gestalt-release` 스킬에 플러그인 매니페스트 커밋 단계 추가

---

## [0.12.1] - 2026-04-08

### Fixed

- 릴리즈 스킬 단계 순서 정리

---

## [0.12.0] - 2026-04-08

### Changed

- **모호성(ambiguity) → 해상도(resolution) 전면 리네이밍**
  - `AmbiguityScorer` → `ResolutionScorer`, 점수 방향 반전 (낮을수록 명확 → 높을수록 명확)
  - `ambiguityThreshold: 0.2` → `resolutionThreshold: 0.8`
  - 환경변수 `GESTALT_AMBIGUITY_THRESHOLD` → `GESTALT_RESOLUTION_THRESHOLD`
  - 레거시 이벤트 replay 시 기존 ambiguity 점수 자동 반전 처리

### Fixed

- 레거시 Spec 메타데이터 하위 호환 처리
- execute 엔진 내 레거시 fallback의 ambiguityScore → resolutionScore 처리

---

## [0.11.0] - 2026-04-05

### Added

- **시맨틱 검색 / 하이브리드 검색**: Code Knowledge Graph에 임베딩 기반 검색 추가
  - `@xenova/transformers` 로컬 임베딩 (외부 API 불필요)
  - `node_embeddings` 테이블 추가 (`buildEmbeddings`, `searchBySemantic`, `searchByHybrid`)
  - RRF(Reciprocal Rank Fusion) 알고리즘으로 키워드 + 시맨틱 결합
  - `EmbeddingProvider`, `SummaryProvider` 인터페이스 (Anthropic/OpenAI/Gemini/Local 지원)
  - Execute Engine에 `hydrateSuggestedFiles()`로 시맨틱 검색 결과 자동 주입

---

## [0.10.0] - 2026-04-05

### Added

- **Graph Visualization**: `ges_graph_visualize` MCP 툴 추가 — D3.js 인터랙티브 코드 그래프 시각화
- **Setup Skill**: `/setup` 슬래시 커맨드로 `gestalt init` 원클릭 실행
- **개발 자동화**: `gestalt-develop`, `gestalt-release` 스킬 추가
- **전문 에이전트**: `gestalt-analyst`, `gestalt-developer`, `gestalt-qa` 에이전트 추가

---

## [0.9.2] - 2026-04-05

### Added

- **Code Knowledge Graph**: 정적 분석 기반 의존성 그래프 (`ges_code_graph` MCP 툴)
  - `build` / `blast_radius` / `diff_radius` / `query` / `stats` / `db_exists` 액션
  - Execute Engine에 blast-radius 기반 suggestedFiles 자동 주입
  - `build-graph`, `blast-radius`, `diff-radius` 슬래시 커맨드 스킬 추가
- **OS 알림**: 파이프라인 이벤트 시 데스크탑 알림 (`notifications` 설정)
- **병렬 에이전트 실행**: `/execute` 스킬에서 `parallelGroups` 기반 동시 실행
- **`gestalt init`**: `gestalt.json` 생성 + 코드 그래프 빌드 + post-commit 훅 설치 원스텝 온보딩
- **`.claude/rules` 라이프사이클**: `gestalt-active.md` 자동 생성·삭제

### Changed

- `interview.maxRounds` 기본값 10 → 20

---

## [0.9.0] - 2026-03-29

### Added

- **공통 진행 패널**: `/interview`, `/spec`, `/execute` 스킬 실행 중 Claude Code Task 패널에 실시간 진행 상태 표시
  - Planning 시작 시 `TaskCreate`로 패널 생성, 각 단계(`plan_step`, `execute_task`, `evaluate`)마다 `TaskUpdate`로 갱신
  - Interview: 라운드 번호 / 현재 게슈탈트 원리 / 모호성 점수 추이 표시
  - Spec: 생성 중 → 완료(specId 포함) 상태 표시
  - Execute: `{완료}/{총합} 완료 | 현재: {태스크명} | 실패: {n}개 | 그룹 {x}/{y}` 형식 표시
  - best-effort — 패널 업데이트 실패가 파이프라인 실행을 중단하지 않음
  - 스킬 레벨(SKILL.md)에서 동작, MCP 서버 코드 변경 없음

### Changed

- `skills/interview/SKILL.md`: 버전 1.0.0 → 1.1.0, 공통 진행 패널 섹션 추가
- `skills/spec/SKILL.md`: 버전 1.0.0 → 1.1.0, 공통 진행 패널 섹션 추가
- `skills/execute/SKILL.md`: 버전 1.1.0 → 1.2.0, 공통 진행 패널 섹션 추가

### Documentation

- `docs/03-execute.md`: 공통 진행 패널 섹션 추가
- `docs/mcp-reference.md`: execute 섹션에 Progress Panel 설명 추가
- `README.md` / `README.ko.md`: Execute 섹션에 실행 진행 패널 언급 추가
- `CLAUDE.md`: Skill System 항목에 TaskCreate/TaskUpdate 진행 패널 설명 추가

## [0.8.0] - 2026-03-28

### Added

- **Execution Continuity (Resume)**: 중단된 실행 세션을 이어서 실행하는 `resume` MCP action 추가
  - `ges_execute({ action: "resume", sessionId })` — 완료된 태스크 목록 + 다음 태스크 컨텍스트 반환
  - `ResumeContext`: `completedTaskIds`, `nextTaskId`, `totalTasks`, `progressPercent` 포함
  - `ges_status` 응답에 `resumeContext` 자동 포함 (executing 상태 세션)
- **Context Compression**: 인터뷰 컨텍스트가 길어질 때 자동 압축하는 `compress` MCP action 추가
  - 5라운드 초과 시 `compress` 권장 (`needsCompression`, `compressionContext` 응답 포함)
  - `compress` action: 2-Call 패턴 — compressionContext 반환 → caller가 요약 생성 → 제출
  - 압축 요약은 세션에 저장(`compressedContext`)되어 이후 라운드에 자동 주입
  - `ProjectMemoryStore.addCompressedContext()` — `.gestalt/memory.json`에 압축 이력 영속화
- **Spec Template Library**: `ges_generate_spec`에 `template` 파라미터 추가
  - 3개 내장 템플릿: `rest-api`, `react-dashboard`, `cli-tool`
  - 템플릿 제약 조건과 완료 기준이 Spec 생성 프롬프트에 자동 주입
  - `SpecTemplateRegistry`: `list()`, `get()`, `has()`, `buildTemplateContext()`
- **Brownfield Audit**: 기존 코드베이스와 Spec 간 갭을 분석하는 `audit` MCP action 추가
  - 2-Call 패턴: `audit` (context 요청) → codebaseSnapshot + auditResult 제출
  - `AuditResult`: `implementedACs`, `partialACs`, `missingACs`, `gapAnalysis`, `auditedAt`
- **Parallel Task Groups**: 동시 실행 가능한 태스크 그룹 자동 계산
  - `computeParallelGroups()` — DAG 레이어 기반 병렬 그룹 배열 생성
  - `ExecutionPlan.parallelGroups: string[][]` 필드 추가 — `plan_complete` 응답에 포함
- **Sub-agent Spawning**: `spawn` MCP action으로 동적 하위 태스크 생성
  - `ges_execute({ action: "spawn", sessionId, parentTaskId, subTasks })` — SubTask[] 등록
  - `SubTask`: 부모 태스크 컨텍스트를 상속, 독립 실행 가능

### Changed

- `ges_execute` action enum에 `resume`, `audit`, `spawn` 추가
- `ges_interview` action enum에 `compress` 추가
- `ExecuteSession`에 `completedTaskIds`, `nextTaskId`, `subTasks` 필드 추가
- `InterviewSession`에 `compressedContext` 필드 추가

## [0.6.0] - 2026-03-27

### Added

- **Terminal Recording**: `gestalt interview --record` 플래그로 인터뷰 세션 전체를 GIF로 녹화
  - `TerminalRecorder`: `process.stdout.write` 인터셉션으로 NDJSON `.frames` 파일에 실시간 저장
  - `GifGenerator`: jimp(텍스트 렌더링) + gifencoder(GIF 인코딩) — 외부 바이너리 없음
  - `FilenameGenerator`: LLM이 인터뷰 주제 기반 kebab-case slug + YYYYMMDD 날짜로 파일명 자동 생성
  - `SegmentMerger`: 복수 세그먼트 병합 + 5초 이상 갭 3초 압축
  - `ResumeDetector`: `.frames` 파일 존재 시 `--record` 없이도 자동으로 이어서 녹화
  - GIF 생성 완료 후 임시 `.frames` 파일 자동 삭제

## [0.5.1] - 2026-03-20

### Added

- **Node.js 버전 체크**: 실행 시 Node.js >= 20.0.0 검증, 미달 시 업그레이드 안내 메시지 출력
- **README Prerequisites 섹션**: Node.js 최소 버전 요구사항 및 nvm 설치 가이드 추가

### Fixed

- `bin/gestalt.ts` TypeScript 컴파일 에러 수정 (`TS18048: 'major' is possibly undefined`)

## [0.5.0] - 2026-03-20

### Added

- **Code Review Pipeline**: Evolve 이후 최종 완료 직전에 PR 수준의 종합 코드리뷰 게이트 추가
  - `review_start`, `review_submit`, `review_consensus`, `review_fix` 4개 action (ges_execute 통합)
  - 카테고리별 리뷰 에이전트가 독립 리뷰 → 토론/병합 → 최종 합의
  - critical/high 이슈 0건이면 통과, warning 허용
  - 자동 수정 루프 최대 3회, 초과 시 마크다운 리포트로 사람에게 위임
  - 수정 후 Structural 재검증(lint/build/test)만 수행, Contextual 스킵
- **3개 코드리뷰 전용 에이전트**: security-reviewer, performance-reviewer, quality-reviewer
- **ReviewReportGenerator**: 리뷰 결과 JSON → 마크다운 리포트 변환 (severity별 그룹핑, 통계 테이블)
- **ReviewContextCollector**: 변경 파일 + import 의존성 분석으로 리뷰 범위 수집
- **ReviewAgentMatcher**: 기존 Role Agent + 코드리뷰 전용 에이전트 통합 매칭
- `REVIEW_*` 이벤트 7종 추가 (이벤트 소싱)
- **벤치마크 시스템**: `ges_benchmark` MCP 도구, 3개 시나리오 (auth-system, dashboard, api-gateway)
- **TUI 대시보드**: `gestalt monitor` CLI (ink 기반)
- **ges_status 확장**: execute 세션 조회 + sessionType 필터
- **GitHub Actions CI/CD** 워크플로우

### Changed

- `AgentPipeline` 타입에 `'review'` 추가
- `ges_execute` action enum에 `review_start`, `review_submit`, `review_consensus`, `review_fix` 추가
- `executeInputSchema`에 리뷰 관련 입력 필드 추가 (reviewResult, reviewConsensus, reviewSessionId 등)
- execute-passthrough.ts에 default case 추가 (TS exhaustiveness)

## [0.2.0] - 2026-03-14

### Added

- **Role Agent System**: 8개 내장 Role Agent (architect, backend-developer, designer, devops-engineer, frontend-developer, product-planner, qa-engineer, researcher)
- **`ges_create_agent` MCP 도구**: 인터뷰 기반 커스텀 Role Agent 자동 생성 (2-Call: start, submit)
- **Lateral Thinking Personas**: Multistability, Simplicity, Reification, Invariance — stagnation 패턴별 자동 분기
- **Human Escalation**: 4개 persona 소진 시 actionable suggestions 제공
- **Configuration System**: nested config (llm, interview, execute), gestalt.json + dotenv 지원, JSON Schema
- **`gestalt setup` CLI**: gestalt.json 초기 생성 명령어
- **업데이트 알림**: npm 최신 버전 자동 확인
- **Claude Plugin marketplace 매니페스트**: 플러그인 설치 지원
- **TUI Dashboard**: `gestalt monitor` 명령어 (ink 기반)
- **AgentCreationError** 에러 클래스 및 AGENT_CREATED 이벤트 타입

### Changed

- Evolution Loop 종료 시 즉시 종료 대신 lateral thinking으로 자동 분기
- Configuration: flat → nested 구조 (`config.llm.apiKey`, `config.interview.ambiguityThreshold` 등)
- `constants.ts`에서 `process.env` 의존 제거 → 순수 상수

### Fixed

- Claude Code 플러그인 설치 오류 (agents 필드 제거)
- postbuild에 package.json dist 복사 누락
- simulate-lateral TS 에러
- marketplace metadata.version sync
- bin 파일 실행 권한 누락

## [0.1.0] - 2026-03-11

### Added

- **Interview Engine**: 게슈탈트 5원리 기반 요구사항 인터뷰 (start, respond, score, complete)
- **Passthrough Mode**: API 키 없이 MCP 서버 운영, caller에게 LLM 호출 위임
- **Spec Generator**: 인터뷰 완료 후 구조화된 Spec 생성 (2-Call Passthrough 패턴)
- **Execute Engine**: 4단계 Planning (Figure-Ground → Closure → Proximity → Continuity)
- **Execution Phase**: 위상 정렬 기반 태스크 실행 + Similarity 원리 참조 컨텍스트
- **Evaluate 2-Stage Pipeline**: Structural (lint/build/test) → Contextual (LLM AC 검증)
- **Drift Detection**: 3차원 Jaccard (Goal 50%, Constraint 30%, Ontology 20%)
- **Evolution Loop**: Structural Fix + Contextual Evolution + Spec Patch 적용
- **Event Sourcing**: SQLite WAL 모드, Event Replay 기반 세션 재구성
- **Agent System**: 5개 Gestalt 에이전트, FiguralRouter, multi-provider LLM (Anthropic + OpenAI)
- **Skill System**: SKILL.md 파서, chokidar hot-reload
- **MCP Server**: stdio transport, 5개 도구 (ges_interview, ges_generate_spec, ges_execute, ges_create_agent, ges_status)
- **CLI**: interview, spec, status 명령어

### Changed

- Seed → Spec 전면 리네이밍 (타입, 클래스, 필드, MCP 도구, 이벤트, CLI, 문서)

[0.5.1]: https://github.com/tienne/gestalt/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/tienne/gestalt/compare/v0.2.0...v0.5.0
[0.2.0]: https://github.com/tienne/gestalt/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/tienne/gestalt/releases/tag/v0.1.0
