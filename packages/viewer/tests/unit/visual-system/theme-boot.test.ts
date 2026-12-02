import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  PRESENTATION_STORAGE_KEY,
  PRESENTATION_THEMES,
  presentationThemeBlock,
} from '#viewer/visual-system/presentation.js';

function fakeBrowser(stored: Record<string, string>, search = '') {
  const attrs: Record<string, string> = {};
  const store = new Map(Object.entries(stored));
  const root = {
    style: { setProperty() {} },
    setAttribute: (k: string, v: string) => {
      attrs[k] = v;
    },
    getAttribute: (k: string) => attrs[k] ?? null,
  };
  const window: Record<string, unknown> = {};
  const ctx = {
    window,
    document: { documentElement: root, dispatchEvent() {}, addEventListener() {} },
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    location: { pathname: '/deck.html', search },
    CustomEvent: class {},
  };
  return { ctx, attrs, store, window };
}

describe('장표 테마 스크립트의 저장값 복구', () => {
  it('장표는 주소에 카탈로그에 없는 id가 오면 저장하지 않고 있는 id만 저장한다', () => {
    const block = presentationThemeBlock(PRESENTATION_THEMES[0]!);
    const script = block.match(/<script>([\s\S]*?)<\/script>/)![1]!;
    const key = `${PRESENTATION_STORAGE_KEY}:/deck.html`;

    const bad = fakeBrowser({}, '?accent=no-such');
    runInNewContext(script, bad.ctx);
    expect(bad.store.has(key)).toBe(false);
    expect(bad.attrs['data-gestalt-accent']).not.toBe('no-such');

    const good = fakeBrowser({}, '?accent=cyan');
    runInNewContext(script, good.ctx);
    expect(JSON.parse(good.store.get(key)!)).toMatchObject({ accent: 'cyan' });
  });
});
