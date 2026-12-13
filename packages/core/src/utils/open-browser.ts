import { log } from '../core/log.js';

/**
 * 기본 브라우저로 url을 연다. 못 열어도 던지지 않고 onError에 넘긴다.
 * onError를 생략하면 stderr 로그(log)로 남긴다.
 * `open`은 부를 때만 불러온다. 브라우저가 없는 환경(CI 등)에서 모듈을 읽기만 해도 깨지지 않게 하려는 것이다.
 */
export async function openInBrowser(
  url: string,
  onError: (err: unknown) => void = (err) => log('브라우저를 열지 못했어요', err),
): Promise<void> {
  try {
    const { default: open } = await import('open');
    await open(url);
  } catch (err) {
    onError(err);
  }
}
