import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const TOKEN_BYTES = 32;

/** 세션마다 새로 만든다. 파일이나 로그에 남기지 않는다 */
export function createSessionToken(): string {
  return randomBytes(TOKEN_BYTES).toString('hex');
}

/** 길이가 달라도 걸리는 시간이 같도록 해시끼리 비교한다 */
export function isSessionToken(received: unknown, expected: string): boolean {
  if (typeof received !== 'string' || received === '' || expected === '') return false;
  const digest = (value: string): Buffer => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(received), digest(expected));
}
