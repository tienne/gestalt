#!/usr/bin/env bash
# Claude Code plugin hook: 컨덕터 세션이 파일 편집 도구로 코드를 고치려 하면 거절한다
# (hooks/hooks.json, PreToolUse matcher Edit|Write|MultiEdit|NotebookEdit).
#
#   conductor-write-guard-hook.sh    PreToolUse: 등록된 컨덕터 세션이 허용 자리 밖의 파일을 고치려 하면
#                                    permissionDecision deny와 주문으로 넣는 방법을 낸다
#
# 실수를 막는 장치이지 보안 경계가 아니다. Bash로 고치는 건 안 본다. 플러그인이 깔린 모든 세션의 편집마다
# 걸리므로 Node를 띄우지 않고 등록 안 된 세션은 아무것도 안 내고 끝난다. 아래 분기는 전부 exit 0으로 끝낸다.
#
# 통과시키는 세션: 등록 안 된 세션, 인계를 마쳤거나(handoff.json) 다른 세션이 넘겨받은(superseded.json) 세션,
#   `gestalt conductor allow-edits`로 풀어 둔(edits-allowed) 세션, 서브에이전트(입력에 agent_id가 있다)
# 끄기: GESTALT_CONDUCTOR_WRITE_GUARD=0이나 ~/.gestalt/conductor.json의 "writeGuard": false. 환경변수가 우선한다
#
# 의존성: bash 3.2+, cat. jq는 안 쓴다. 상태 저장소 찾기는 scripts/lib/conductor-state.sh, 입력 읽기는
# scripts/lib/hook-common.sh와 같이 쓴다.
set -u

FORCED=0
SWITCH="${GESTALT_CONDUCTOR_WRITE_GUARD:-}"
case "${SWITCH//[[:space:]]/}" in
  0 | [Ff][Aa][Ll][Ss][Ee]) exit 0 ;;
  1 | [Tt][Rr][Uu][Ee]) FORCED=1 ;;
esac

HOOK_DIR="${BASH_SOURCE[0]%/*}"
[[ "$HOOK_DIR" == "${BASH_SOURCE[0]}" ]] && HOOK_DIR=.
# shellcheck source=lib/conductor-state.sh
. "$HOOK_DIR/lib/conductor-state.sh" 2>/dev/null || exit 0
conductor_sessions || exit 0
# shellcheck source=lib/hook-common.sh
. "$HOOK_DIR/lib/hook-common.sh" 2>/dev/null || exit 0
hook_read_input || exit 0
hook_session_id "$INPUT" || exit 0

DIR="$SESSIONS/$SID"
[[ -d "$DIR" && ! -L "$DIR" ]] || exit 0
[[ -e "$DIR/handoff.json" || -e "$DIR/superseded.json" || -e "$DIR/edits-allowed" ]] && exit 0

# 중간에 끊긴 입력은 무엇을 고치려는지 믿을 수 없어서 통과시킨다
CLOSED_RE='^[[:space:]]*\{.*\}[[:space:]]*$'
[[ "$INPUT" =~ $CLOSED_RE ]] || exit 0

# 문자열 값 안의 따옴표는 \"로 들어오므로 파일 내용에 적힌 "agent_id":는 여기 안 걸린다
AGENT_RE='"agent_id"[[:space:]]*:[[:space:]]*"[^"]'
[[ "$INPUT" =~ $AGENT_RE ]] && exit 0
TOOL_RE='"tool_name"[[:space:]]*:[[:space:]]*"(Edit|Write|MultiEdit|NotebookEdit)"'
[[ "$INPUT" =~ $TOOL_RE ]] || exit 0

if [[ "$FORCED" == 0 ]]; then
  # GESTALT_CONDUCTOR_STATE_DIR를 쓰면 conductor_sessions가 이 파일을 안 읽는다
  [[ -z "$CONDUCTOR_CONF" && -n "$GHOME" && -f "$GHOME/conductor.json" ]] &&
    CONDUCTOR_CONF="$(cat "$GHOME/conductor.json" 2>/dev/null)"
  OFF_RE='"writeGuard"[[:space:]]*:[[:space:]]*false'
  [[ "$CONDUCTOR_CONF" =~ $OFF_RE ]] && exit 0
fi

CLAUDE_DIRS=()
[[ "${CLAUDE_CONFIG_DIR:-}" == /* ]] && CLAUDE_DIRS+=("$CLAUDE_CONFIG_DIR")
[[ "${HOME:-}" == /* ]] && CLAUDE_DIRS+=("$HOME/.claude")

# real_dir <절대경로 폴더>
#   심링크를 푼 자리를 REAL에 넣는다. 아직 없는 폴더는 있는 조상까지만 풀고 나머지를 붙인다.
real_dir() {
  local dir="$1" tail=""
  while [[ ! -d "${dir:-/}" ]]; do
    [[ -e "$dir" || -L "$dir" ]] && return 1
    tail="/${dir##*/}$tail"
    dir="${dir%/*}"
  done
  cd -P -- "${dir:-/}" 2>/dev/null || return 1
  REAL="${PWD%/}$tail"
}

ROOTS=(/tmp)
add_root() {
  [[ "$1" == /*[!/]* ]] || return 0
  if [[ -d "$1" ]]; then
    ROOTS+=("$1")
  elif real_dir "$1"; then
    # 아직 없는 폴더는 -ef로 못 견주므로 푼 경로를 문자열로 견준다
    ROOTS+=("$REAL")
  fi
}
# 메모리 폴더나 계획 폴더 자체가 심링크면 가리키는 자리를 더한다. 레포 안을 가리키면 레포 파일이 열리므로 안 더한다
add_link_target() {
  local dir
  real_dir "$1" || return 0
  dir="$REAL"
  while [[ -n "$dir" ]]; do
    [[ -e "$dir/.git" ]] && return 0
    dir="${dir%/*}"
  done
  add_root "$REAL"
}
add_root "$GHOME"
add_root "$STATE"
add_root "${TMPDIR:-}"
add_root "${CLAUDE_CODE_TMPDIR:-}"
add_root "${ORCA_CHAT_SCRATCH_DIR:-}"
[[ -n "${CLAUDE_JOB_DIR:-}" ]] && add_root "$CLAUDE_JOB_DIR/tmp"
SCRATCH_RE='"scratchpad_dir"[[:space:]]*:[[:space:]]*"(/[^"\\]*)"'
[[ "$INPUT" =~ $SCRATCH_RE ]] && add_root "${BASH_REMATCH[1]}"
MEMORY_RE='"autoMemoryDirectory"[[:space:]]*:[[:space:]]*"(~?/[^"\\]*)"'
for D in ${CLAUDE_DIRS[@]+"${CLAUDE_DIRS[@]}"}; do
  # plan 모드의 계획 파일 자리
  if [[ -L "$D/plans" ]]; then add_link_target "$D/plans"; else add_root "$D/plans"; fi
  [[ -f "$D/settings.json" ]] || continue
  [[ "$(cat "$D/settings.json" 2>/dev/null)" =~ $MEMORY_RE ]] || continue
  MEMORY="${BASH_REMATCH[1]}"
  [[ "$MEMORY" == "~"* ]] && MEMORY="${HOME:-}${MEMORY#\~}"
  # 끝에 /나 /.가 남으면 심링크여도 -L이 거짓이다
  while [[ "$MEMORY" == */ || "$MEMORY" == */. ]]; do MEMORY="${MEMORY%/*}"; done
  if [[ -L "$MEMORY" ]]; then add_link_target "$MEMORY"; else add_root "$MEMORY"; fi
done

# Claude 자동 메모리 <설정 디렉토리>/projects/<프로젝트>/memory. 워크트리 세션은 메인 레포 이름의
# 폴더를 쓰므로 프로젝트 이름은 안 따진다
is_memory_dir() {
  local d
  [[ "${1##*/}" == memory ]] || return 1
  for d in ${CLAUDE_DIRS[@]+"${CLAUDE_DIRS[@]}"}; do
    [[ "${1%/*/*}" -ef "$d/projects" ]] && return 0
  done
  return 1
}

# allowed <절대경로>
#   심링크를 푼 실제 자리에서 위로 올라가며 허용 자리를 만나면 0을 돌려준다. 그 전에 .git을 만나면
#   허용 폴더 안에 둔 레포 체크아웃(<상태 저장소>/worktrees, 임시 폴더의 클론)이라 1을 돌려준다.
allowed() {
  local dir="${1%/*}" root
  case "$1" in */ | */.. | */../*) return 1 ;; esac
  # 파일 자체가 심링크면 고쳐지는 건 링크가 가리키는 파일이다
  [[ -L "$1" ]] && return 1
  while [[ -n "$dir" ]]; do
    [[ -L "$dir" ]] && is_memory_dir "$dir" && add_link_target "$dir"
    dir="${dir%/*}"
  done
  real_dir "${1%/*}" || return 1
  dir="$REAL"
  while [[ -n "$dir" ]]; do
    for root in "${ROOTS[@]}"; do
      [[ "$dir" -ef "$root" || "$dir" == "${root%/}" ]] && return 0
    done
    is_memory_dir "$dir" && return 0
    [[ -e "$dir/.git" ]] && return 1
    dir="${dir%/*}"
  done
  return 1
}

# 이스케이프가 든 경로는 셸에서 풀지 않는다. 등록된 컨덕터인 건 이미 확인했고 컨덕터가 쓰는 자리에는
# 그런 경로가 없으므로 경로를 못 읽으면 거절한다. 잘못 거절해도 문구에 푸는 방법이 있다
PATH_RE='"(file_path|notebook_path)"[[:space:]]*:[[:space:]]*"(/[^"\\]*)"'
[[ "$INPUT" =~ $PATH_RE ]] && allowed "${BASH_REMATCH[2]}" && exit 0

REASON='이 세션은 gestalt 컨덕터 세션이라 파일을 직접 고치지 않아요. 코드 수정은 워커가 맡아요. gestalt conductor order add --repo <owner/name> --title <제목> --description-file <파일>로 주문을 넣어 주세요. 주문 설명 파일은 임시 폴더나 ~/.gestalt 아래에 쓰면 안 막혀요. 사용자가 이 세션에서 직접 고치라고 말했을 때만 gestalt conductor allow-edits로 풀 수 있어요. 사용자 말 없이 스스로 풀거나 Bash나 Agent 서브에이전트로 대신 고치지 마세요.'
printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%s"}}\n' "$REASON"
exit 0
