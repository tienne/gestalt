---
section: Added
---

- **AC 검사 명령을 믿을지 가르는 판정 모듈을 더했어요.** 명령 문자열과 레포 루트, 실행 시작 커밋을 받아 믿는 명령, 모르는 명령, 위험 패턴이 든 명령 가운데 하나로 판정해요(`packages/engine/src/execute/command-trust/`).
  - 믿는 명령은 로컬 승인 기록, `gestalt.json`, 패키지 스크립트, CI 워크플로우 `run` 줄, 레포 코드에서 모아요. 레포 출처는 작업 트리가 아니라 실행 시작 커밋에서 읽어요.
  - 자동으로 믿는 건 단어와 따옴표, `&&`, `||`, `;`, `|`만 쓴 단순한 명령이에요. 리다이렉트나 `$`, 글롭 같은 셸 문법이 들면 같은 문자열을 승인했을 때만 믿어요.
  - 믿는 명령 뒤에 단어가 더 붙으면 옵션이 하나도 없을 때만 믿어요. `"test": "vitest run"`이면 `pnpm test src/a.test.ts`는 통과하고 `pnpm test --run foo`는 승인을 받아요. 옵션까지 똑같이 레포에 적혀 있으면 통과해요. 뒤 단어까지 믿는 건 `eslint`, `jest`, `vitest run`처럼 파일이나 필터만 받는다고 확인한 명령과 본문이 그런 명령으로 끝나는 `package.json` 스크립트예요. 본문이 `node --test`나 `run` 없는 `vitest`로 끝나면 스크립트 이름이 `test`일 때만 뒤 단어를 믿어요. `run` 없는 `vitest`는 그중에서도 `/`나 `.`이 든 단어만 믿어요. Makefile 타깃과 justfile 레시피, `scripts/` 셸 파일을 비롯한 나머지는 똑같은 명령일 때만 믿어요. `make run PORT=1`처럼 자주 쓰는 명령은 `trustedCommands`에 끝까지 적으면 승인 없이 돌아요. `eslint --fix`처럼 옵션이 든 명령은 뒤 단어를 안 믿어요. 이름이 `test`인 스크립트는 예외라 본문이 `jest --coverage`처럼 앞에서 말한 명령에 옵션을 붙인 것이어도 뒤 단어를 믿어요. 레포 밖 경로나 `..`이 든 단어, `@`로 시작하는 단어, 글롭 문자, 중괄호, 괄호, 역슬래시가 든 단어가 붙으면 승인을 받아요.
  - curl, wget, ssh, 셸로 파이프, sudo, 레포 밖 `rm -rf`, `git push`, 홈 아래 쓰기는 목록에 올라 있더라도 승인 대상이고 승인은 같은 문자열에만 통해요.
  - 명령을 거절하면 거기 든 이름이 하나라도 있는 명령을 모두 막아요. 도구나 순서, 옵션, 패키지를 바꿔 불러도 막아요. `pnpm test e2e`를 거절하면 `pnpm e2e`도 막히는 것처럼 상관없는 명령까지 걸릴 수 있고 그 명령을 그대로 승인하면 풀려요. `make deploy`를 거절하면 타깃 없는 `make`와 타깃 앞에 옵션이 온 `make -C web lint`도 막히고 `bash scripts/x.sh "$ENV"`처럼 셸과 변수가 같이 든 명령을 거절하면 모든 명령에 사람 승인이 필요해요.
  - 승인과 거절은 `~/.gestalt/command-trust/records.json`에 레포 단위로 남아요. 이 파일이 깨졌거나 못 읽으면 아무 명령도 안 믿고 새 기록도 쓰지 않아요.
- **`gestalt.json`에 `trustedCommands`를 더했어요.** 사람 승인 없이 돌려도 되는 명령을 적는 자리예요.
- **`.env`에 적은 `GESTALT_HOME`과 `GESTALT_CONDUCTOR_STATE_DIR`, `GIT_`로 시작하는 변수는 무시해요.** 레포가 승인 기록이나 컨덕터 상태 저장소 위치, git 동작을 바꾸지 못하게 했어요. 셸에서 준 값은 그대로 써요. 컨덕터 상태 저장소 위치를 `.env`에 적어 뒀다면 셸 환경 변수나 `~/.gestalt/conductor.json`의 `stateDir`로 옮겨 주세요.
