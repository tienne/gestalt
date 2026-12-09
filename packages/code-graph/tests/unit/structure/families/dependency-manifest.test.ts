import { describe, expect, it } from 'vitest';
import { dependencyManifestExtractors } from '#code-graph/structure/families/dependency-manifest.js';
import { parseDocument } from '#code-graph/structure/serialize.js';
import type { StructureDocument } from '#code-graph/structure/types.js';
import { expectFixtureMatches, extractFixture } from '../../../helpers/structure-fixture.js';

function byId(id: string) {
  const ex = dependencyManifestExtractors.find((e) => e.id === id);
  if (!ex) throw new Error(`${id} 추출기가 없습니다`);
  return ex;
}

async function doc(id: string): Promise<StructureDocument> {
  return parseDocument(await extractFixture(byId(id)));
}

function edges(d: StructureDocument): string[] {
  return d.relations.map((r) => `${r.from} -> ${r.to} ${JSON.stringify(r.attributes)}`);
}

function attrsOf(d: StructureDocument, id: string): unknown {
  return d.items.find((i) => i.id === id)?.attributes;
}

describe('의존 매니페스트 묶음', () => {
  it.each(dependencyManifestExtractors.map((e) => [e.id, e] as const))(
    '%s fixture 출력이 기대 JSON과 같다',
    async (_id, ex) => {
      await expectFixtureMatches(ex);
    },
  );

  it('묶음의 항목 종류와 관계 종류가 같다', async () => {
    for (const ex of dependencyManifestExtractors) {
      const d = await doc(ex.id);
      expect(new Set(d.items.map((i) => i.kind)), ex.id).toEqual(
        new Set(['dep-project', 'dep-package'].filter((k) => d.items.some((i) => i.kind === k))),
      );
      expect(new Set(d.relations.map((r) => r.kind)), ex.id).toEqual(new Set(['depends-on']));
    }
  });

  it('cargo: 워크스페이스 크레이트끼리는 프로젝트로 잇고 dev 의존을 갈래로 남긴다', async () => {
    const d = await doc('cargo-dependencies');
    expect(edges(d)).toContain(
      'dep-project:acme-app -> dep-project:acme-core {"range":"*","scopes":["normal"]}',
    );
    expect(edges(d)).toContain(
      'dep-project:acme-app -> dep-package:insta {"range":"^1.34","scopes":["dev"]}',
    );
    expect(edges(d)).toContain(
      'dep-package:serde -> dep-package:serde_derive {"scopes":["normal"]}',
    );
    expect(attrsOf(d, 'dep-package:serde')).toEqual({ source: 'registry', version: '1.0.203' });
  });

  it('swift: Package.swift를 실행하지 않고 타깃과 제품 의존, resolved 버전을 읽는다', async () => {
    const d = await doc('swift-package-dependencies');
    expect(edges(d)).toContain(
      'dep-project:AcmeKitTests -> dep-package:swift-snapshot-testing {"scopes":["test"]}',
    );
    expect(edges(d)).toContain('dep-project:AcmeKit -> dep-project:AcmeCore {"scopes":["normal"]}');
    expect(attrsOf(d, 'dep-package:swift-collections')).toMatchObject({ version: '1.1.4' });
  });

  it('xcode: 타깃 의존과 Swift 패키지 제품 의존을 낸다', async () => {
    const d = await doc('xcode-modules');
    expect(edges(d)).toEqual([
      'dep-project:AcmeApp -> dep-package:Alamofire {"range":"5.9.0","scopes":["normal"]}',
      'dep-project:AcmeApp -> dep-project:AcmeUI {"scopes":["normal"]}',
    ]);
  });

  it('nuget: 프로젝트 참조와 전이 패키지를 낸다', async () => {
    const d = await doc('nuget-dependencies');
    expect(edges(d)).toContain(
      'dep-project:Api -> dep-package:Serilog {"range":"[3.1.1, )","scopes":["net8.0"]}',
    );
    expect(edges(d)).toContain('dep-project:Api -> dep-project:Domain {"scopes":["normal"]}');
    expect(edges(d)).toContain(
      'dep-package:Serilog -> dep-package:System.Diagnostics.DiagnosticSource {"range":"7.0.2","scopes":["normal"]}',
    );
  });

  it('python: 이름을 정규화하고 uv.lock 버전과 그룹을 남긴다', async () => {
    const d = await doc('python-dependencies');
    expect(attrsOf(d, 'dep-package:sqlalchemy')).toMatchObject({ version: '2.0.31' });
    expect(edges(d)).toContain(
      'dep-project:acme-service -> dep-package:prometheus-client {"range":">=0.20","scopes":["optional:metrics"]}',
    );
    expect(edges(d)).toContain(
      'dep-project:acme-service -> dep-package:pytest {"range":">=8","scopes":["dev"]}',
    );
    expect(edges(d)).toContain('dep-package:fastapi -> dep-package:pydantic {"scopes":["normal"]}');
  });

  it('bundler: 플랫폼 꼬리를 뗀 버전과 PATH gem을 프로젝트로 낸다', async () => {
    const d = await doc('bundler-dependencies');
    expect(attrsOf(d, 'dep-package:nokogiri')).toMatchObject({ version: '1.16.6' });
    expect(d.items.find((i) => i.id === 'dep-project:acme_tools')).toBeDefined();
    expect(edges(d)).toContain(
      'dep-project:acme_tools -> dep-package:rspec {"range":">= 3.12, < 4","scopes":["normal"]}',
    );
  });

  it('go: indirect와 replace, exclude를 구분한다', async () => {
    const d = await doc('go-dependencies');
    expect(edges(d)).toContain(
      'dep-project:example.com/acme/service -> dep-package:gopkg.in/yaml.v3 {"range":"v3.0.1","scopes":["indirect"]}',
    );
    expect(attrsOf(d, 'dep-package:golang.org/x/sync')).toMatchObject({
      source: 'replace:../forks/sync',
    });
    expect(edges(d)).toContain(
      'dep-project:example.com/acme/service -> dep-package:github.com/go-chi/chi/v5 {"ranges":["v5.0.11","v5.0.12"],"scopes":["direct","exclude"]}',
    );
  });

  it('mix: mix.exs의 only 갈래와 mix.lock의 전이 의존을 낸다', async () => {
    const d = await doc('mix-dependencies');
    expect(edges(d)).toContain(
      'dep-project:acme -> dep-package:credo {"range":"~> 1.7","scopes":["dev,test"]}',
    );
    expect(edges(d)).toContain(
      'dep-package:ecto_sql -> dep-package:postgrex {"range":"~> 0.16","scopes":["optional"]}',
    );
    expect(attrsOf(d, 'dep-package:phoenix')).toMatchObject({
      source: 'https://github.com/phoenixframework/phoenix.git',
    });
  });

  it('openrewrite: 가장 늦은 실행의 테이블만 읽고 표시명 머리글도 받는다', async () => {
    const d = await doc('openrewrite-data-tables');
    const names = d.items.map((i) => i.name);
    expect(names).not.toContain('src/main/java/com/acme/OldService.java');
    expect(names).not.toContain('java.util');
    expect(edges(d)).toContain(
      'dep-project:src/main/java/com/acme/OrderController.java -> dep-package:com.fasterxml.jackson.databind {"scopes":["uses"]}',
    );
    expect(edges(d)).toContain(
      'dep-project:project:orders -> dep-package:org.junit.jupiter:junit-jupiter {"scopes":["Test"]}',
    );
  });
});
