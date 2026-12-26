import { afterAll, describe, expect, it, vi } from 'vitest';

const realSetImmediate = globalThis.setImmediate;

// 앞 테스트가 남긴 상태를 뒤 테스트가 보므로 적힌 순서대로 돌아야 한다
describe('env-setup의 afterEach', () => {
  let turned = false;

  afterAll(() => {
    vi.useRealTimers();
  });

  it('동기 테스트가 이벤트 루프에 일을 걸어 두고 끝난다', () => {
    realSetImmediate(() => {
      turned = true;
    });
    expect(turned).toBe(false);
  });

  it('다음 테스트가 시작하기 전에 이벤트 루프가 돈다', () => {
    expect(turned).toBe(true);
  });

  it('가짜 타이머를 켜 둔 채 끝난다', () => {
    turned = false;
    vi.useFakeTimers();
    expect(globalThis.setImmediate).not.toBe(realSetImmediate);
    realSetImmediate(() => {
      turned = true;
    });
  });

  it('가짜 타이머가 켜져 있어도 멈추지 않고 이벤트 루프가 돈다', () => {
    expect(vi.isFakeTimers()).toBe(true);
    expect(turned).toBe(true);
  });

  it('앞 파일이 가짜 타이머를 켠 채 끝났어도 setup이 다시 돌면 진짜 타이머로 돌아온다', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const setup = await import('../../env-setup.js');
    expect(vi.isFakeTimers()).toBe(false);
    expect(globalThis.setImmediate).toBe(realSetImmediate);
    expect(setup.realSetImmediate).toBe(realSetImmediate);
  });
});
