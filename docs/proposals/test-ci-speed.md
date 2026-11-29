# 테스트와 CI 속도 개선

## 배경

코드 한 줄을 고쳐도 확인을 받기까지 오래 걸린다. 로컬에서 `pnpm gate`를 돌리면 10분이 넘고 PR을 올리면 CI가 잡마다 13~15분씩 돈다. 레포가 커진 탓으로 보기 쉽지만 숫자를 보면 테스트를 한 줄로 세워 돌리는 설정과 느린 테스트 몇 개가 시간 대부분을 쓰고 있다.

### 지금 걸리는 시간

2026-11-28 main CI 실행(run 46198465338) 기준이다.

| 잡 | 걸린 시간 |
| --- | --- |
| ubuntu, Node 22 | 831s |
| ubuntu, Node 24 | 751s |
| macos, Node 22 | 936s |
| macos, Node 24 | 807s |

ubuntu, Node 24 잡을 단계별로 나누면 아래와 같다.

| 단계 | 걸린 시간 |
| --- | --- |
| 체크아웃, pnpm, Node 설정 | 8s |
| 의존성 설치 | 8s |
| 타입체크 | 14s |
| 린트 | 17s |
| 포맷 검사 | 18s |
| 빌드 (postbuild verify 포함) | 23s |
| 테스트 (`--coverage`) | 651s |
| 플러그인 설치 검증 | 8s |

테스트를 뺀 나머지는 다 합쳐도 1분 30초 정도다. 줄일 자리는 테스트 단계다.

### 테스트가 오래 걸리는 이유

**파일을 하나씩 돌린다.** `vitest.config.ts`에 `fileParallelism: false`가 있다. 첫 스캐폴드 커밋(8b92a689)에 들어간 뒤 한 번도 바뀌지 않았고 이유를 적은 곳도 없다. 그래서 480개 파일이 순서대로 돈다. vitest 요약에 찍힌 시간은 tests 461s, collect 75s다.

**느린 파일 몇 개가 절반을 쓴다.** 파일 480개 중 412개는 1초 안에 끝난다. 10초가 넘는 파일 10개가 합쳐서 249초를 쓰는데, 테스트 실행 시간 합(468s)의 53%다.

| 파일 | 시간 | 느린 이유 |
| --- | --- | --- |
| `unit/conductor/bot-handoff-recovery.test.ts` | 64s | 케이스 12개가 매번 tsx 하위 프로세스를 띄우고 `timers/promises`로 실제 시간을 기다린다 |
| `unit/peer/network.test.ts` | 30s | 훅 스크립트를 `spawnSync`로 실행한다 |
| `unit/harness-review/harness-refs-cli-contract.test.ts` | 30s | 호출마다 `npx tsx bin/gestalt.ts`를 띄우고 `git clone`을 한다 |
| `unit/review-loop/cli-contract.test.ts` | 25s | CLI 계약 테스트, 같은 패턴 |
| `unit/conductor/cli.test.ts` | 24s | CLI 계약 테스트, 같은 패턴 |
| `unit/agent-sync/cli.test.ts` | 21s | CLI 계약 테스트, 같은 패턴 |
| `unit/peer/detach.test.ts` | 17s | 하위 프로세스 |
| `unit/harness-review/approve-gate.test.ts` | 14s | |
| `unit/harness-review/collect.test.ts` | 12s | |
| `unit/plugin-cli.test.ts` | 12s | |

`npx tsx`는 띄울 때마다 1초 넘게 걸린다. CLI 계약 테스트는 케이스 수만큼 이 시간을 쓴다. 하위 프로세스를 쓰는 테스트 파일은 34개다.

### 같은 일을 여러 번 한다

- CI 잡 4개가 전부 `--coverage`로 테스트를 돈다. 커버리지 리포트를 올리는 건 ubuntu, Node 24 잡 하나뿐이다.
- 매트릭스 4칸이 같은 테스트 전체를 돈다. 매트릭스를 둔 이유는 better-sqlite3 네이티브 모듈이 아키텍처와 Node 버전마다 깨져서인데(`ci.yml` 주석), 그걸 잡는 데 테스트 480개가 다 필요하지는 않다.
- `pnpm gate`가 `verify:rules`, `verify:rule-overlap`, `verify:routing`, `verify:agents`를 돌린 뒤 `build`의 `postbuild`가 같은 넷을 또 돌린다.
- 로컬에서 고친 파일과 상관없는 테스트까지 전부 돈다.

## 목표

- PR CI가 끝나기까지 5분 안쪽으로 줄인다. 린트와 타입 에러는 1분 안에 알게 한다.
- 로컬에서 파일 하나를 고친 뒤 관련 테스트 결과를 1분 안에 받는다.
- 네이티브 모듈이 아키텍처마다 깨지는 사고는 지금처럼 PR에서 잡는다.
- 느린 테스트가 다시 쌓이면 바로 드러나게 한다.

## 설계

### 1. 테스트 파일 병렬 실행

`vitest.config.ts`를 아래처럼 바꾼다.

```ts
test: {
  pool: 'forks',
  fileParallelism: true,
  // ...
}
```

`threads` 대신 `forks`를 고르는 건 `process.chdir`을 쓰는 테스트 파일이 9개 있어서다. 워커 스레드에서는 `chdir`이 막히지만 forks는 프로세스마다 cwd를 따로 가진다.

막는 자리는 `tests/env-setup.ts`다. 지금은 `GESTALT_HOME`을 `.gestalt-test/home` 한 곳에 고정해 두고 모든 파일이 그 경로를 같이 쓴다. 파일이 동시에 돌면 레포 목록이나 프로필, 이벤트 DB를 서로 덮어쓴다. 워커마다 경로를 나눈다.

```ts
const poolId = process.env['VITEST_POOL_ID'] ?? '0';
const home = resolve('.gestalt-test', `home-${poolId}`);
```

워커 수만큼만 디렉토리가 생기므로 "정리할 자리가 흩어진다"는 기존 주석의 걱정은 그대로 해결된다. 테스트 DB는 이미 `randomUUID()` 경로를 쓰므로 손댈 필요가 없다.

`GESTALT_HOME` 말고도 공유 자원에 기대는 테스트가 있을 수 있다. 고정 포트를 여는 테스트, 레포 루트에 파일을 쓰는 테스트, 전역 git 설정을 바꾸는 테스트가 그렇다. 병렬로 몇 번 돌려서 흔들리는 파일을 찾은 뒤 바로 못 고치는 파일은 아래 2번의 순차 그룹으로 옮긴다.

GitHub 러너가 4코어라 11분이 3~4분대로 줄 것으로 본다. 돌려보기 전 추정이다.

### 2. 테스트 등급 나누기

vitest `projects`로 테스트를 둘로 나눈다.

| 프로젝트 | 대상 | 실행 방식 |
| --- | --- | --- |
| `unit` | 프로세스를 띄우지 않는 테스트 | 병렬 |
| `contract` | 하위 프로세스, `git clone`, 훅 스크립트를 실행하는 테스트 | 순차 또는 낮은 동시성 |

파일 이름에 `.contract.test.ts` 접미사를 붙여 나눈다. 디렉토리로 나누면 도메인 폴더 구조가 깨진다.

로컬 빠른 루프는 `unit`만 돌고 CI는 둘 다 돈다. 하위 프로세스를 많이 띄우는 테스트끼리 동시에 돌면 CPU를 다투다 시간 제한에 걸리기 쉬워서 `contract`는 동시성을 낮게 잡는다.

### 3. 느린 테스트 정리

상위 10개 파일을 하나씩 손본다. 파일마다 PR 하나로 낸다.

**CLI 계약 테스트.** 호출마다 `npx tsx bin/gestalt.ts`를 띄우는 대신 CLI 진입점이 쓰는 핸들러를 같은 프로세스에서 직접 부른다. 인자 파싱과 종료 코드, stdout 형식처럼 프로세스 경계에서만 보이는 동작은 케이스 한두 개만 하위 프로세스로 남긴다. 하위 프로세스가 꼭 필요하면 `npx tsx` 대신 `node --import tsx`로 띄워 npx 탐색 시간을 뺀다.

**bot-handoff-recovery.** 실제 시간을 기다리는 `delay`를 `vi.useFakeTimers`로 바꾼다. 하위 프로세스 안에서 기다리는 부분은 fake timer가 닿지 않으므로 대기 시간을 환경 변수로 받게 해서 테스트에서 줄인다.

**git clone을 하는 테스트.** 픽스처 레포를 `beforeAll`에서 한 번만 만들고 케이스마다 `git worktree add`나 디렉토리 복사로 나눠 쓴다.

### 4. 로컬 빠른 루프

`package.json`에 스크립트를 더한다.

| 스크립트 | 하는 일 |
| --- | --- |
| `test:related` | `vitest related --run <바뀐 파일>`. import 그래프로 바뀐 파일에 닿는 테스트만 돈다 |
| `gate:fast` | `tsc --noEmit --incremental`, `eslint --cache` (바뀐 파일), `prettier --check --cache` (바뀐 파일), `test:related` |
| `gate` | 지금처럼 전부. CI와 같다 |

바뀐 파일은 `git diff --name-only origin/main...HEAD`와 작업 트리 변경을 합쳐서 잡는다. 코드 그래프가 있으면 blast-radius의 `impactedFiles`를 넘길 수도 있다. 이 레포에서 영향 범위 분석이 실제로 맞는지 확인하는 데도 쓸 수 있다. CLAUDE.md 규칙대로 `rankedFiles`는 넘기지 않는다.

`vitest related`는 동적 import나 파일 시스템으로 읽는 자산(SKILL.md, AGENT.md)의 의존을 모른다. `plugin/` 아래 md만 바뀌면 관련 테스트가 안 잡히므로 그때는 `verify:*` 스크립트와 `tests/unit/skills/`, `tests/unit/agent/`를 함께 돈다.

`gate`에서 `postbuild`와 겹치는 verify 넷은 뺀다. `postbuild`가 빌드할 때마다 돌기 때문에 gate 앞에서 한 번 더 돌릴 이유가 없다.

### 5. CI 구조

`ci.yml`을 잡 셋으로 나눈다.

| 잡 | 언제 | 하는 일 |
| --- | --- | --- |
| `check` | PR, main push | 타입체크, 린트, 포맷 검사, 빌드, 플러그인 설치 검증. ubuntu, Node 24 하나 |
| `test` | PR, main push | 전체 테스트와 커버리지. ubuntu, Node 24 하나 |
| `native` | PR | 나머지 매트릭스 셋(ubuntu 22, macos 22, macos 24)에서 설치와 빌드, better-sqlite3를 여는 테스트 몇 개만 |
| `matrix-full` | main push, nightly | 지금처럼 매트릭스 4칸 전체 테스트. 커버리지 없음 |

`check`와 `test`가 동시에 돌기 때문에 린트 실패를 테스트가 끝날 때까지 기다리지 않는다. 커버리지는 `test` 잡에서만 켠다.

`native` 잡이 도는 테스트는 `tests/native/` 아래 따로 둔다. better-sqlite3를 열고 쓰고 닫는 것, 코드 그래프 DB를 여는 것, 이벤트 스토어를 여는 것 정도면 매트릭스를 둔 이유를 충분히 덮는다. main에서 `matrix-full`이 깨지면 PR 단계에서 놓친 것이므로 그 케이스를 `tests/native/`에 더한다.

워크플로 맨 위에 아래를 넣어 같은 브랜치에 연달아 푸시하면 앞 실행을 취소한다.

```yaml
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}
```

병렬화하고 나서도 `test` 잡이 5분을 넘으면 `--shard=1/2`, `--shard=2/2`로 잡을 나눈다. 지금은 넣지 않는다. 러너 하나의 코어를 다 쓰기 전에 잡을 쪼개면 설치 시간만 늘어난다.

`paths-ignore`로 문서만 바뀐 PR을 건너뛰는 건 하지 않는다. `plugin/` 아래 md는 배포 자산이고 verify 스크립트와 테스트가 그 내용을 검사한다. `docs/`만 바뀐 PR은 건너뛰어도 되지만 그런 PR이 많지 않아 얻는 게 적다.

### 6. 느린 테스트가 다시 쌓이지 않게

- `test` 잡이 끝나면 가장 느린 파일 10개를 잡 요약(`$GITHUB_STEP_SUMMARY`)에 찍는다. vitest JSON 리포터 결과를 짧은 스크립트로 정렬한다.
- `unit` 프로젝트 파일 하나가 5초를 넘으면 경고 주석(`::warning`)을 단다. 실패로 만들지는 않는다. 러너 상태에 따라 시간이 흔들려서 실패로 걸면 재시도만 늘어난다.
- 지금 상태를 아무도 몰랐던 게 문제였으므로 숫자를 매번 보이는 자리에 두는 게 목적이다.

## 진행 순서

| 순서 | 내용 | 크기 | 기대 효과 |
| --- | --- | --- | --- |
| 1 | `env-setup.ts` 워커별 홈, `pool: 'forks'`, `fileParallelism: true`. 흔들리는 파일은 순차 그룹으로 | 작음 | 테스트 11분 → 3~4분(추정) |
| 2 | CI 커버리지를 한 잡으로, `concurrency` 추가, `check`와 `test` 잡 분리 | 작음 | 린트 실패를 1분 안에 확인, 나머지 잡은 커버리지를 안 돌림 |
| 3 | `gate:fast`, `test:related`, gate의 verify 중복 제거 | 작음 | 로컬 확인 1분 안쪽 |
| 4 | `tests/native/`, 매트릭스를 `native`와 `matrix-full`로 분리 | 중간 | PR CI 러너 사용량 감소 |
| 5 | 느린 파일 상위 10개 정리, 파일마다 PR | 중간 | 테스트 실행 합에서 최대 249초 |
| 6 | `unit`과 `contract` 프로젝트 분리 | 중간 | 로컬 루프에서 하위 프로세스 테스트 제외 |
| 7 | 느린 파일 요약과 경고 | 작음 | 재발 방지 |

1~3은 설정 몇 줄이라 먼저 낸다. 1을 넣고 나서 실제 시간을 다시 재고 4 이후 순서를 정한다.

## 열린 질문

1. 병렬로 돌렸을 때 흔들리는 파일이 몇 개나 나올지 모른다. 많으면 1번 PR 안에서 다 고치지 말고 순차 그룹으로 옮긴 뒤 하나씩 뺀다.
2. `native` 잡의 테스트 범위를 어디까지 잡을지. better-sqlite3 말고 아키텍처를 타는 의존이 더 있는지 `pnpm why`로 네이티브 빌드가 있는 패키지를 확인해야 한다.
3. macos 러너를 PR에서 아예 빼고 nightly로만 돌릴지. 과거 darwin-arm64 사고(13.x)는 PR에서 잡았어야 하는 종류라 지금 설계는 `native` 잡에 macos를 남겨 둔다.
4. CLI 계약 테스트를 같은 프로세스 호출로 바꾸려면 `bin/gestalt.ts`가 `process.exit`을 직접 부르지 않고 종료 코드를 돌려주는 구조여야 한다. 지금 구조가 그런지는 확인하지 않았다.
5. 1단계에서 파일을 병렬로 돌리자 하위 프로세스를 띄우는 케이스가 순차보다 3배 넘게 느려져서 기본 타임아웃을 5초에서 20초로 올렸다. 이대로 두면 느린 테스트가 새로 들어와도 타임아웃에 안 걸린다. 5단계에서 느린 파일을 줄인 뒤 다시 낮출지 정해야 한다.
