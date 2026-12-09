import { describe, expect, it } from 'vitest';
import { SchemaState } from '#code-graph/structure/families/db-model.js';
import { xormSnake } from '#code-graph/structure/families/db-schema-orm.js';
import { dbSchemaExtractors } from '#code-graph/structure/families/db-schema.js';
import { applySqlDdl, sqlStatements } from '#code-graph/structure/families/sql-ddl.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import { expectFixtureMatches, extractFixture } from '../../../helpers/structure-fixture.js';

function extractor(id: string) {
  const ex = dbSchemaExtractors.find((e) => e.id === id);
  if (!ex) throw new Error(`${id} 추출기가 없습니다`);
  return ex;
}

async function doc(id: string): Promise<StructureDocument> {
  return parseDocument(await extractFixture(extractor(id)));
}

const ids = (d: StructureDocument) => d.items.map((i) => i.id);
const attrs = (d: StructureDocument, id: string) => d.items.find((i) => i.id === id)?.attributes;
const refs = (d: StructureDocument) =>
  d.relations
    .filter((r) => r.kind === 'references')
    .map(
      (r) =>
        `${r.from} -> ${r.to}${r.attributes?.['onDelete'] ? ` ${String(r.attributes['onDelete'])}` : ''}`,
    );

function ddl(text: string) {
  const state = new SchemaState();
  applySqlDdl(state, text);
  return state.toModel();
}

describe('DB 스키마 묶음', () => {
  it.each(dbSchemaExtractors.map((e) => [e.id, e] as const))(
    '%s fixture 출력이 기대 JSON과 같다',
    async (_id, ex) => {
      await expectFixtureMatches(ex);
    },
  );

  it('묶음의 항목 종류와 관계 종류가 같다', async () => {
    for (const ex of dbSchemaExtractors) {
      const d = await doc(ex.id);
      for (const i of d.items)
        expect(['db-table', 'db-column', 'db-enum'], ex.id).toContain(i.kind);
      for (const r of d.relations) expect(['has-column', 'references'], ex.id).toContain(r.kind);
    }
  });

  it('django-migrations: 앱 순서대로 마이그레이션을 다시 돌려 이름 변경과 삭제를 반영한다', async () => {
    const d = await doc('django-migrations');
    expect(ids(d)).toContain('db-column:shop_products#name');
    expect(ids(d)).not.toContain('db-column:shop_products#title');
    expect(ids(d)).not.toContain('db-column:shop_products#note');
    expect(attrs(d, 'db-table:shop_products')?.['indexes']).toContain('shop_sku_idx(sku)');
    expect(attrs(d, 'db-table:billing_invoice')?.['indexes']).toContain(
      'unique (product_id, total)',
    );
    expect(ids(d)).toContain('db-table:shop_products_tags');
    expect(refs(d)).toContain(
      'db-column:billing_invoice#product_id -> db-table:shop_products set null',
    );
  });

  it('ecto-schema: source와 virtual, 기본 키 설정과 belongs_to 옵션을 따른다', async () => {
    const d = await doc('ecto-schema');
    expect(ids(d)).toContain('db-column:auth.users#full_name');
    expect(ids(d)).not.toContain('db-column:auth.users#password');
    expect(ids(d)).not.toContain('db-column:posts#updated_at');
    expect(attrs(d, 'db-table:posts')?.['primaryKey']).toEqual(['uuid']);
    expect(refs(d)).toEqual([
      'db-column:posts#author_id -> db-table:auth.users',
      'db-column:posts#parent_uuid -> db-table:posts',
    ]);
  });

  it('efcore-schema: 미리 뽑은 SQL을 읽고 key라는 칸을 인덱스로 보지 않는다', async () => {
    const d = await doc('efcore-schema');
    expect(ids(d)).toContain('db-column:Customers#Key');
    expect(ids(d).some((id) => id.includes('EFMigrationsHistory'))).toBe(false);
    expect(refs(d)).toEqual(['db-column:Orders#CustomerId -> db-table:Customers cascade']);
  });

  it('go-orm-schema: 등록한 모델만 담고 gorm과 xorm 이름 규칙을 따른다', async () => {
    const d = await doc('go-orm-schema');
    const tables = ids(d).filter((id) => id.startsWith('db-table:'));
    expect(tables).toEqual([
      'db-table:account_info',
      'db-table:audit_trail',
      'db-table:orders',
      'db-table:users',
    ]);
    expect(ids(d)).toContain('db-column:users#deleted_at');
    expect(ids(d)).toContain('db-column:orders#placed_on');
    expect(ids(d)).not.toContain('db-column:orders#ignored');
    expect(ids(d)).not.toContain('db-column:users#internal');
    expect(ids(d)).toContain('db-column:account_info#id');
    expect(refs(d)).toEqual(['db-column:orders#user_id -> db-table:users']);
    expect(xormSnake('OwnerID')).toBe('owner_i_d');
  });

  it('jpa-schema: MappedSuperclass 칸을 내려받고 테스트 소스와 Transient는 뺀다', async () => {
    const d = await doc('jpa-schema');
    expect(ids(d)).toContain('db-column:members#created_at');
    expect(ids(d)).not.toContain('db-column:members#cached');
    expect(ids(d)).not.toContain('db-table:FakeEntity');
    expect(attrs(d, 'db-column:members#email')).toMatchObject({
      nullable: false,
      type: 'String(120)',
    });
    expect(attrs(d, 'db-column:purchases#memo')).toMatchObject({ nullable: true });
    expect(refs(d)).toEqual([
      'db-column:members#team_id -> db-table:Team',
      'db-column:purchases#member_id -> db-table:members',
    ]);
  });

  it('prisma-schema: @@map과 @map, 복합 키, 뷰와 enum을 읽는다', async () => {
    const d = await doc('prisma-schema');
    expect(ids(d)).toContain('db-column:users#created_at');
    expect(attrs(d, 'db-table:Tagging')?.['primaryKey']).toEqual(['postId', 'tag']);
    expect(attrs(d, 'db-table:ActiveUser')?.['kind']).toBe('view');
    expect(ids(d)).toContain('db-enum:Role');
    expect(refs(d)).toEqual(['db-column:posts#author_id -> db-table:users cascade']);
  });

  it('rails-schema: timestamps와 polymorphic references를 펴고 add_foreign_key 옵션을 남긴다', async () => {
    const d = await doc('rails-schema');
    expect(ids(d)).toContain('db-column:accounts#created_at');
    expect(ids(d)).toContain('db-column:orders#billable_type');
    expect(attrs(d, 'db-table:settings')?.['primaryKey']).toBeUndefined();
    expect(ids(d)).toContain('db-enum:order_status');
    expect(refs(d)).toEqual(['db-column:orders#account_id -> db-table:accounts cascade']);
  });

  it('snapshot 옵션이면 툴체인 없이 레포 안 문서를 그대로 낸다', async () => {
    const ex = extractor('django-schema');
    expect(ex.executesToolchain?.({ snapshot: 'structure-snapshot.json' })).toBe(false);
    expect(ex.executesToolchain?.({})).toBe(true);
    const fromSnapshot = await extractFixture(ex, {
      options: { snapshot: 'structure-snapshot.json' },
    });
    expect(fromSnapshot).toBe(await extractFixture(ex));
  });

  it('snapshot 문서의 추출기 id가 다르면 오류를 낸다', async () => {
    const ex = extractor('django-schema');
    await expect(
      extractFixture(ex, { options: { snapshot: 'other-snapshot.json' } }),
    ).rejects.toThrow(/prisma-schema/);
  });
});

describe('SQL DDL 파서', () => {
  it('따옴표와 달러 인용 안의 세미콜론에서는 자르지 않는다', () => {
    const text = `
      -- 주석; 무시
      INSERT INTO t VALUES ('a;b', 'it''s');
      CREATE FUNCTION f() RETURNS void AS $body$ BEGIN PERFORM 1; END; $body$ LANGUAGE plpgsql;
      /* 블록; 주석 */ CREATE TABLE x (id int);
    `;
    const statements = sqlStatements(text);
    expect(statements).toHaveLength(3);
    expect(statements[2]).toBe('CREATE TABLE x (id int)');
  });

  it('ALTER TABLE로 칸과 테이블 이름을 바꾸면 키와 외래키도 따라간다', () => {
    const model = ddl(`
      CREATE TABLE "public"."users" (id bigint PRIMARY KEY, email text NOT NULL);
      CREATE TABLE posts (id bigint, user_id bigint REFERENCES users(id) ON DELETE CASCADE);
      ALTER TABLE users RENAME COLUMN id TO user_pk;
      ALTER TABLE users RENAME TO accounts;
      ALTER TABLE posts ADD COLUMN title varchar(100) DEFAULT 'untitled';
      ALTER TABLE posts ALTER COLUMN title SET NOT NULL;
      ALTER TABLE accounts DROP COLUMN email;
    `);
    expect(model.tables.map((t) => t.name).sort()).toEqual(['accounts', 'posts']);
    expect(model.tables.find((t) => t.name === 'accounts')?.primaryKey).toEqual(['user_pk']);
    expect(model.foreignKeys).toEqual([
      {
        table: 'posts',
        columns: ['user_id'],
        refTable: 'accounts',
        refColumns: ['user_pk'],
        onDelete: 'cascade',
      },
    ]);
    expect(model.columns.find((c) => c.name === 'title')).toMatchObject({
      nullable: false,
      default: "'untitled'",
    });
    expect(model.columns.some((c) => c.name === 'email')).toBe(false);
  });

  it('MySQL 덤프의 KEY 인덱스와 key라는 칸을 가른다', () => {
    const model = ddl(`
      CREATE TABLE \`settings\` (
        \`id\` int NOT NULL,
        \`key\` varchar(64) NOT NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uk_key\` (\`key\`),
        KEY \`idx_id_key\` (\`id\`, \`key\`)
      ) ENGINE=InnoDB;
    `);
    expect(model.columns.map((c) => c.name)).toEqual(['id', 'key']);
    expect(model.tables[0]!.indexes).toEqual(['idx_id_key(id, key)', 'unique uk_key(key)']);
  });

  it('enum 타입과 뷰, 인덱스 삭제를 다룬다', () => {
    const model = ddl(`
      CREATE TYPE mood AS ENUM ('sad', 'ok', 'happy');
      CREATE TABLE people (id int, current_mood mood);
      CREATE UNIQUE INDEX people_mood_idx ON people (current_mood);
      DROP INDEX people_mood_idx;
      CREATE OR REPLACE VIEW happy_people AS SELECT * FROM people;
    `);
    expect(model.enums).toEqual([{ name: 'mood', values: ['sad', 'ok', 'happy'] }]);
    expect(model.tables.find((t) => t.name === 'people')?.indexes).toBeUndefined();
    expect(model.tables.find((t) => t.name === 'happy_people')?.kind).toBe('view');
  });
});
