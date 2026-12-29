/** GitHub 계정 이름 꼴. 엔터프라이즈 관리형 계정의 `_`까지 받는다 */
const ACCOUNT_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

/**
 * 설정에서 읽은 계정 이름이 GitHub 계정 꼴인지 본다. `gh --user` 인자로 가기 전에 거른다.
 * '-'로 시작하는 값은 gh가 옵션으로 읽는다.
 */
export function isAccountName(v: string): boolean {
  return ACCOUNT_RE.test(v);
}

/** `accounts`에서 어느 계정을 쓸지 못 정한 이유. 전역 계정으로 넘어가면 엉뚱한 계정으로 GitHub를 부른다 */
export function ambiguousAccountReason(repo: string, keys: readonly string[]): string {
  return `${repo}: 대소문자만 다른 accounts 키(${keys.join(', ')})에 서로 다른 계정이 적혀 있어 어느 계정을 쓸지 정하지 못했어요. ~/.gestalt/conductor.json의 accounts에 하나만 남겨 주세요`;
}
