import { isPlainObject } from '#core/core/json-file.js';

/** 최상위가 객체인 JSON을 읽는다. 아니면 null을 돌려주고 이유를 errors에 남긴다 */
export function parseJsonObject(
  text: string,
  file: string,
  errors: string[],
): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isPlainObject(parsed)) return parsed;
  } catch {
    // 아래에서 모양이 틀린 경우와 함께 알린다
  }
  errors.push(`${file}: JSON이 깨졌거나 객체가 아니라 이 파일의 명령을 믿지 않아요`);
  return null;
}
