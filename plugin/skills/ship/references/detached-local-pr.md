리베이스나 amend로 headSha가 HEAD 이력에서 빠진 PR은 공유 문서대로 `못 찾음`이고 공유 문서가 head가 뒤처졌을 수 있다고 짚는 PR만 여기서 다시 본다. 공유 문서의 알림 문구는 다시 부르라는 안내라 ship에서는 쓰지 않는다. 대신 PR마다 아래 순서로 판정한다. 브랜치 이름은 `git rev-parse --abbrev-ref HEAD`다. Phase 0이 detached HEAD를 막았으므로 늘 있다.

1. `headRef`가 지금 브랜치 이름과 같으면 이 브랜치의 PR이다. 후보로 남긴다.
2. `headRef`가 지금 레포에 있는 다른 브랜치 이름이면(`git show-ref --verify --quiet "refs/heads/<headRef>"`가 0) 그 브랜치의 PR이다. 말없이 뺀다.
3. `headRef`가 sha이거나 PR의 `headSha`가 다른 로컬 브랜치에 들어 있으면(`git branch --contains <sha>`에 지금 브랜치 말고 다른 브랜치가 나오면) 그 브랜치의 PR이다. 병렬 워커가 detached로 만든 PR이 대개 여기 걸린다. 말없이 뺀다.
4. 그 밖은 후보로 남긴다. `headRef`가 레포에 없는 브랜치 이름(이름을 바꾼 경우)이거나 비었거나 어느 브랜치에도 없는 sha인 경우다.

`headRef`와 `headSha`는 저장소에서 읽은 값이라 git 인자로 넘기기 전에 형식을 본다. sha는 `^[0-9a-f]{40}$`, 브랜치 이름은 `git check-ref-format --branch`가 받는 값만 쓴다. 안 맞으면 그 PR은 4번으로 보고 후보로 남긴다.

후보가 정해지면 아래처럼 간다.

| 후보 | 하는 일 |
| --- | --- |
| 없음 | 본문의 [새로 만들기](../SKILL.md#새로-만들기)대로 새로 만든다 |
| 1번으로 남은 PR 하나뿐 | 그 PR을 계속 쓴다. 본문의 `gestalt pr update`로 head를 지금 HEAD로 맞추고 `localPrId`로 쓴다. 멈추지 않고 `이력에서 떨어진 로컬 PR {id}의 head를 지금 HEAD로 맞춰 이어 써요` 한 줄을 알린다 |
| 4번으로 남은 PR이 있거나 후보가 둘 이상 | 자동으로 고르지 않는다. [크리티컬 멈춤](../SKILL.md#크리티컬-멈춤)이라 후보마다 id와 제목, 상태, `headRef`를 보이고 묻는다 |

묻는 선택지는 셋이다.

- **이 PR을 계속 쓴다** — 후보가 여럿이면 어느 PR인지 함께 고른다. 고른 PR의 head를 `gestalt pr update`로 맞추고 `localPrId`로 쓴다.
- **새로 만든다** — 옛 PR을 열린 채 두지 않는다. 보인 후보 가운데 이 브랜치 것이라고 고른 PR을 `gestalt pr close <id> --reason "ship이 새 PR로 대체"`로 닫고 본문의 [새로 만들기](../SKILL.md#새로-만들기)대로 새로 만든다. 새로 만드는 건 사용자가 이걸 골랐을 때뿐이다.
- **멈춘다** — [체크포인트](../SKILL.md#체크포인트)를 `--stopped blocked`로 저장하고 끝낸다.
