---
section: Added
---

- **AC 검사 명령을 믿을지 가르는 판정 모듈을 더했어요.** 명령 문자열과 레포 루트, 실행 시작 커밋을 받아 믿는 명령, 모르는 명령, 위험 패턴이 든 명령 가운데 하나로 판정해요(`packages/engine/src/execute/command-trust/`). 평가 흐름에는 아직 잇지 않았어요.
  - 믿는 명령은 로컬 승인 기록, `gestalt.json`, 패키지 스크립트, CI 워크플로우 `run` 줄, 레포 코드(문서 셸 코드 블록, `scripts/*.sh`, Makefile과 Dockerfile과 justfile, 소스의 `execSync` 문자열)에서 모아요. 레포 출처는 작업 트리가 아니라 실행 시작 커밋에서 읽고 목록은 캐시하지 않아요.
  - 이어 붙인 명령은 조각마다 판정하고 항목 토큰열로 시작하는 명령도 믿어요. curl, wget, ssh, 셸로 파이프, sudo, 레포 밖 `rm -rf`, `git push`, 홈 아래 쓰기는 목록에 있어도 승인 대상이에요.
  - 승인과 거절 기록은 `~/.gestalt/command-trust/records.json`에 레포 단위로 남아요. 같은 레포의 워크트리끼리 기록을 같이 보고 위험 명령 승인은 같은 문자열에만 통해요.
- **`gestalt.json`에 `trustedCommands`를 더했어요.** 사람 승인 없이 돌려도 되는 명령을 적는 자리예요.
