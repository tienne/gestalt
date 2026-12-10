/**
 * 시점이 바뀌어도 안 변하는 ID.
 *
 * ID는 대상의 자연 키(패키지 이름, 파일 경로와 잡 이름 같은 것)로만 만든다. 줄 번호나 해시,
 * 추출 순서처럼 내용이나 실행에 따라 움직이는 값을 넣으면 내용만 바뀐 항목이 삭제와 추가로
 * 갈라져서 비교기가 수정을 못 잡는다.
 */

const KIND_PATTERN = /^[a-z][a-z0-9-]*$/;

function assertKind(kind: string): void {
  if (!KIND_PATTERN.test(kind)) {
    throw new Error(`구조 종류 이름은 소문자와 숫자, 하이픈만 씁니다: "${kind}"`);
  }
}

/** 경로 구분자를 `/`로 맞춘다. 윈도에서 뽑아도 같은 ID가 나와야 해서다 */
function normalizePart(part: string): string {
  return part.replace(/\\/g, '/').trim();
}

/**
 * 항목 ID. `종류:키1#키2` 꼴이다.
 * @param kind 항목 종류. 소문자와 숫자, 하이픈
 * @param keys 대상을 가리키는 자연 키. 비거나 공백뿐이면 던진다
 */
export function stableId(kind: string, ...keys: string[]): string {
  assertKind(kind);
  if (keys.length === 0) throw new Error(`${kind} ID에 키가 없습니다`);
  const parts = keys.map(normalizePart);
  if (parts.some((p) => p === '')) {
    throw new Error(`${kind} ID에 빈 키가 있습니다: ${JSON.stringify(keys)}`);
  }
  return `${kind}:${parts.join('#')}`;
}

/** 관계 ID. 종류와 양 끝 항목 ID로 만든다 */
export function relationId(kind: string, from: string, to: string): string {
  assertKind(kind);
  if (!from || !to) throw new Error(`${kind} 관계의 양 끝이 비었습니다`);
  return `${kind}(${from} -> ${to})`;
}
