import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const TOKEN_BYTES = 32;

/**
 * 세션마다 새로 만든다. gestalt는 명령줄과 로그에 적지 않는다.
 * iOS 러너 토큰은 사용자만 읽는 세션 폴더의 파일과 xcodebuild 결과 묶음에 남고 세션이 끝나면 지운다(ios/runner-session.ts).
 */
export function createSessionToken(): string {
  return randomBytes(TOKEN_BYTES).toString('hex');
}

/** 토큰을 보내지 않고도 토큰을 안다는 것을 보이는 값 */
export function sessionProof(token: string, nonce: string): string {
  return createHmac('sha256', token).update(nonce).digest('hex');
}

export function isSessionProof(received: unknown, token: string, nonce: string): boolean {
  if (typeof received !== 'string') return false;
  const [actual, expected] = [Buffer.from(received), Buffer.from(sessionProof(token, nonce))];
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
