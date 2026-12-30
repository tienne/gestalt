# shellcheck shell=bash
# shellcheck disable=SC2034 # GHOME, STATE, SESSIONS, CONDUCTOR_CONF는 부르는 쪽이 읽는 결과다
# 컨덕터 훅(write-guard.sh, scripts/conductor-compact-hook.sh)이 source로 읽는다. 직접 실행하지 않는다.
# 이 폴더는 Codex 플러그인으로도 나가서 한 글자만 바뀌어도 사용자가 훅을 다시 승인해야 한다.

# conductor_state
#   GHOME(gestalt 홈), STATE(상태 저장소), SESSIONS(등록한 세션들이 있는 자리), CONDUCTOR_CONF(읽었다면
#   conductor.json 원문)를 정한다. 상태 저장소를 정할 수 없으면 1을 돌려준다.
#
#   상태 저장소는 src/cli/commands/conductor.ts의 open()과 같게 정한다. GESTALT_CONDUCTOR_STATE_DIR(절대경로만),
#   없으면 ~/.gestalt/conductor.json의 stateDir(절대경로만), 그것도 없으면 GESTALT_HOME(절대경로만)/.gestalt/conductor,
#   마지막으로 ~/.gestalt/conductor다. tick을 --state-dir로 다른 자리에서 돌리면 훅은 그 자리를 모른다.
conductor_state() {
  local re='"stateDir"[[:space:]]*:[[:space:]]*"(/[^"\\]*)"'
  GHOME="" STATE="" SESSIONS="" CONDUCTOR_CONF=""
  [[ "${HOME:-}" == /* ]] && GHOME="$HOME/.gestalt"
  [[ "${GESTALT_HOME:-}" == /* ]] && GHOME="$GESTALT_HOME/.gestalt"

  if [[ "${GESTALT_CONDUCTOR_STATE_DIR:-}" == /* ]]; then
    STATE="$GESTALT_CONDUCTOR_STATE_DIR"
  elif [[ -n "$GHOME" && -f "$GHOME/conductor.json" ]]; then
    CONDUCTOR_CONF="$(cat "$GHOME/conductor.json" 2>/dev/null)" || CONDUCTOR_CONF=""
    [[ "$CONDUCTOR_CONF" =~ $re ]] && STATE="${BASH_REMATCH[1]}"
  fi
  if [[ -z "$STATE" ]]; then
    [[ -n "$GHOME" ]] || return 1
    STATE="$GHOME/conductor"
  fi
  SESSIONS="$STATE/sessions"
}

# conductor_sessions
#   conductor_state를 부르고 컨덕터를 한 번도 안 돌려 SESSIONS가 없으면 1을 돌려준다.
#   부르는 쪽은 그때 stdin도 안 읽고 끝내면 된다.
conductor_sessions() {
  conductor_state || return 1
  [[ -d "$SESSIONS" && ! -L "$SESSIONS" ]]
}
