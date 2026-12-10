import { describe, expect, it } from 'vitest';
import { splitParams } from '#code-graph/structure/families/di-model.js';
import { diGraphExtractors } from '#code-graph/structure/families/di-graph.js';
import { springParam } from '#code-graph/structure/families/di-spring.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import { expectFixtureMatches, extractFixture } from '../../../helpers/structure-fixture.js';

function extractor(id: string) {
  const ex = diGraphExtractors.find((e) => e.id === id);
  if (!ex) throw new Error(`${id} 추출기가 없습니다`);
  return ex;
}

async function doc(id: string): Promise<StructureDocument> {
  return parseDocument(await extractFixture(extractor(id)));
}

const attrs = (d: StructureDocument, id: string) => d.items.find((i) => i.id === id)?.attributes;
const deps = (d: StructureDocument, impl: string) =>
  d.relations
    .filter((r) => r.kind === 'depends-on' && r.from === `implementation:${impl}`)
    .map((r) => r.to)
    .sort();

describe('DI 그래프 묶음', () => {
  it.each(diGraphExtractors.map((e) => [e.id, e] as const))(
    '%s fixture 출력이 기대 JSON과 같다',
    async (_id, ex) => {
      await expectFixtureMatches(ex);
    },
  );

  it('셋 다 파일만 읽어서 신뢰 없이 돈다', () => {
    for (const ex of diGraphExtractors) expect(ex.riskTier).toBe('read-only');
  });

  describe('nestjs-di', () => {
    it('의존을 모듈 imports, exports와 전역 모듈을 따라 provider를 준 모듈로 잇는다', async () => {
      const d = await doc('nestjs-di');
      expect(deps(d, 'CatsModule#CatsController')).toEqual(['service:CatsModule#CatsService']);
      expect(deps(d, 'AuthModule#AuthService')).toEqual(['service:CatsModule#CatsService']);
      expect(deps(d, 'CatsModule#CATS_REPO')).toEqual(['service:DatabaseModule#DB_CONNECTION']);
      expect(deps(d, 'AppModule#AppController')).toEqual(['service:AuthModule#AuthService']);
      expect(attrs(d, 'service:ConfigService')).toEqual({ registered: false });
    });

    it('REQUEST 수명을 주입받는 provider는 scoped가 되고 적힌 수명을 남긴다', async () => {
      const d = await doc('nestjs-di');
      expect(attrs(d, 'registration:CatsModule#CatsService')?.['lifetime']).toBe('scoped');
      expect(attrs(d, 'registration:CatsModule#CatsController')).toMatchObject({
        lifetime: 'scoped',
        declaredLifetime: 'singleton',
        role: 'controller',
      });
      expect(attrs(d, 'registration:CatsModule#CATS_REPO')?.['lifetime']).toBe('singleton');
    });

    it('useExisting은 alias로, 펼칠 수 없는 provider는 unresolved로 남긴다', async () => {
      const d = await doc('nestjs-di');
      expect(d.relations.map((r) => r.id)).toContain(
        'aliases(registration:CatsModule#LEGACY_CATS -> service:CatsModule#CatsService)',
      );
      expect(
        d.items.some((i) => i.kind === 'unresolved' && i.name.includes('extraProviders')),
      ).toBe(true);
    });
  });

  describe('dotnet-di', () => {
    it('같은 서비스의 등록을 순서대로 남기고 키 있는 서비스는 따로 센다', async () => {
      const d = await doc('dotnet-di');
      expect(attrs(d, 'registration:IClock#1')?.['registrationKind']).toBe('factory');
      expect(attrs(d, 'registration:INotifier#email#0')?.['lifetime']).toBe('transient');
      expect(attrs(d, 'registration:ICache#0')).toMatchObject({
        tryAdd: true,
        registrationKind: 'value',
      });
    });

    it('파라미터가 가장 많은 생성자를 쓰고 열린 제네릭과 키, 컬렉션 요청을 맞춰 잇는다', async () => {
      const d = await doc('dotnet-di');
      expect(deps(d, 'OrderService')).toEqual([
        'service:IClock',
        'service:ILogger<OrderService>',
        'service:INotifier',
        'service:INotifier#email',
        'service:IRepository<>',
      ]);
      expect(deps(d, 'EfRepository<>')).toEqual(['service:ShopDb']);
    });

    it('레포 안 확장 메서드는 읽고 레포 밖 확장 메서드만 unresolved로 남긴다', async () => {
      const d = await doc('dotnet-di');
      const unresolved = d.items.filter((i) => i.kind === 'unresolved').map((i) => i.name);
      expect(unresolved).toEqual(['Services.AddControllers']);
      expect(attrs(d, 'registration:ICache#1')?.['method']).toBe('AddSingleton');
    });
  });

  describe('spring-di', () => {
    it('Lombok 생성자와 @Primary, @Qualifier, 파라미터 이름으로 빈을 고른다', async () => {
      const d = await doc('spring-di');
      expect(deps(d, 'orderService')).toEqual([
        'service:auditListener',
        'service:emailListener',
        'service:orderRepository',
        'service:stripeGateway',
        'service:systemClock',
      ]);
      expect(deps(d, 'orderController')).toEqual(['service:adyen', 'service:orderService']);
    });

    it('Kotlin 주 생성자와 @Autowired 필드, @Bean 메서드 파라미터를 읽는다', async () => {
      const d = await doc('spring-di');
      expect(deps(d, 'emailListener')).toEqual(['service:Mailer']);
      expect(deps(d, 'auditListener')).toEqual(['service:orderRepository']);
      expect(deps(d, 'restTemplate')).toEqual(['service:RestTemplateBuilder']);
      expect(attrs(d, 'registration:auditClock')).toMatchObject({
        lifetime: 'transient',
        scope: 'prototype',
      });
      expect(attrs(d, 'registration:cartService')?.['lifetime']).toBe('scoped');
      expect(attrs(d, 'implementation:orderRepository')?.['factory']).toBe('spring-data');
    });

    it('후보 빈이 여럿이면 고르지 않고 unresolved로 남기며 테스트 소스는 안 읽는다', async () => {
      const d = await doc('spring-di');
      expect(d.items.find((i) => i.kind === 'unresolved')?.name).toBe('cartService.clock');
      expect(d.items.some((i) => i.id === 'service:fakeGateway')).toBe(false);
    });

    it('springParam은 래퍼 타입을 벗기고 @Value는 의존으로 안 본다', () => {
      expect(springParam('ObjectProvider<Clock> clock', false)).toMatchObject({
        type: 'Clock',
        optional: true,
      });
      expect(springParam('Map<String, Gateway> all', false)).toMatchObject({
        type: 'Gateway',
        collection: true,
      });
      expect(springParam('@Value("${x}") String x', false)).toBeUndefined();
      expect(springParam('private val repo: Repo?', true)).toMatchObject({
        type: 'Repo',
        optional: true,
      });
    });
  });

  it('splitParams는 제네릭 안 쉼표와 람다 화살표를 구분자로 안 본다', () => {
    expect(splitParams('IDictionary<string, IFoo> map, Func<int, int> f = x => x, int n')).toEqual([
      'IDictionary<string, IFoo> map',
      'Func<int, int> f = x => x',
      'int n',
    ]);
  });
});
