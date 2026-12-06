/** 포트 플래그 값을 읽는다. 0은 아무 빈 포트다. 비었으면 undefined라 부르는 쪽이 기본 포트를 고른다 */
export function portOf(flag: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d{1,5}$/.test(value) || Number(value) > 65535) {
    throw new Error(`${flag}는 0부터 65535 사이의 정수여야 해요: ${value}`);
  }
  return Number(value);
}

/** 상대 서버로 가는 링크의 포트. 링크는 실제로 떠 있는 포트를 가리켜야 해서 0을 받지 않는다 */
export function linkPortOf(flag: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error(`${flag}는 1부터 65535 사이의 정수여야 해요: ${value}`);
  }
  return Number(value);
}

/**
 * 포트를 안 줬는데 기본 포트가 차서 다른 포트에 떴으면 상대 서버의 링크가 엇나간다. 그때 상대 서버에 넘길
 * 포트 옵션을 알려 주는 한 줄이다. 포트를 직접 줬거나 기본 포트에 떴으면 undefined다
 */
export function movedPortNotice(
  requested: number | undefined,
  actual: number,
  defaultPort: number,
  hint: string,
): string | undefined {
  if (requested !== undefined || actual === defaultPort) return undefined;
  return `${defaultPort}가 차서 ${actual}에 띄웠어요. ${hint}`;
}
