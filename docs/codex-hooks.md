# Codex 훅 지원 범위

Codex 자체의 훅 지원과 Gestalt가 제공하는 훅 통합은 구분한다. Gestalt의 현재 코드 그래프 자동 주입, WebFetch 캐시, peer 보는 중 표시는 Claude Code 전용이다. Codex에도 훅이 하나 있다. 컨덕터를 맡은 Orca 봇의 파일 편집을 막는 훅이고 별도 플러그인으로 싣는다.

## 공식 지원 환경

2026-11-05에 OpenAI 공식 [Package your plugin — Bundled MCP servers and lifecycle hooks](https://developers.openai.com/plugins/build/plugins#bundled-mcp-servers-and-lifecycle-hooks)를 실제 열어 확인했다.

- 수동 설치한 Codex desktop 플러그인은 lifecycle hooks를 지원한다.
- 플러그인 설치나 활성화만으로 훅을 신뢰하지 않는다. 사용자가 현재 훅 정의를 검토하고 명시적으로 trust하기 전에는 실행을 건너뛴다.
- 훅이 포함된 플러그인은 public plugin directory에 제출할 수 없다.
- 실행 환경에 훅 스크립트가 있어야 한다. 웹에서 플러그인을 설치해도 스크립트가 배포되지는 않는다.

이 지원을 모든 Codex CLI, IDE 확장, cloud 실행이나 Orca 채팅에 같은 방식으로 적용할 수 있다고 단정하지 않는다. Orca의 스킬 검색과 Codex desktop의 플러그인 훅 로딩은 서로 다른 기능이다. 실제 호스트의 훅 로딩과 trust 지원은 별도로 확인해야 한다.

## Gestalt의 현재 통합

| 기능 | 현재 통합 | Codex에서 사용하는 경로 |
| --- | --- | --- |
| 코드 그래프 컨텍스트 자동 주입 | Claude Code 훅, 기본 꺼짐 | `ges_code_graph`를 명시적으로 호출 |
| WebFetch 디스크 캐시 | Claude Code 훅, 기본 꺼짐 | 이 캐시 통합은 제공하지 않음 |
| peer 보는 중 표시와 승인 대기 알림 | Claude Code 훅 | `gestalt peer shares`로 확인 |
| 컨덕터의 파일 편집 차단 | Claude Code 훅(컨덕터 세션과 봇 채팅) | 별도 플러그인 `gestalt-write-guard`(봇 채팅만). 설치와 승인이 필요하다 |

구현 근거는 루트 [`hooks/hooks.json`](../hooks/hooks.json)과 그 파일이 호출하는 `scripts/` 런처, [`plugin/write-guard/write-guard.sh`](../plugin/write-guard/write-guard.sh)다. Codex 마켓플레이스의 [`path: "./plugin"`](../.agents/plugins/marketplace.json)은 `plugin/`만 복사한다. 루트의 훅과 `scripts/` 런처는 그 범위 밖이다. `write-guard.sh`는 함께 복사되지만 [`plugin/.codex-plugin/plugin.json`](../plugin/.codex-plugin/plugin.json)에 훅 선언이 없어 실행되지 않는다. 본 플러그인 `gestalt`만 설치하면 Codex에는 훅이 하나도 안 걸린다. 파일 이름이 `hooks/hooks.json`으로 같아도 현재 Gestalt의 Claude 훅이 Codex 패키지에 포함되어 실행되는 것은 아니다.

기존 Claude 이벤트와 matcher, stdin payload, `hookSpecificOutput.additionalContext`, 종료 코드의 의미, 환경변수가 Codex에서도 그대로 동작한다고 보장하지 않는다. Codex용 통합에는 해당 호스트의 계약 검증이 필요하다. Gestalt는 훅을 자동으로 설치하거나 trust하지 않는다.

## 컨덕터 봇의 파일 편집 차단

Orca 봇이 Codex로 컨덕터를 돌리면 `gestalt-write-guard` 플러그인이 그 채팅의 `apply_patch`를 거절하고 주문으로 넣으라고 안내한다. 무엇을 막고 통과시키는지는 [봇 채팅의 파일 편집 차단](./conductor/session.md#봇-채팅의-파일-편집-차단)에 있다. 아래 내용은 2026-12-30에 Codex CLI 0.180.0을 임시 `CODEX_HOME`에서 돌려 확인했다.

### 설치와 승인

```bash
codex plugin marketplace add tienne/gestalt   # 이미 등록했으면 codex plugin marketplace upgrade gestalt
codex plugin add gestalt-write-guard@gestalt
```

1. 터미널에서 `codex`를 새로 열고 `/hooks`를 부른다.
2. `gestalt-write-guard@gestalt`의 `PreToolUse` 훅이 부르는 스크립트를 보고 승인한다.
3. 봇 채팅을 다시 시작한다. 이미 떠 있던 채팅은 승인한 뒤에도 안 막는다. 프로세스를 다시 띄워 같은 채팅을 이어 열면 그때부터 막는다.

**승인하기 전에는 막지 않는다.** 훅을 건너뛰고 패치가 그대로 적용된다. 훅이 실패하거나 5초 안에 못 끝나도 Codex는 패치를 적용한다.

### 업데이트

```bash
codex plugin marketplace upgrade gestalt
codex plugin add gestalt-write-guard@gestalt
```

승인은 플러그인 폴더의 내용 전체에 묶인다. 폴더에서 파일 하나라도 바뀐 버전을 받으면 훅이 `modified`가 되고 `/hooks`에서 다시 승인할 때까지 막지 않는다. 마켓플레이스 `upgrade`만 해도 새 버전이 설치되므로 업데이트한 뒤에는 `/hooks`를 확인한다. 그래서 이 플러그인은 본 플러그인과 폴더를 나누고 버전도 gestalt 릴리스와 따로 센다. gestalt만 새 버전이 나온 업데이트에서는 다시 승인하지 않아도 된다.

### 고칠 때

- [`plugin/write-guard/`](../plugin/write-guard/)에는 차단에 필요한 파일만 둔다. Claude Code 훅도 같은 스크립트를 부르므로 판정 코드는 한 벌이다
- 폴더를 고치면 `plugin/write-guard/.codex-plugin/plugin.json`의 `version`을 올린다. 같은 버전이면 Codex가 새 내용을 저절로 받아 오지 않는다. 안 올리면 `pnpm verify:write-guard`가 실패한다
- `plugin/hooks/hooks.json`은 만들지 않는다. Codex와 Grok이 플러그인 루트의 이 파일을 저절로 읽어서 본 플러그인에도 훅이 걸린다
- Bash로 고치는 것은 안 막는다

`gestalt init`이 설치하는 Git post-commit 훅은 Git이 실행한다. 위 lifecycle hooks와 별개이며 Codex 훅 통합 유무와 혼동하지 않는다.

기능별 동작은 [코드 그래프](./code-graph.md#claude-code-훅-자동-주입), [WebFetch 캐시](./webfetch-cache.md), [peer 보는 중 표시](./peer.md#보는-중-표시)에 있다.
