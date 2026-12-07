function parsePort(flag: string, value: string | undefined, min: number): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d{1,5}$/.test(value) || Number(value) < min || Number(value) > 65535) {
    throw new Error(`${flag}는 ${min}부터 65535 사이의 정수여야 해요: ${value}`);
  }
  return Number(value);
}

/** 포트 플래그 값을 읽는다. 0은 아무 빈 포트다. 비었으면 undefined라 부르는 쪽이 기본 포트를 고른다 */
export function portOf(flag: string, value: string | undefined): number | undefined {
  return parsePort(flag, value, 0);
}
