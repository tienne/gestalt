const TRAILER_KEY = 'Gestalt-Spec';
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const SPEC_ID = new RegExp(`^${UUID}$`, 'i');
const TRAILER_LINE = new RegExp(`^[ \\t]*${TRAILER_KEY}[ \\t]*:[ \\t]*(${UUID})[ \\t]*$`, 'gim');

/** 스펙 번호로 쓸 수 있는 UUID 꼴인지 본다 */
export function isSpecId(value: string): boolean {
  return SPEC_ID.test(value);
}

/** 커밋 메시지 끝에 붙일 `Gestalt-Spec: <specId>` 줄. 파서가 못 읽을 번호면 undefined */
export function formatSpecTrailer(specId: string | undefined): string | undefined {
  return specId && isSpecId(specId) ? `${TRAILER_KEY}: ${specId}` : undefined;
}

/**
 * 커밋 메시지에서 스펙 번호를 나온 순서대로 겹치지 않게 뽑는다. 번호는 소문자로 돌려준다.
 *
 * 스쿼시 머지는 스펙 줄을 본문 중간에 남기는데 `git interpret-trailers`는 마지막 문단만 읽는다.
 * 그래서 메시지 전체를 줄 단위로 훑는다.
 */
export function parseSpecTrailers(message: string): string[] {
  return [...new Set([...message.matchAll(TRAILER_LINE)].map((m) => m[1]!.toLowerCase()))];
}
