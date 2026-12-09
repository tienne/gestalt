import { describe, expect, it } from 'vitest';
import { routesExtractors, schemaType } from '#code-graph/structure/families/routes.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import { expectFixtureMatches, extractFixture } from '../../../helpers/structure-fixture.js';

function extractor(id: string) {
  const ex = routesExtractors.find((e) => e.id === id);
  if (!ex) throw new Error(`${id} 추출기가 없습니다`);
  return ex;
}

async function doc(
  id: string,
  override?: { options: Record<string, unknown> },
): Promise<StructureDocument> {
  return parseDocument(await extractFixture(extractor(id), override));
}

const ids = (d: StructureDocument) => d.items.map((i) => i.id);
const attrs = (d: StructureDocument, id: string) => d.items.find((i) => i.id === id)?.attributes;
const uses = (d: StructureDocument, from: string) =>
  d.relations.filter((r) => r.kind === 'uses' && r.from === from).map((r) => r.to);

describe('라우트 묶음', () => {
  it.each(routesExtractors.map((e) => [e.id, e] as const))(
    '%s fixture 출력이 기대 JSON과 같다',
    async (_id, ex) => {
      await expectFixtureMatches(ex);
    },
  );

  describe('rails-routes', () => {
    it('resources와 member, collection 라우트 이름을 Rails 규칙대로 만든다', async () => {
      const d = await doc('rails-routes');
      expect(ids(d)).toEqual(
        expect.arrayContaining([
          'route:GET /',
          'route:GET /about',
          'route:GET /photos',
          'route:GET /photos/:id/preview',
          'route:GET /photos/search',
          'route:GET /photos/:photo_id/comments',
          'route:GET /admin/users/:id',
          'route:PATCH /profile',
        ]),
      );
      expect(ids(d)).not.toContain('route:DELETE /photos/:id');
      expect(attrs(d, 'route:GET /photos/:id/preview')?.['name']).toBe('preview_photo');
      expect(attrs(d, 'route:GET /photos/search')?.['name']).toBe('search_photos');
      expect(attrs(d, 'route:GET /admin/users')?.['handler']).toBe('admin/users#index');
    });

    it('draw로 나눈 파일과 uncountable 이름, mount를 읽고 모르는 호출은 unresolved로 남긴다', async () => {
      const d = await doc('rails-routes');
      expect(attrs(d, 'route:POST /invoices/:invoice_id/payments')?.['handler']).toBe(
        'payments#create',
      );
      expect(attrs(d, 'route:GET /api/sheep')?.['name']).toBe('api_sheep_index');
      expect(ids(d)).toContain('mount:/letter_opener');
      expect(ids(d).some((id) => id.startsWith('unresolved:') && id.includes('direct'))).toBe(true);
    });
  });

  describe('phoenix-routes', () => {
    it('scope alias와 pipe_through를 라우트와 pipeline 관계로 남긴다', async () => {
      const d = await doc('phoenix-routes');
      expect(attrs(d, 'route:GET /products/:id')?.['handler']).toBe(
        'ShopWeb.ProductController :show',
      );
      expect(attrs(d, 'route:POST /products/:product_id/reviews')?.['name']).toBe('product_review');
      expect(attrs(d, 'route:GET /api/orders')?.['handler']).toBe(
        'ShopWeb.Api.OrderController :index',
      );
      expect(uses(d, 'route:GET /api/orders')).toContain('pipeline:api');
      expect(uses(d, 'route:GET /cart')).toEqual(
        expect.arrayContaining(['pipeline:browser', 'live-session:default']),
      );
      expect(ids(d)).toContain('route:GET /api/account');
      expect(ids(d)).not.toContain('route:GET /api/orders/new');
      expect(ids(d)).toContain('forward:/health');
    });
  });

  describe('openapi-spec', () => {
    it('operation을 시그니처 한 줄로, 스키마를 속성 목록으로 남긴다', async () => {
      const d = await doc('openapi-spec');
      expect(attrs(d, 'route:GET /pets')?.['handler']).toBe('listPets(Limit) → 200: Pet[]');
      expect(attrs(d, 'route:GET /pets')?.['x-internal']).toBe(true);
      expect(attrs(d, 'route:GET /pets')?.['security']).toEqual(['bearer']);
      expect(attrs(d, 'route:GET /pets/{petId}')?.['security']).toEqual([]);
      expect(attrs(d, 'route:POST /pets')?.['handler']).toBe(
        'createPet(body: NewPet) → 201: Pet, default: Error',
      );
      expect(attrs(d, 'api-schema:Pet')?.['extends']).toEqual(['NewPet']);
      expect(attrs(d, 'api-schema:Pet')?.['properties']).toEqual([
        'readonly id: integer',
        'kind?: Kind',
      ]);
      expect(attrs(d, 'api-schema:Kind')?.['values']).toEqual(['cat', 'dog']);
      expect(uses(d, 'route:POST /pets')).toEqual(
        expect.arrayContaining(['api-schema:NewPet', 'api-schema:Pet', 'api-response:Error']),
      );
      expect(uses(d, 'api-schema:Pet')).toEqual(
        expect.arrayContaining(['api-schema:NewPet', 'api-schema:Kind']),
      );
    });

    it('document 옵션이 OpenAPI 문서가 아니면 던진다', async () => {
      await expect(doc('openapi-spec', { options: { document: 'missing.yaml' } })).rejects.toThrow(
        /OpenAPI/,
      );
    });

    it('schemaType은 nullable과 제약, map을 한 줄로 쓴다', () => {
      expect(schemaType({ type: 'string', nullable: true, maxLength: 5 })).toBe(
        'string(maxLength: 5) | null',
      );
      expect(schemaType({ type: 'object', additionalProperties: { type: 'integer' } })).toBe(
        'map<string, integer>',
      );
      expect(schemaType({ oneOf: [{ $ref: '#/components/schemas/A' }, { type: 'string' }] })).toBe(
        'A | string',
      );
    });
  });

  describe('nestjs-routes', () => {
    it('컨트롤러 경로와 globalPrefix, 데코레이터 경로를 이어 붙인다', async () => {
      const d = await doc('nestjs-routes');
      expect(ids(d)).toEqual(
        expect.arrayContaining([
          'route:POST /api/cats',
          'route:GET /api/cats',
          'route:GET /api/cats/:id',
          'route:GET /api/cats/by-id/:id',
          'route:DELETE /api/cats/:id',
          'route:POST /api/auth/login',
        ]),
      );
      expect(ids(d)).not.toContain('route:GET /api/cats/commented-out');
      expect(attrs(d, 'route:GET /api/cats')?.['handler']).toBe(
        'CatsController.findAll(query limit: number)',
      );
      expect(attrs(d, 'route:POST /api/cats')?.['httpCode']).toBe('204');
      expect(attrs(d, 'controller:CatsController')?.['guards']).toEqual(['RolesGuard']);
      expect(uses(d, 'route:POST /api/auth/login')).toEqual(['controller:AuthController']);
    });

    it('globalPrefix 옵션이 코드에서 찾은 값보다 앞선다', async () => {
      const d = await doc('nestjs-routes', { options: { globalPrefix: 'v2' } });
      expect(ids(d)).toContain('route:GET /v2/cats');
    });
  });
});
