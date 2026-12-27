**대상 head 떼어 내기.** 셸이 있는 리뷰어는 `git show <headSha>:<경로>`로 head를 읽지만 spec-alignment-reviewer는 그 길이 없습니다. 그래서 이 리뷰어를 띄울 때만 메인이 파도 전에 head를 detached 워크트리로 떼어 내고 그 경로를 코드 위치로 넘깁니다. 로컬 PR도 1.1단계 path를 넘기지 않고 같은 길을 탑니다. 브랜치나 범위, 커밋 리뷰(`prTarget`이 `none`)도 같습니다. 워킹 트리가 리뷰 대상 head라는 보장이 없어서입니다.

```bash
specTmp="$(cd "$(git rev-parse --git-common-dir)" && pwd -P)/gestalt-review/<경로 칸>/spec-head-$$"
echo "$specTmp"
git worktree prune
# GitHub PR일 때만 돕니다. 로컬 PR과 브랜치, 범위, 커밋 리뷰는 커밋이 이미 레포에 있습니다
git cat-file -e "<headSha>^{commit}" || git fetch -- <baseRemote> "pull/<번호>/head"
# headSha는 3.7단계 입력 준비 4번 표의 값입니다. GitHub PR은 headRefOid와 같습니다
git worktree add --detach "$specTmp" <headSha> \
  && find "$specTmp" -type l -delete \
  && [ -z "$(find "$specTmp" -type l -print -quit)" ] \
  || { git worktree remove --force "$specTmp"; echo SPEC_HEAD_FAILED; }
```

`<경로 칸>`은 `prTarget`으로 정합니다. `github`는 PR 번호이고 `^[0-9]+$`에 맞아야 합니다. `local`은 로컬 PR id이고 `^[0-9a-f]{8}$`에 맞아야 합니다. `none`은 `head-<headSha 앞 12자>`를 씁니다. 브랜치 이름이나 범위 문자열은 경로에 넣지 않습니다. 치환하기 전에 `<headSha>`는 `^[0-9a-f]{40}$`, `<번호>`는 `^[0-9]+$`에 맞는지 봅니다. `baseRemote`를 URL로 채울 때 쓰는 owner와 repo도 각각 `^[A-Za-z0-9._-]+$`에 맞는지 봅니다. 하나라도 안 맞으면 워크트리를 만들지 않고 아래 폴백으로 갑니다.

위 블록은 한 호출로 돌립니다. 셸 상태가 다음 호출에 안 남는 런타임에서 나눠 돌리면 `$specTmp`가 빈 채로 `find`가 돌고 링크가 남은 워크트리가 리뷰어에게 넘어갑니다. 정리는 파도가 끝난 뒤 따로 부릅니다.

```bash
# 파도 결과와 상관없이 4단계 전에 반드시. 경로는 위에서 echo한 절대 경로를 그대로 씁니다
git worktree remove --force "<echo한 절대 경로>"
```

경로를 실행마다 나누는 건 같은 PR을 두 세션이 동시에 리뷰해도 서로의 워크트리를 덮지 않게 하려는 것입니다. 셸 상태가 다음 호출에 안 남는 런타임이 있어 정리할 때는 변수 대신 echo로 받아 둔 절대 경로를 씁니다. 리뷰어가 실패하거나 파도가 중간에 끊겨도 `remove --force`는 4단계로 넘어가기 전에 돕니다. 메인 세션이 그 전에 죽으면 `spec-head-*`가 남습니다. 그래서 떼어 내기 직전에 `git worktree list --porcelain`에서 `<common-dir>/gestalt-review/*/spec-head-*` 경로만 골라 24시간이 지난 것을 지웁니다. `git worktree list`는 심링크를 푼 실경로를 내므로 `common`과 `specTmp`도 `pwd -P`로 실경로를 씁니다. `pwd`로 두면 심링크 아래 레포에서 경로가 하나도 안 맞아 아무것도 안 지웁니다.

```bash
common="$(cd "$(git rev-parse --git-common-dir)" && pwd -P)"
git worktree list --porcelain | sed -n 's/^worktree //p' \
  | while read -r p; do
      case "$p" in "$common"/gestalt-review/*/spec-head-*) ;; *) continue ;; esac
      [ -n "$(find "$p" -maxdepth 0 -mmin +1440)" ] && git worktree remove --force "$p"
    done
```

24시간이 안 된 것은 다른 세션이 쓰는 중일 수 있어 두고 리포트의 후속 작업 절에 경로를 한 줄 알립니다. 이 패턴 밖 경로는 건드리지 않습니다.

심볼릭 링크는 `worktree add` 직후 지웁니다. PR이 레포 밖 파일을 가리키는 링크를 넣으면 Read 도구가 그 링크를 따라가 작성자가 고른 파일을 읽습니다. 지우는 건 이 임시 워크트리의 링크뿐이고 1.1단계 체크아웃의 링크는 건드리지 않습니다.

치환 값이 형식에 안 맞거나 fetch나 `worktree add`, 링크 삭제와 남은 링크 확인 가운데 하나라도 실패하면(`SPEC_HEAD_FAILED`가 찍히면) 코드 위치 줄을 빼고 본문 3단계 틀의 "대상 head 코드 없음" 문장을 싣습니다. 셸이 있는 리뷰어는 이 경로를 받지 않습니다.
