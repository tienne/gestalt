# changelog.d

PR마다 `CHANGELOG.md`를 직접 고치면 맨 위 항목에서 서로 충돌한다. 그래서 PR은 이 폴더에 조각 파일 하나를 더하고 릴리스 때 조립 명령이 조각을 새 버전 항목으로 합친다.

## 조각 형식

파일 하나가 `CHANGELOG.md` 목록 항목 하나 이상이다. 이름은 소문자, 숫자, 하이픈으로 짓고 `.md`로 끝낸다(`conductor-retry.md`).

```markdown
---
section: Added
---

- **조용히 삼키는 catch 검사를 더했어요(#275).** packages/conductor에서 오류를 흔적 없이 넘기는 자리를 세요.
  - 이어지는 줄과 하위 항목은 두 칸 들여 써요.
```

- 머리(`---` 사이)에는 `section` 하나만 둔다. 값은 `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security`, `검증 범위`, `남긴 것` 중 하나다.
- 본문은 `- `로 여는 목록 항목으로 쓴다. 제목(`#`)은 쓰지 않는다. 절은 `section`이 정한다.
- 한 PR이 여러 절에 걸리면 조각을 절마다 하나씩 만든다.

형식은 `pnpm verify:changelog`가 본다. build의 postbuild에 걸려 있어서 `pnpm gate`와 CI에서도 돈다.

## 릴리스 때 합치기

```bash
pnpm changelog:assemble 0.185.0            # 날짜는 오늘
pnpm changelog:assemble 0.185.0 --date 2026-12-10
```

조각을 절 순서(위 목록 순서)대로 묶어 `CHANGELOG.md` 맨 위 버전 항목 앞에 `## [0.185.0] - 날짜` 항목을 넣고 합친 조각 파일을 지운다. 같은 절 안에서는 파일 이름순이다. 같은 버전 항목이 이미 있거나 합칠 조각이 없으면 아무것도 안 바꾸고 실패한다.
