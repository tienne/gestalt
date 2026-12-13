/** HTML 텍스트 노드/속성에 안전하게 꽂도록 이스케이프한다 */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 인라인 `<script>`에 싣는 JSON이 `</script>`나 줄 구분 문자(U+2028, U+2029)로 스크립트를 끊지 못하게 이스케이프한다.
 * 결과는 그대로 JS 리터럴로 읽혀 값이 바뀌지 않는다
 */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
