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

/** 상대 서버로 가는 링크의 포트. 링크는 실제로 떠 있는 포트를 가리켜야 해서 0을 받지 않는다 */
export function linkPortOf(flag: string, value: string | undefined): number | undefined {
  return parsePort(flag, value, 1);
}

/**
 * 고른 포트(안 줬으면 기본 포트)가 차서 다른 포트에 떴으면 상대 서버의 링크가 엇나간다. 그때 상대 서버를
 * 띄울 명령을 알려 주는 한 줄이다. 고른 포트에 떴거나 0(아무 빈 포트)을 줬으면 undefined다.
 * 명령은 문장 끝에 둔다. 포트 숫자 뒤에 조사를 붙이면 끝소리에 따라 틀려서다
 */
export function movedPortNotice(
  requested: number | undefined,
  actual: number,
  defaultPort: number,
  purpose: string,
  command: string,
): string | undefined {
  if (requested === 0) return undefined;
  const wanted = requested ?? defaultPort;
  if (actual === wanted) return undefined;
  return `${wanted} 포트가 차서 ${actual} 포트에 띄웠어요. ${purpose} 이렇게 띄워요: ${command}`;
}
