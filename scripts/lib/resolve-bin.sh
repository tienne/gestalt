# shellcheck shell=bash
# scripts/mcp-serve.sh와 scripts/code-graph-hook.sh가 source로 읽는다. 직접 실행하지 않는다.
#
# resolve_bin <spec> <명령> [npx 옵션...]
#   <spec> 패키지를 npx가 설치했을 때 <명령>이 놓일 경로를 출력한다. --offline을 주면 npm 캐시에서만 찾는다.
#
# npx는 지금 디렉토리 프로젝트의 bin을 먼저 보므로 node_modules 없는 gestalt 체크아웃 안에서는 못 찾는다.
# 그래서 / 에서 찾는다. stdin을 끊어 npx가 클라이언트 입력을 읽지 않게 한다. 서버가 그 입력을 그대로 받아야 한다.
resolve_bin() {
  local spec="$1" cmd="$2"
  shift 2
  (cd / && npx -y "$@" --package "$spec" -c "command -v $cmd" </dev/null 2>/dev/null) | tail -n 1
}
