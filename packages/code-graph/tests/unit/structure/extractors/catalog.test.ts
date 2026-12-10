import { describe, expect, it } from 'vitest';
import { builtinExtractors } from '#code-graph/structure/extractors/index.js';
import { EXTRACTOR_CATALOG, catalogMismatches } from '#code-graph/structure/extractors/catalog.js';

/** projections 내장 추출기 목록(docs/reference/extractors.md 표 순서) */
const PROJECTIONS_EXTRACTORS = [
  'workspace-dependencies',
  'repository-map',
  'typescript-public-api',
  'rust-public-api',
  'go-public-api',
  'swift-public-api',
  'cargo-dependencies',
  'swift-package-dependencies',
  'xcode-modules',
  'nuget-dependencies',
  'python-dependencies',
  'bundler-dependencies',
  'go-dependencies',
  'mix-dependencies',
  'terraform-infrastructure',
  'terraform-modules',
  'azure-what-if',
  'aspire-app-model',
  'github-actions-jobs',
  'github-agentic-workflows',
  'tetragon-policies',
  'dotnet-public-api',
  'dotnet-di',
  'nestjs-di',
  'spring-di',
  'openrewrite-data-tables',
  'efcore-schema',
  'django-migrations',
  'django-schema',
  'code-statistics',
  'prisma-schema',
  'jpa-schema',
  'rails-schema',
  'rails-routes',
  'ecto-schema',
  'phoenix-routes',
  'go-orm-schema',
  'openapi-spec',
  'renderer-scenarios',
  'scip-file-references',
  'command-output',
];

describe('내장 추출기 목록', () => {
  it('등록된 추출기와 묶음, riskTier, 툴체인 이름이 같다', () => {
    expect(catalogMismatches(builtinExtractors)).toEqual([]);
  });

  it('projections 내장 추출기를 빠짐없이 하나씩 맡는다', () => {
    const mapped = EXTRACTOR_CATALOG.flatMap((e) => (e.projections ? [e.projections] : []));
    expect([...mapped].sort()).toEqual([...PROJECTIONS_EXTRACTORS].sort());
  });

  it('일곱 묶음이 모두 쓰이고 ID가 겹치지 않는다', () => {
    expect(new Set(EXTRACTOR_CATALOG.map((e) => e.family)).size).toBe(7);
    const ids = EXTRACTOR_CATALOG.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('표에 없는 추출기나 묶음이 다른 추출기를 짚는다', () => {
    const fake = { ...builtinExtractors[0]!, id: 'not-listed' };
    const moved = { ...builtinExtractors[0]!, family: 'generic' as const };
    expect(catalogMismatches([fake, moved])).toEqual(
      expect.arrayContaining([
        'not-listed: 표에 없습니다',
        expect.stringContaining('묶음 generic'),
      ]),
    );
  });
});
