# 컨덕터

컨덕터 세션 하나가 여러 레포의 주문을 받아 워커에 나눠 주고 주문 범위가 정한 끝 자리(기본은 머지)까지 끌고 간다. 처음 쓴다면 [시작하기](./conductor/getting-started.md#시작하기)부터 본다. [절 목록](#절-목록)의 나머지 절은 밑에서 도는 동작을 적는다. 컨덕터 세션이 따르는 절차는 `plugin/skills/conductor/SKILL.md`에 있다.

```
주문 (말, 지라, 외부 큐, PR 감시)
   │
   ▼
gestalt conductor tick ──► 저장소 (~/.gestalt/conductor)
   │                       events.jsonl, inbox/, prompts/, deploy/, slack/
   ▼
hostActions ──► 컨덕터 호스트 세션이 실행 (서브에이전트, 세션 열기, 메시지, 지라, 슬랙)
   │
   ▼
워커 (subagent, orca-worktree, git-worktree)
   └─ solve → ship 같은 기존 스킬 체인
   └─ gestalt conductor checkpoint save / worker report
```

구조는 컨덕터와 워커 2계층이다. 워커는 다른 워커를 띄우지 못하고 다음 주문을 스스로 집지 않는다. 워커가 하위 워커를 원하면 보고에 `spawnRequest`를 싣고 컨덕터가 새 주문으로 받는다. 주문 하나에서 생기는 하위 주문은 여섯 개까지고 한 단계뿐이다. 하위 주문의 워커가 다시 요청하거나 여섯 개를 넘기면 만들지 않고 그 워커에 이유를 보낸다. 확정 계획을 쪼갠 자식 주문은 이 수와 따로 센다([계획 쪼개기](./conductor/getting-started.md#계획-쪼개기)).

## 절 목록

- [getting-started.md](./conductor/getting-started.md)
  - [시작하기](./conductor/getting-started.md#시작하기)
  - [첫 사용 흐름](./conductor/getting-started.md#첫-사용-흐름)
  - [세션 열기](./conductor/getting-started.md#세션-열기)
  - [탭 이름](./conductor/getting-started.md#탭-이름)
  - [미리 할 설정](./conductor/getting-started.md#미리-할-설정)
  - [어디서 열지](./conductor/getting-started.md#어디서-열지)
  - [주문 넣기](./conductor/getting-started.md#주문-넣기)
  - [운영 홈에서 PR 리뷰 주문 넣기](./conductor/getting-started.md#운영-홈에서-pr-리뷰-주문-넣기)
  - [주문 사이 순서 걸기](./conductor/getting-started.md#주문-사이-순서-걸기)
  - [인터뷰, 스펙, 실행에서 계획 넘기기](./conductor/getting-started.md#인터뷰-스펙-실행에서-계획-넘기기)
  - [계획 쪼개기](./conductor/getting-started.md#계획-쪼개기)
- [loops.md](./conductor/loops.md)
  - [컨덕터가 들고 있는 맥락](./conductor/loops.md#컨덕터가-들고-있는-맥락)
  - [주문 하나에만 필요한 맥락](./conductor/loops.md#주문-하나에만-필요한-맥락)
  - [여러 주문에 걸친 맥락](./conductor/loops.md#여러-주문에-걸친-맥락)
  - [반복 돌리기](./conductor/loops.md#반복-돌리기)
  - [백그라운드 wait](./conductor/loops.md#백그라운드-wait)
  - [loop 반복](./conductor/loops.md#loop-반복)
- [orca-bot.md](./conductor/orca-bot.md)
  - [Orca 봇 운영과 인계](./conductor/orca-bot.md#orca-봇-운영과-인계)
  - [정기 자동화와 운영권을 함께 인계](./conductor/orca-bot.md#정기-자동화와-운영권을-함께-인계)
  - [봇 채팅에서 게이트 승인](./conductor/orca-bot.md#봇-채팅에서-게이트-승인)
  - [Orca 항목 답으로 게이트 승인](./conductor/orca-bot.md#orca-항목-답으로-게이트-승인)
  - [GitHub 팀 주문](./conductor/orca-bot.md#github-팀-주문)
- [session.md](./conductor/session.md)
  - [세션 인계](./conductor/session.md#세션-인계)
  - [컨덕터 세션의 파일 편집 차단](./conductor/session.md#컨덕터-세션의-파일-편집-차단)
  - [봇 채팅의 파일 편집 차단](./conductor/session.md#봇-채팅의-파일-편집-차단)
  - [사람이 답할 자리](./conductor/session.md#사람이-답할-자리)
  - [게이트가 아닌 결정](./conductor/session.md#게이트가-아닌-결정)
- [progress.md](./conductor/progress.md)
  - [진행 보기와 재개](./conductor/progress.md#진행-보기와-재개)
  - [기다리는 결정 보기](./conductor/progress.md#기다리는-결정-보기)
  - [오르카 플러그인](./conductor/progress.md#오르카-플러그인)
  - [결과 찾아보기](./conductor/progress.md#결과-찾아보기)
- [state-store.md](./conductor/state-store.md)
  - [바깥 텍스트는 자료다](./conductor/state-store.md#바깥-텍스트는-자료다)
  - [왜 tick이 외부에 직접 쓰지 않나](./conductor/state-store.md#왜-tick이-외부에-직접-쓰지-않나)
  - [상태 저장소](./conductor/state-store.md#상태-저장소)
  - [refs 사본](./conductor/state-store.md#refs-사본)
  - [끝난 주문 보관](./conductor/state-store.md#끝난-주문-보관)
  - [운영 파일 정리](./conductor/state-store.md#운영-파일-정리)
  - [지난 달 묶기와 지우기](./conductor/state-store.md#지난-달-묶기와-지우기)
  - [tick이 하루 한 번 보관](./conductor/state-store.md#tick이-하루-한-번-보관)
  - [워커 트랜스크립트](./conductor/state-store.md#워커-트랜스크립트)
  - [tick 한 번](./conductor/state-store.md#tick-한-번)
- [workers.md](./conductor/workers.md)
  - [워커 종류 고르기](./conductor/workers.md#워커-종류-고르기)
  - [워커 에이전트 고르기](./conductor/workers.md#워커-에이전트-고르기)
  - [주문별 모델과 effort](./conductor/workers.md#주문별-모델과-effort)
  - [지라 주문의 브랜치와 참조](./conductor/workers.md#지라-주문의-브랜치와-참조)
  - [부모 워크트리와 기준 브랜치](./conductor/workers.md#부모-워크트리와-기준-브랜치)
  - [워커 정리](./conductor/workers.md#워커-정리)
  - [동시 상한과 큐](./conductor/workers.md#동시-상한과-큐)
  - [옛 설정에서 넘어오기](./conductor/workers.md#옛-설정에서-넘어오기)
  - [주문 범위와 사람 확인](./conductor/workers.md#주문-범위와-사람-확인)
  - [워커 안의 ship 승인 단계](./conductor/workers.md#워커-안의-ship-승인-단계)
  - [화면 변경 PR의 스크린샷](./conductor/workers.md#화면-변경-pr의-스크린샷)
  - [머지까지](./conductor/workers.md#머지까지)
  - [`humanEye` 사람 확인과 머지](./conductor/workers.md#humaneye-사람-확인과-머지)
  - [레포 스킬](./conductor/workers.md#레포-스킬)
  - [주문 상태](./conductor/workers.md#주문-상태)
  - [GitHub에서 직접 머지하거나 닫았을 때](./conductor/workers.md#github에서-직접-머지하거나-닫았을-때)
  - [게이트와 주문 끝남](./conductor/workers.md#게이트와-주문-끝남)
  - [체크포인트와 재개](./conductor/workers.md#체크포인트와-재개)
  - [오르카 워커의 세션 한도](./conductor/workers.md#오르카-워커의-세션-한도)
- [jira-deploy.md](./conductor/jira-deploy.md)
  - [지라 상태](./conductor/jira-deploy.md#지라-상태)
  - [배포 신호의 환경](./conductor/jira-deploy.md#배포-신호의-환경)
  - [배포 뒤 운영 상태 확인](./conductor/jira-deploy.md#배포-뒤-운영-상태-확인)
  - [운영 채팅의 배포 요청](./conductor/jira-deploy.md#운영-채팅의-배포-요청)
  - [PR 감시](./conductor/jira-deploy.md#pr-감시)
  - [외부 큐](./conductor/jira-deploy.md#외부-큐)
  - [효과 재기](./conductor/jira-deploy.md#효과-재기)
  - [실환경에서 아직 확인하지 않은 것](./conductor/jira-deploy.md#실환경에서-아직-확인하지-않은-것)

## 다른 문서가 가리키는 절

### 인터뷰, 스펙, 실행에서 계획 넘기기

[getting-started.md의 인터뷰, 스펙, 실행에서 계획 넘기기](./conductor/getting-started.md#인터뷰-스펙-실행에서-계획-넘기기) 절로 옮겼다.

### 세션 인계

[session.md의 세션 인계](./conductor/session.md#세션-인계) 절로 옮겼다.

### 컨덕터 세션의 파일 편집 차단

[session.md의 컨덕터 세션의 파일 편집 차단](./conductor/session.md#컨덕터-세션의-파일-편집-차단) 절로 옮겼다.

### 배포 뒤 운영 상태 확인

[jira-deploy.md의 배포 뒤 운영 상태 확인](./conductor/jira-deploy.md#배포-뒤-운영-상태-확인) 절로 옮겼다.
