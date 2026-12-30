#!/usr/bin/env bash
# PreToolUse 훅: 컨덕터가 파일 편집 도구로 코드를 고치려 하면 거절한다. 컨덕터는 `gestalt conductor tick`이
# 등록한 Claude Code 세션과 `gestalt conductor bot bind`로 운영권을 받은 Orca 봇의 채팅이다.
#
#   Claude Code    hooks/hooks.json, matcher Edit|Write|MultiEdit|NotebookEdit
#   Codex          같은 폴더의 codex-hooks.json, matcher ^apply_patch$. 이 폴더가 gestalt-write-guard 플러그인이다
#
# Codex는 이 폴더의 내용이 바뀔 때마다 훅 승인을 다시 받는다. 그래서 차단에 필요한 파일만 둔다. 고치면
# .codex-plugin/plugin.json의 버전을 올린다(verify:write-guard가 검사한다).
#
# 실수를 막는 장치이지 보안 경계가 아니다. 셸로 고치는 건 안 본다. 플러그인이 깔린 모든 세션의 편집마다
# 걸리므로 Node를 띄우지 않고 컨덕터가 아니면 아무것도 안 내고 끝난다. 아래 분기는 전부 exit 0으로 끝낸다.
#
# 통과시키는 자리: 등록 안 된 세션과 채팅, 인계를 마쳤거나(handoff.json) 다른 세션이 넘겨받은(superseded.json)
#   세션, `gestalt conductor allow-edits`로 풀어 둔 세션(edits-allowed)과 봇 채팅(bot-edits-allowed),
#   서브에이전트(입력에 agent_id가 있다), 봇이 셸로 따로 띄운 codex와 claude
# 끄기: GESTALT_CONDUCTOR_WRITE_GUARD=0이나 ~/.gestalt/conductor.json의 "writeGuard": false. 환경변수가 우선한다
#
# 의존성: bash 3.2+, cat, 봇 채팅의 패치를 읽을 때만 sed와 grep. jq는 안 쓴다.
set -u

FORCED=0
SWITCH="${GESTALT_CONDUCTOR_WRITE_GUARD:-}"
case "${SWITCH//[[:space:]]/}" in
  0 | [Ff][Aa][Ll][Ss][Ee]) exit 0 ;;
  1 | [Tt][Rr][Uu][Ee]) FORCED=1 ;;
esac

HOOK_DIR="${BASH_SOURCE[0]%/*}"
[[ "$HOOK_DIR" == "${BASH_SOURCE[0]}" ]] && HOOK_DIR=.
# shellcheck source=conductor-state.sh
. "$HOOK_DIR/conductor-state.sh" 2>/dev/null || exit 0
conductor_state || exit 0

# 중간에 끊긴 JSON은 무엇이 빠졌는지 몰라서 안 믿는다
CLOSED_RE='^[[:space:]]*\{.*\}[[:space:]]*$'

# guarded_bot_chat
#   이 채팅이 지금 운영권을 가졌고 allow-edits로 안 풀었으면 0을 돌려준다. retired와 handoffs에도 채팅 id가
#   있으므로 active 객체만 떼어 그 안의 chatId를 본다. 문자열 값 안의 따옴표는 \"라서 봇 이름에 뭐가 있어도 안 걸린다.
guarded_bot_chat() {
  local chat="${ORCA_AGENT_SESSION_ID:-}" owner released=""
  local active_re='"active"[[:space:]]*:[[:space:]]*(\{([^{}"]|"([^"\]|\\.)*")*\})'
  local chat_re='"chatId"[[:space:]]*:[[:space:]]*"([A-Za-z0-9_-]+)"'
  local bot_re='"botId"[[:space:]]*:[[:space:]]*"([A-Za-z0-9_-]+)"'
  [[ -n "$chat" && -f "$STATE/bot-owner.json" ]] || return 1
  owner="$(cat "$STATE/bot-owner.json" 2>/dev/null)"
  [[ "$owner" =~ $CLOSED_RE && "$owner" =~ $active_re ]] || return 1
  owner="${BASH_REMATCH[1]}"
  [[ "$owner" =~ $chat_re && "${BASH_REMATCH[1]}" == "$chat" ]] || return 1
  [[ "$owner" =~ $bot_re ]] && BOT_ID="${BASH_REMATCH[1]}"
  # 채팅 id를 적어 두므로 운영권이 넘어가면 옛 표시로는 안 풀린다
  [[ -f "$STATE/bot-edits-allowed" ]] && IFS= read -r released <"$STATE/bot-edits-allowed"
  [[ "$released" != "$chat" ]]
}
BOT=0 BOT_ID=""
guarded_bot_chat && BOT=1
# 컨덕터를 한 번도 안 돌린 사용자는 stdin도 안 읽고 끝난다
[[ "$BOT" == 1 || (-d "$SESSIONS" && ! -L "$SESSIONS") ]] || exit 0

[[ -t 0 ]] && exit 0
# read 내장은 파이프에서 한 바이트씩 읽어 큰 입력에서 cat보다 몇 배 느리다
INPUT="$(cat)"
SID_RE='"session_id"[[:space:]]*:[[:space:]]*"([A-Za-z0-9][A-Za-z0-9_-]{0,127})"'
[[ "$INPUT" =~ $SID_RE ]] || exit 0
SID="${BASH_REMATCH[1]}"

DIR="$SESSIONS/$SID"
SESSION=0
[[ -d "$DIR" && ! -L "$DIR" && ! -e "$DIR/handoff.json" && ! -e "$DIR/superseded.json" && ! -e "$DIR/edits-allowed" ]] &&
  SESSION=1
[[ "$SESSION" == 1 || "$BOT" == 1 ]] || exit 0
[[ "$INPUT" =~ $CLOSED_RE ]] || exit 0

# 문자열 값 안의 따옴표는 \"로 들어오므로 파일 내용에 적힌 "agent_id":는 여기 안 걸린다
AGENT_RE='"agent_id"[[:space:]]*:[[:space:]]*"[^"]'
[[ "$INPUT" =~ $AGENT_RE ]] && exit 0
TOOL_RE='"tool_name"[[:space:]]*:[[:space:]]*"(Edit|Write|MultiEdit|NotebookEdit|apply_patch)"'
[[ "$INPUT" =~ $TOOL_RE ]] || exit 0
TOOL="${BASH_REMATCH[1]}"

# 봇이 셸로 따로 띄운 에이전트도 ORCA_AGENT_SESSION_ID를 물려받는다. 그쪽 훅에는 띄운 에이전트가 셸에 넣어 준
# 변수가 남고 봇 본인의 훅에는 없다. Claude는 훅의 CLAUDE_CODE_SESSION_ID를 자기 것으로 덮어써서 id로는 못 가른다
if [[ "$BOT" == 1 ]]; then
  if [[ "$TOOL" == apply_patch ]]; then
    [[ -n "${CLAUDECODE:-}" || "${CODEX_THREAD_ID:-$SID}" != "$SID" ]] && BOT=0
  else
    [[ -n "${CLAUDE_CODE_EXECPATH:-}" || -n "${CODEX_THREAD_ID:-}" ]] && BOT=0
  fi
fi
[[ "$SESSION" == 1 || "$BOT" == 1 ]] || exit 0

if [[ "$FORCED" == 0 ]]; then
  # GESTALT_CONDUCTOR_STATE_DIR를 쓰면 conductor_state가 이 파일을 안 읽는다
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

# top_id_is <json> <id>
#   맨 바깥 객체의 "id"가 이 값이면 0을 돌려준다. bot.json은 members 안에도 id가 있어 괄호 깊이를 센다.
top_id_is() {
  local json="$1" gap str opens closes key="" depth=0
  json="${json//\\\\/}"
  json="${json//\\\"/}"
  while [[ "$json" == *'"'*'"'* ]]; do
    gap="${json%%\"*}" json="${json#*\"}"
    str="${json%%\"*}" json="${json#*\"}"
    opens="${gap//[^\{\[]/}" closes="${gap//[^\}\]]/}"
    depth=$((depth + ${#opens} - ${#closes}))
    if [[ "$depth" == 1 && "$key" == id && "${gap//[[:space:]]/}" == : ]]; then
      [[ "$str" == "$2" ]]
      return
    fi
    key=""
    [[ "$depth" == 1 ]] && key="$str"
  done
  return 1
}

# find_bot_home
#   봇의 기억과 보고서가 있는 ~/.orca/bots/<폴더>를 BOT_HOME에 넣는다. 폴더 이름은 봇 id가 아니라서 bot.json을
#   읽는다. 맞는 폴더가 없거나 둘 이상이면 1을 돌려준다.
find_bot_home() {
  local file json
  BOT_HOME=""
  [[ -n "$BOT_ID" && "${HOME:-}" == /* ]] || return 1
  for file in "$HOME"/.orca/bots/*/bot.json; do
    [[ -f "$file" && ! -L "${file%/*}" ]] || continue
    json=""
    IFS= read -r -d '' json <"$file"
    [[ "$json" == *"\"$BOT_ID\""* && "$json" =~ $CLOSED_RE ]] || continue
    top_id_is "$json" "$BOT_ID" || continue
    [[ -z "$BOT_HOME" ]] || return 1
    BOT_HOME="${file%/*}"
  done
  [[ -n "$BOT_HOME" ]]
}

add_root "$GHOME"
add_root "$STATE"
[[ "$BOT" == 1 ]] && find_bot_home && add_root "$BOT_HOME"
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

# patch_headers
#   Codex 패치에서 파일 헤더로 보이는 줄만 한 줄씩 낸다. JSON 문자열의 이스케이프를 풀되 역슬래시와 따옴표는
#   \002로 바꿔 못 읽는 글자로 표시한다. 큰 패치에서 bash의 치환은 느려서 sed를 쓴다. Codex가 유니코드 공백도
#   떼므로 앞에 ASCII 글자가 없으면 다 낸다.
patch_headers() {
  local tab=$'\t' bad=$'\002'
  printf '%s\n' "$INPUT" | LC_ALL=C sed -n '
    s/\\\\/'"$bad"'/g
    s/\\"/'"$bad"'/g
    /"command"[[:space:]]*:/!d
    s/.*"command"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/
    s/\\t/'"$tab"'/g
    s/\\[rf]/ /g
    s/\\u000b/ /g
    s/\\u[0-9a-fA-F]\{4\}/'"$bad"'/g
    s/\\n/\
/g
    p' | LC_ALL=C grep -aE '^[^!-~]*\*\*\* ((Add|Delete|Update) File|Move to): '
}

# patch_allowed
#   패치가 건드리는 파일이 모두 허용 자리면 0을 돌려준다. 이름을 바꾸면 도착 경로도 본다.
#   Codex는 Update File 안에서만 앞에 공백이 있는 줄을 본문으로 읽고 다른 자리에서는 앞 공백을 떼고 헤더로 읽는다
patch_allowed() {
  local line path cwd="" in_update=0 seen=0
  local cwd_re='"cwd"[[:space:]]*:[[:space:]]*"(/[^"\]*)"'
  local remote_re='"tool_target_is_remote"[[:space:]]*:[[:space:]]*true'
  local header_re='^\*\*\* (Add File|Delete File|Update File|Move to): (.*)$'
  # 다른 기기의 파일은 이 기기의 허용 자리와 견줄 수 없다
  [[ "$INPUT" =~ $remote_re ]] && return 1
  [[ "$INPUT" =~ $cwd_re ]] && cwd="${BASH_REMATCH[1]}"
  while IFS= read -r line; do
    [[ "$in_update" == 0 ]] && line="${line#"${line%%[![:space:]]*}"}"
    if ! [[ "$line" =~ $header_re ]]; then
      [[ "$in_update" == 1 ]] && continue
      return 1
    fi
    path="${BASH_REMATCH[2]}"
    case "${BASH_REMATCH[1]}" in
      "Update File") in_update=1 ;;
      "Add File" | "Delete File") in_update=0 ;;
    esac
    path="${path%"${path##*[![:space:]]}"}"
    [[ -n "$path" && "$path" != *[\\$'\002']* ]] || return 1
    if [[ "$path" != /* ]]; then
      [[ -n "$cwd" ]] || return 1
      path="$cwd/$path"
    fi
    allowed "$path" || return 1
    seen=1
  done < <(patch_headers)
  [[ "$seen" == 1 ]]
}

# 이스케이프가 든 경로는 셸에서 풀지 않는다. 컨덕터인 건 이미 확인했고 컨덕터가 쓰는 자리에는
# 그런 경로가 없으므로 경로를 못 읽으면 거절한다. 잘못 거절해도 문구에 푸는 방법이 있다
if [[ "$TOOL" == apply_patch ]]; then
  patch_allowed && exit 0
else
  PATH_RE='"(file_path|notebook_path)"[[:space:]]*:[[:space:]]*"(/[^"\]*)"'
  [[ "$INPUT" =~ $PATH_RE ]] && allowed "${BASH_REMATCH[2]}" && exit 0
fi

if [[ "$BOT" == 1 ]]; then
  WHO='이 채팅은 gestalt 컨덕터를 맡은 Orca 봇의 채팅이라' HERE='이 채팅에서'
else
  WHO='이 세션은 gestalt 컨덕터 세션이라' HERE='이 세션에서'
fi
REASON="$WHO 파일을 직접 고치지 않아요. 코드 수정은 워커가 맡아요. gestalt conductor order add --repo <owner/name> --title <제목> --description-file <파일>로 주문을 넣어 주세요. 주문 설명 파일은 임시 폴더나 ~/.gestalt 아래에 쓰면 안 막혀요. 사용자가 $HERE 직접 고치라고 말했을 때만 gestalt conductor allow-edits로 풀 수 있어요. 사용자 말 없이 스스로 풀거나 셸이나 서브에이전트로 대신 고치지 마세요."
printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%s"}}\n' "$REASON"
exit 0
