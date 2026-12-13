# 현재 브랜치의 로컬 PR 가리기

`pr`, `review`, `review-reply`, `ship`이 "이 브랜치의 안 끝난 로컬 PR"을 찾을 때 함께 쓴다. 찾은 다음에 무엇을 하는지(멈추고 묻기, 게시 대상으로 쓰기, head 맞추기)는 각 스킬 본문에 있다.

## 조회와 걸러내기

`gestalt pr list`에는 브랜치 필터가 없다. `--status`만 받는다. `headRef`도 못 믿는다 — 워크트리에서 detached로 만든 PR은 거기에 브랜치 이름이 아니라 sha가 들어간다. 그래서 목록을 통째로 받아 이름이 아니라 커밋으로 가른다.

```bash
gestalt pr --json list
git merge-base --is-ancestor <PR의 headSha> HEAD   # 종료 코드 0이면 내 브랜치의 PR
```

`--json`은 `gestalt pr`의 옵션이라 서브커맨드 앞에 둔다(`gestalt pr --help`).

`status`가 `open`이거나 `changes_requested`인 PR만 본다. 둘 다 아직 안 끝난 상태다. 그중 `headSha`가 지금 HEAD 이력에 있는 것이 현재 브랜치의 로컬 PR이다.

**이 걸러내기가 다중 워커에서 필요하다.** 워크트리 여럿이 `.gestalt/reviews.db` 하나를 공유하므로 남이 올린 PR도 목록에 뜬다. 그 커밋은 내 이력에 없으므로 여기서 떨어진다. 남의 PR 때문에 멈춰 세우지 않는다.

## 리베이스나 amend 뒤

리베이스나 amend를 하면 내 PR도 떨어진다. 옛 `headSha`가 HEAD 이력에서 빠지기 때문이다. 그대로 두면 안 끝난 로컬 PR이 있는데 없다고 판정한다. 그래서 떨어진 PR을 버리기 전에 한 번 더 본다.

```bash
# 안 끝난 PR 중 ancestor가 아닌 것에서 아래 둘 중 하나가 맞으면 head만 뒤처진 내 PR일 수 있다
#   headRef == 지금 브랜치 이름   (git rev-parse --abbrev-ref HEAD)
#   author  == 지금 GESTALT_ACTOR
```

**이걸 자동으로 대상에 넣지 않는다.** 커밋이 이력에 없다는 사실은 그대로이고 `headRef`도 `author`도 정황일 뿐이다. 판정은 `못 찾음`으로 두되 **말없이 버리지 않고 알린다.**

```
head가 뒤처진 로컬 PR이 있을 수 있어요 — {id} {title} ({status}).
리베이스나 amend를 했으면 `gestalt pr update {id} --head $(git rev-parse HEAD)`로 head를 맞춘 뒤 다시 불러주세요.
```

로컬 PR id를 입력으로 받는 스킬(`review`, `review-reply`)은 끝에 "그 PR이 맞으면 id를 바로 주셔도 돼요."를 붙인다. id를 직접 주면 그 스킬의 명시 지정 수단이 브랜치를 안 따지고 잡기 때문이다.

## 조회는 한 번만

한 번 받은 목록을 그 스킬 안에서 다시 쓴다. 같은 질문을 CLI에 두 번 묻지 않는다.
