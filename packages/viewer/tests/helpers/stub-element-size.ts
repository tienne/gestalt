/**
 * happy-dom 요소 원형에 clientWidth와 clientHeight getter를 걸고 되돌리는 함수를 돌려준다.
 *
 * happy-dom 창끼리 원형을 같이 쓰고 원형에 원래 getter가 있다. 지우기만 하면 같은 워커에서 뒤에 도는
 * 파일의 clientHeight가 undefined가 되므로, 원래 descriptor가 있으면 그것으로 되돌리고 없을 때만 지운다.
 * 테스트 본문이 아니라 afterEach에서 돌려받은 함수를 불러 실패한 테스트도 원형을 남기지 않게 한다.
 * match가 false인 요소는 0을 돌려준다.
 */
export function stubElementSize(
  proto: object,
  size: { clientWidth: number; clientHeight: number },
  match: (el: HTMLElement) => boolean = () => true,
): () => void {
  const keys = ['clientWidth', 'clientHeight'] as const;
  const original = Object.getOwnPropertyDescriptors(proto);
  for (const key of keys) {
    const value = size[key];
    Object.defineProperty(proto, key, {
      configurable: true,
      get(this: HTMLElement) {
        return match(this) ? value : 0;
      },
    });
  }
  return () => {
    for (const key of keys) {
      const descriptor = original[key];
      if (descriptor) Object.defineProperty(proto, key, descriptor);
      else delete (proto as Record<string, unknown>)[key];
    }
  };
}
