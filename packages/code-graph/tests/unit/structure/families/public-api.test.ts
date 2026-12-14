import { describe, expect, it } from 'vitest';
import {
  csharpFileSymbols,
  goFileSymbols,
  parseGoList,
  publicApiExtractors,
  rustType,
} from '#code-graph/structure/families/public-api.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import { expectFixtureMatches, extractFixture } from '../../../helpers/structure-fixture.js';

async function doc(id: string): Promise<StructureDocument> {
  const ex = publicApiExtractors.find((e) => e.id === id);
  if (!ex) throw new Error(`${id} 추출기가 없습니다`);
  return parseDocument(await extractFixture(ex));
}

const ids = (d: StructureDocument) => d.items.map((i) => i.id);
const signatureOf = (d: StructureDocument, id: string) =>
  d.items.find((i) => i.id === id)?.attributes['signature'];
const edges = (d: StructureDocument) => d.relations.map((r) => `${r.kind} ${r.from} -> ${r.to}`);

describe('공개 API 묶음', () => {
  it.each(publicApiExtractors.map((e) => [e.id, e] as const))(
    '%s fixture 출력이 기대 JSON과 같다',
    async (_id, ex) => {
      await expectFixtureMatches(ex);
    },
  );

  it('묶음의 항목 종류와 관계 종류가 같다', async () => {
    for (const ex of publicApiExtractors) {
      const d = await doc(ex.id);
      expect(new Set(d.items.map((i) => i.kind)), ex.id).toEqual(
        new Set(['api-entry', 'api-symbol']),
      );
      for (const r of d.relations) expect(['exports', 'declares'], ex.id).toContain(r.kind);
    }
  });

  it('rust: 공개 경로로 닿는 것만 담고 재내보내기와 고유 impl 메서드를 따라간다', async () => {
    const d = await doc('rust-public-api');
    expect(ids(d)).toContain('api-symbol:acme#slugify');
    expect(ids(d)).toContain('api-symbol:acme#store::Store::fetch');
    expect(ids(d)).not.toContain('api-symbol:acme#store::internal_only');
    expect(ids(d)).not.toContain('api-symbol:acme#store::Store::compact');
    expect(ids(d).some((id) => id.includes('private_helper'))).toBe(false);
    expect(ids(d).some((id) => id.endsWith('::load'))).toBe(false);
    expect(signatureOf(d, 'api-symbol:acme#store::Store::fetch')).toBe(
      'async fn fetch(&self, key: &str) -> Option<&T>',
    );
    expect(signatureOf(d, 'api-symbol:acme#store::Store')).toBe('struct Store<T> { name: String }');
    expect(edges(d)).toContain(
      'declares api-symbol:acme#store::Store -> api-symbol:acme#store::Store::new',
    );
  });

  it('rust: 타입 표현을 소스 꼴로 그린다', () => {
    expect(rustType({ tuple: [{ primitive: 'u8' }, { slice: { generic: 'T' } }] })).toBe(
      '(u8, [T])',
    );
    expect(rustType({ raw_pointer: { is_mutable: true, type: { primitive: 'u8' } } })).toBe(
      '*mut u8',
    );
    expect(rustType(null)).toBe('()');
  });

  it('go: go list의 Dir 대신 모듈 경로로 디렉토리를 찾고 main과 internal은 뺀다', async () => {
    const d = await doc('go-public-api');
    const entries = d.items.filter((i) => i.kind === 'api-entry').map((i) => i.id);
    expect(entries).toEqual(['api-entry:example.com/acme', 'api-entry:example.com/acme/store']);
    expect(ids(d)).toContain('api-symbol:example.com/acme/store#Store.Get');
    expect(ids(d)).not.toContain('api-symbol:example.com/acme/store#Store.reset');
    expect(ids(d)).not.toContain('api-symbol:example.com/acme#TestOnly');
  });

  it('go: 블록 선언과 struct, interface의 공개 멤버만 시그니처에 남긴다', () => {
    const syms = goFileSymbols(
      'package p\n\ntype (\n\tA struct {\n\t\tX int\n\t\ty int\n\t}\n\tb int\n)\n\nconst (\n\tOne, Two = 1, 2\n\tthree = 3\n)\n',
      'p',
      'p.go',
    );
    expect(syms.map((s) => [s.name, s.signature])).toEqual([
      ['A', 'type A struct { X int }'],
      ['One', 'const One'],
      ['Two', 'const Two'],
    ]);
  });

  it('go: 중괄호가 안 닫힌 type 뒤의 공개 선언도 따로 잡는다', () => {
    const syms = goFileSymbols('package p\n\ntype A struct {\n\tX int\nfunc B() {}\n', 'p', 'p.go');
    expect(syms.map((s) => [s.name, s.signature])).toEqual([
      ['A', 'type A struct { X int }'],
      ['B', 'func B()'],
    ]);
  });

  it('go: type 블록 안에서 중괄호가 안 닫혀도 뒤 멤버를 따로 잡는다', () => {
    const syms = goFileSymbols(
      'package p\n\ntype (\n\tA struct {\n\t\tx int\n\tB int\n)\n',
      'p',
      'p.go',
    );
    expect(syms.map((s) => [s.name, s.signature])).toEqual([
      ['A', 'type A struct { B int }'],
      ['B', 'type B int'],
    ]);
  });

  it('go: 이어 붙은 JSON 객체 스트림을 나눈다', () => {
    expect(parseGoList('{"A":"{"}\n{"B":[1]}').map((o) => Object.keys(o)[0])).toEqual(['A', 'B']);
  });

  it('swift: public과 open만 담고 오버로드를 시그니처로 나누며 경로를 레포 기준으로 바꾼다', async () => {
    const d = await doc('swift-public-api');
    const fetches = ids(d).filter((id) => id.includes('Client.fetch'));
    expect(fetches).toHaveLength(2);
    expect(ids(d).some((id) => id.includes('reset'))).toBe(false);
    expect(d.items.find((i) => i.id === 'api-symbol:AcmeKit#Item')?.path).toBe(
      'Sources/AcmeKit/Client.swift',
    );
  });

  it('dotnet: 프로젝트마다 public과 protected 선언만 담는다', async () => {
    const d = await doc('dotnet-public-api');
    const names = ids(d);
    expect(names).toContain('api-entry:Acme.Core');
    expect(names).not.toContain('api-entry:Acme.Core.Tests');
    expect(names).toContain(
      'api-symbol:Acme.Core#Acme.Core.Services.OrderService.Place(int, string)',
    );
    expect(names).toContain(
      'api-symbol:Acme.Core#Acme.Core.Services.OrderService.CanCancel(Order)',
    );
    expect(names).toContain('api-symbol:Acme.Core#Acme.Core.Services.IOrderService.Place(int)');
    expect(names).toContain('api-symbol:Acme.Core#Acme.Core.Services.OrderService.Options.Strict');
    expect(names.some((n) => /Audit|Reset|Cache|Hidden|hidden|Generated|_log/.test(n))).toBe(false);
    expect(
      signatureOf(d, 'api-symbol:Acme.Core#Acme.Core.Services.OrderService.OrderService(string)'),
    ).toBe('public OrderService(string name)');
    expect(signatureOf(d, 'api-symbol:Acme.Core#Acme.Core.Models.OrderState')).toBe(
      'public enum OrderState { Draft, Confirmed, Cancelled }',
    );
  });

  it('dotnet: 본문 안의 중괄호 문자열과 람다를 선언으로 읽지 않는다', () => {
    const syms = csharpFileSymbols(
      'namespace N { public class C { public void M() { var s = "}"; Action a = () => { }; } public int P => 1; } }',
      'E',
      'c.cs',
    );
    expect(syms.map((s) => s.name)).toEqual(['N.C', 'N.C.M()', 'N.C.P']);
  });
});
