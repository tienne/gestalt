**`ruleDocs`가 있으면 절차 문서의 절대 경로를 확정합니다.** 절차는 `rule-path-walk.md` 한 곳에 있고 3.5단계와 3.7단계 서브에이전트가 그 파일을 읽습니다. 이 스킬은 남의 레포에서 돌고 서브에이전트의 작업 디렉토리는 리뷰 대상 레포라 상대경로를 넘기면 풀리지 않습니다. 그러면 경로 따라가기가 아무 말 없이 꺼집니다. 그래서 메인이 절대 경로를 찾아 넘깁니다.

```bash
# 스킬 디렉토리는 review의 SKILL.md가 있는 디렉토리입니다(이 파일이 있는 references가 아닙니다). 스킬을 불러올 때 런타임이 알려 줍니다
for f in "<스킬 디렉토리>/../../role-agents/_shared/references/rule-path-walk.md" \
         "$CLAUDE_PLUGIN_ROOT/role-agents/_shared/references/rule-path-walk.md" \
         "$CLAUDE_PLUGIN_ROOT/plugin/role-agents/_shared/references/rule-path-walk.md" \
         "$(git rev-parse --show-toplevel)/plugin/role-agents/_shared/references/rule-path-walk.md"; do
  [ -f "$f" ] || continue
  echo "$(cd -P "$(dirname "$f")" && pwd -P)/rule-path-walk.md"
  break
done
```

`cd -P`는 빼지 않습니다. 플러그인 캐시로 부르면 스킬 디렉토리 경로에 루트 `skills` 심링크가 끼는데, zsh와 sh의 `cd`는 `..`을 글자 그대로 지워 없는 디렉토리로 갑니다. 그러면 `/rule-path-walk.md`처럼 없는 경로가 넘어가고 못 돌렸다는 안내도 안 나옵니다.

처음 찾은 경로 하나를 `절차 문서: <절대 경로>`로 3.5단계와 3.7단계에 넘깁니다. `$CLAUDE_PLUGIN_ROOT`를 두 번 보는 건 설치 모양이 달라서입니다. Claude 플러그인은 레포를 통째로 설치해서 이 파일이 `plugin/` 밑에 있습니다. `plugin/`만 복사하는 클라이언트는 플러그인 루트 바로 밑에 둡니다. 마지막 줄은 게슈탈트 레포 안에서 돌 때만 걸립니다.

**넷 다 없으면 경로 따라가기를 건너뜁니다.** `ruleDocs`는 있는데 절차 문서가 없는 채로 3.5단계와 3.7단계에 블록을 넘기지 않습니다. 대신 [결과 표시](../SKILL.md#결과-표시)에 못 돌렸다는 한 줄을 남깁니다. 조용히 빠지면 사용자는 규칙 문서를 따라가 봤다고 여깁니다.
