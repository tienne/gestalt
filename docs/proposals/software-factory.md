# 소프트웨어 팩토리로 돌리기 위한 분석

## 배경

Linear 이슈를 Tessl에 맡기면 Tessl 클라우드의 에이전트가 이 레포를 클론해서 고치고 PR을 연다(TIE-5). 리뷰 답변과 실패한 검사 수정은 `shepherd`가, 사람이 이슈를 도로 가져가거나 닫았을 때 뒤처리는 `follow-ticket-changes`가 맡는다. 이 문서는 그 라운드가 이 레포에서 막힘 없이 돌려면 무엇이 맞아야 하는지를 실제 팩토리 런타임에서 확인한 결과로 정리한다.

확인한 날은 2026-12-13이고 TIE-5를 처리한 라운드 안에서 돌렸다.

## 런타임이 레포에 더하는 것

라운드가 시작되면 런타임이 `tessl install`로 팩토리 플러그인을 깔고 아래를 커밋하지 않은 채로 남긴다.

| 경로 | 내용 |
| --- | --- |
| `.tessl/` | 팩토리 플러그인 본체(`plugins/tessl/factory/skills/*`)와 `RULES.md` |
| `.agents/skills/tessl__*` | `.tessl/` 아래 스킬을 가리키는 심링크 |
| `.claude/skills/tessl__*` | Claude Code가 읽는 같은 스킬 |
| `AGENTS.md`, `CLAUDE.md` | 끝에 `@.tessl/RULES.md`와 `@AGENTS.md`를 붙이는 줄 |
| `.cloud-launch/` | 입력과 트리거 이벤트. `.git/info/exclude`에 걸려 있어 `git status`에 안 뜬다 |

런타임 환경은 Node v24.24.0, corepack 0.36.0이었고 Docker는 켜지 않았다. 테스트는 Docker 없이 다 돈다.

## 막는 것

### pnpm 버전

`package.json`에 `packageManager`가 없어서 corepack이 최신 pnpm(12.29.0)을 받는다. pnpm 12는 `package.json`의 `pnpm` 필드를 더 읽지 않는다.

```text
[WARN] The "pnpm" field in package.json is no longer read by pnpm. The following keys were ignored: "pnpm.onlyBuiltDependencies".
Error: ERR_PNPM_IGNORED_BUILDS
  Ignored build scripts: esbuild@0.27.3, node-pty@1.1.0, nx@24.1.0, protobufjs@6.11.4, sharp@0.32.6
```

그래서 `pnpm install --frozen-lockfile`이 3초 만에 실패하고 그 뒤 검사가 하나도 안 돈다. CI는 `pnpm/action-setup`에 `version: 9`를 적어 pnpm 9로 돈다. 같은 명령을 `corepack pnpm@9.15.9 install --frozen-lockfile`로 돌리면 13초에 끝나고 nx와 protobufjs 빌드 스크립트를 건너뛴다는 경고만 남는다. CI와 같은 결과다.

고칠 길은 둘이다.

- `package.json`에 `"packageManager": "pnpm@9.x.y"`를 넣어 corepack이 CI와 같은 버전을 고르게 한다. 이때 `ci.yml`의 `pnpm/action-setup`에 적힌 `version: 9`와 어긋나지 않게 같이 맞춘다.
- 루트에 `setup.sh`를 두고 그 안에서 `corepack pnpm@9 install --frozen-lockfile`을 부른다. 팩토리 스킬은 클론 루트에 `setup.sh`가 있으면 먼저 돌린다. 다만 이 길은 라운드 안에서 에이전트가 `pnpm`을 부를 때마다 pnpm 12가 다시 잡히므로 첫 번째 길보다 약하다.

### lint가 `.tessl/`을 훑는다

`eslint.config.js`의 `ignores`에 `.tessl/`과 `.agents/`가 없다. 그래서 `pnpm gate`의 lint 단계가 팩토리 플러그인의 `.mjs` 스크립트를 브라우저 전역 기준으로 읽고 `'process' is not defined` 같은 `no-undef` 오류를 수십 개 낸다. 이 레포 코드와 무관한 실패지만 gate가 여기서 멈추므로 라운드마다 테스트까지 못 간다.

`ignores`에 `.tessl/`과 `.agents/`를 더하면 된다. 이번 라운드에서 `eslint . --quiet --ignore-pattern '.tessl/' --ignore-pattern '.agents/'`로 돌렸을 때 오류가 없었다.

다른 검사는 `.tessl/`을 안 건드린다. `format:check`는 globs가 `src`, `packages`, `tests`, `scripts`로 좁혀져 있고 vitest는 `TEST_ROOTS` 아래 `*.test.ts`만 잡으니 플러그인의 `*.test.mjs`가 섞이지 않는다.

## 확인한 것

pnpm 9로 설치한 뒤 gate 타깃을 하나씩 돌린 결과다.

| 단계 | 결과 | 걸린 시간 |
| --- | --- | --- |
| verify-gate-targets, typecheck, verify:skill-confusion, build(postbuild 검사 11개), format:check | 통과 | lint까지 합쳐 1분 8초 |
| lint | `.tessl/` 때문에 실패, 위 무시 패턴을 주면 통과 | 위에 포함 |
| test | 693개 파일 통과, 1개 건너뜀(테스트 13,070개 통과, 5개 건너뜀) | 3분 59초(test:plugin-install 포함) |
| test:plugin-install | 통과(파일 1개, 테스트 2개) | 위에 포함 |

두 가지를 고치면 런타임에서 `pnpm gate` 전체가 5분 남짓에 끝날 것으로 본다. 둘을 고친 상태로 끝까지 한 번에 돌려 보지는 않았다.

## 팩토리 규칙으로 적을 것

팩토리는 `.cloud-launch/instructions.md`로 팀 규칙을 넘긴다. 이번 라운드에서는 이 파일이 비어 있었다. 에이전트가 `CLAUDE.md`를 읽긴 하지만 팩토리 스킬의 기본값과 부딪치는 자리는 규칙으로 정해 두는 편이 낫다.

- 검사 명령: 고치는 중에는 `pnpm gate:fast`, PR을 열기 전에는 `pnpm gate`.
- PR 제목: 팩토리 스킬 기본값은 `<이슈 id>: <설명>`이고 `CLAUDE.md`는 `[티켓ID] 명사구`다. 둘 다 이슈 id를 담으므로 `CLAUDE.md` 꼴로 적어 둔다.
- 커밋에 넣지 않을 것: 위 표의 런타임 산출물, 특히 `AGENTS.md`와 `CLAUDE.md` 끝에 붙은 줄. `git add -A`나 `git commit -a`를 쓰면 함께 들어간다.
- 사용자에게 보이는 변경은 `changelog.d/` 조각을 더한다.
- `npm publish`를 비롯한 배포 명령은 부르지 않는다. `dist/`와 생성물은 직접 고치지 않고 `pnpm which-generated <경로>`로 원본을 찾는다.

## 정할 것

- 런타임 산출물을 어떻게 다룰지. `.gitignore`에 `.tessl/`, `.agents/skills/tessl__*`, `.claude/skills/tessl__*`를 넣으면 실수로 커밋할 길이 줄어든다. `AGENTS.md`와 `CLAUDE.md`에 붙는 줄은 무시 목록으로 못 막으니 규칙으로 막거나 그 줄을 미리 커밋해 두는 수밖에 없다.
- 이슈 담당자. TIE-5는 만든 사람이 Tessl 앱이고 담당자가 없어서 팩토리 기준의 주인이 Tessl 앱 자신이 된다. 에이전트가 질문을 남겼을 때 답할 사람이 있도록 사람을 담당자로 두는 것이 좋다.
