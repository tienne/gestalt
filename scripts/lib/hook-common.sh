# shellcheck shell=bash
# shellcheck disable=SC2034 # HOOK_FORCED, INPUT, SID는 부르는 쪽이 읽는 결과다
# Claude Code 훅 런처(scripts/*-hook.sh)가 source로 읽는다. 직접 실행하지 않는다.
#
# 훅은 플러그인이 깔린 모든 레포의 프롬프트와 도구 호출마다 돈다. 그래서 여기 함수는 bash 내장과
# 부르는 쪽이 원래 쓰던 grep, cat만 쓴다. webfetch-cache, peer-watching, conductor-compact,
# conductor-write-guard 런처는 Node를 띄우면 안 되고 이 파일도 Node를 부르지 않는다.

# hook_switch <환경변수 값> <gestalt.json 키> <프로젝트 디렉토리>
#   켜고 끄는 사전 필터. 환경변수가 우선한다. 0이나 false면 끄고(1을 돌려준다) 1이나 true면 켠다
#   (0을 돌려주고 HOOK_FORCED=1). 그 밖의 값이면 gestalt.json에 키 이름이 있는지만 본다.
#   환경변수 값의 공백과 대소문자는 따지지 않는다.
hook_switch() {
  HOOK_FORCED=0
  case "${1//[[:space:]]/}" in
    0 | [Ff][Aa][Ll][Ss][Ee]) return 1 ;;
    1 | [Tt][Rr][Uu][Ee])
      HOOK_FORCED=1
      return 0
      ;;
  esac
  grep -q "\"$2\"" "$3/gestalt.json" 2>/dev/null
}

# hook_read_input
#   훅 입력을 stdin에서 읽어 INPUT에 둔다. stdin이 터미널이면(손으로 돌려 들어온 게 없으면) 안 읽고 1을 돌려준다.
hook_read_input() {
  INPUT=""
  [[ -t 0 ]] && return 1
  # read 내장은 파이프에서 한 바이트씩 읽어서 큰 프롬프트를 붙여 넣으면 cat보다 몇 배 느리다(bash 3.2에서 200KB 입력이 7배)
  INPUT="$(cat)"
}

# hook_session_id <훅 입력>
#   입력의 session_id를 SID에 둔다. 부르는 쪽이 파일이나 디렉토리 이름으로 쓰므로 세션 id 꼴
#   (packages/core/src/utils/claude-session/locate.ts의 isSessionId)만 받고 아니면 1을 돌려준다.
hook_session_id() {
  local re='"session_id"[[:space:]]*:[[:space:]]*"([A-Za-z0-9][A-Za-z0-9_-]{0,127})"'
  SID=""
  [[ "$1" =~ $re ]] || return 1
  SID="${BASH_REMATCH[1]}"
}
