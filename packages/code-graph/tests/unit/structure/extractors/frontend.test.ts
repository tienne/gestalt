import { describe, expect, it } from 'vitest';
import {
  frontendComponentsExtractor,
  frontendRoutesExtractor,
} from '#code-graph/structure/extractors/index.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import { expectFixtureMatches, extractFixture } from '../../../helpers/structure-fixture.js';

const KIOSK_KEYS = {
  pathKeys: ['path', 'link'],
  childrenKeys: ['children', 'subItems'],
  elementKeys: ['element', 'layout'],
};

async function routes(options?: Record<string, unknown>): Promise<StructureDocument> {
  return parseDocument(
    await extractFixture(frontendRoutesExtractor, options ? { options } : undefined),
  );
}

async function components(options?: Record<string, unknown>): Promise<StructureDocument> {
  return parseDocument(
    await extractFixture(frontendComponentsExtractor, options ? { options } : undefined),
  );
}

const item = (d: StructureDocument, id: string) => d.items.find((i) => i.id === id);
const relationIds = (d: StructureDocument) => d.relations.map((r) => r.id);

describe('프론트 라우트', () => {
  it('fixture 출력이 기대 JSON과 같다', async () => {
    await expectFixtureMatches(frontendRoutesExtractor);
  });

  it('중첩 Route의 경로를 잇고 경로 상수와 enum을 읽는다', async () => {
    const d = await routes();
    expect(item(d, 'page:apps/web#/')?.attributes).toMatchObject({
      handler: 'Home',
      component: 'apps/web/src/pages/Home.tsx#Home',
    });
    expect(item(d, 'page:apps/web#/products/:productId')?.attributes).toMatchObject({
      handler: 'ProductDetail',
      component: 'apps/web/src/pages/ProductDetail.tsx#ProductDetail',
    });
    expect(item(d, 'page:apps/web#/orders')?.attributes).toMatchObject({
      handler: 'Navigate',
      redirect: '/cart',
    });
  });

  it('index 라우트는 부모 경로를 쓰고 감싼 Suspense를 벗겨 화면 컴포넌트를 찾는다', async () => {
    const d = await routes();
    expect(item(d, 'page:apps/web#/products')?.attributes).toMatchObject({
      handler: 'Products',
      component: 'apps/web/src/pages/Products.tsx#Products',
      wrappers: ['Suspense'],
      index: true,
    });
  });

  it('자식이 있는 라우트의 element는 레이아웃이 되고 화면이 uses로 가리킨다', async () => {
    const d = await routes();
    expect(item(d, 'layout:apps/web#ShopLayout')).toBeDefined();
    expect(item(d, 'layout:apps/web#AuthGate')).toBeDefined();
    expect(relationIds(d)).toEqual(
      expect.arrayContaining([
        'uses(page:apps/web#/products -> layout:apps/web#ShopLayout)',
        'uses(page:apps/web#/cart -> layout:apps/web#AuthGate)',
      ]),
    );
  });

  it('/*로 끝나는 라우트는 element 컴포넌트 안의 Route를 이어 붙인다', async () => {
    const d = await routes();
    expect(item(d, 'mount:apps/web#/settings/*')?.attributes['handler']).toBe('SettingsRoutes');
    expect(item(d, 'page:apps/web#/settings/profile')?.attributes['handler']).toBe('Profile');
    expect(item(d, 'page:apps/web#/settings/security')?.attributes['handler']).toBe('Security');
    expect(d.items.some((i) => i.id === 'page:apps/web#/profile')).toBe(false);
  });

  it('못 읽는 상수는 식을 남기고 함수 안 값으로 만든 경로는 unresolved로 남긴다', async () => {
    const d = await routes();
    expect(item(d, 'page:apps/web#/{PROMO_BASE}/today')?.attributes['dynamic']).toBe(true);
    const unresolved = d.items.filter((i) => i.kind === 'unresolved');
    expect(unresolved.map((i) => i.name)).toEqual(['<Route path={r.path}>']);
  });

  it('라우트를 읽는 코드의 path 키 객체는 라우트로 안 읽는다', async () => {
    const d = await routes();
    expect(d.items.filter((i) => i.path === 'apps/admin/src/route-reader.ts')).toEqual([]);
  });

  it('라우트 객체는 다른 파일의 배열 상수까지 따라가 children을 잇는다', async () => {
    const d = await routes();
    expect(item(d, 'page:apps/admin#/admin')?.attributes['handler']).toBe('Dashboard');
    expect(item(d, 'page:apps/admin#/admin/users')?.attributes['handler']).toBe('Users');
    expect(item(d, 'page:apps/admin#/admin/users/:userId')?.attributes['handler']).toBe(
      'UserDetail',
    );
    // user-routes.tsx의 배열은 router.tsx의 자식으로만 낸다
    expect(item(d, 'page:apps/admin#/:userId')).toBeUndefined();
  });

  it('객체 키 이름은 옵션으로 바꾼다', async () => {
    expect((await routes()).items.some((i) => i.id.startsWith('page:apps/kiosk'))).toBe(false);
    const d = await routes(KIOSK_KEYS);
    expect(item(d, 'page:apps/kiosk#/menu/board')?.attributes).toMatchObject({
      handler: 'MenuBoard',
      wrappers: ['Suspense', 'Guard'],
    });
    expect(item(d, 'page:apps/kiosk#/menu/:itemId')?.attributes['handler']).toBe('MenuItem');
    expect(relationIds(d)).toContain(
      'uses(page:apps/kiosk#/menu/board -> layout:apps/kiosk#KioskLayout)',
    );
  });
});

describe('프론트 컴포넌트', () => {
  it('fixture 출력이 기대 JSON과 같다', async () => {
    await expectFixtureMatches(frontendComponentsExtractor);
  });

  it('함수, 화살표, forwardRef, memo, 클래스, 이름 없는 default를 컴포넌트로 본다', async () => {
    const d = await components();
    const ids = d.items.map((i) => i.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'component:apps/store/src/App.tsx#App',
        'component:apps/store/src/pages/Catalog.tsx#default',
        'component:apps/store/src/pages/Catalog.tsx#Row',
        'component:apps/store/src/pages/Legacy.tsx#Legacy',
        'component:apps/store/src/ui/Button.tsx#Button',
        'component:apps/store/src/ui/Card.tsx#CardImpl',
      ]),
    );
    expect(item(d, 'component:apps/store/src/ui/Button.tsx#Button')?.attributes).toEqual({
      declaration: 'wrapped',
      exported: true,
    });
    expect(item(d, 'component:apps/store/src/pages/Legacy.tsx#Legacy')?.attributes).toEqual({
      declaration: 'class',
      exported: true,
    });
    // 소문자 함수와 테스트 파일은 뺀다
    expect(ids.some((id) => id.endsWith('#useTitle') || id.includes('App.test'))).toBe(false);
  });

  it('lazy, re-export, 네임스페이스 import, 워크스페이스 패키지, 앱 baseUrl을 따라 렌더링을 잇는다', async () => {
    const d = await components();
    expect(relationIds(d)).toEqual(
      expect.arrayContaining([
        'renders(component:apps/store/src/App.tsx#App -> component:apps/store/src/pages/Catalog.tsx#default)',
        'renders(component:apps/store/src/App.tsx#App -> component:apps/store/src/pages/Legacy.tsx#Legacy)',
        'renders(component:apps/store/src/App.tsx#App -> component:apps/store/src/ui/Button.tsx#Button)',
        'renders(component:apps/store/src/pages/Catalog.tsx#Row -> component:apps/store/src/ui/Card.tsx#CardImpl)',
        'renders(component:apps/store/src/pages/Catalog.tsx#Row -> component:packages/kit/src/Badge.tsx#Badge)',
        'renders(component:apps/store/src/pages/Legacy.tsx#Legacy -> component:packages/kit/src/Badge.tsx#Badge)',
      ]),
    );
    expect(d.items.some((i) => i.kind === 'external-component')).toBe(false);
  });

  it('externals를 켜면 레포 밖 패키지의 컴포넌트도 항목으로 낸다', async () => {
    const d = await components({ externals: true });
    expect(item(d, 'external-component:react-router-dom#Link')?.attributes).toEqual({
      package: 'react-router-dom',
    });
    expect(relationIds(d)).toContain(
      'renders(component:apps/store/src/pages/Catalog.tsx#default -> external-component:react-router-dom#Link)',
    );
  });
});
