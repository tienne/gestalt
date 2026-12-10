import type { Extractor, ExtractorFamily, ExtractorRiskTier } from '../extractor.js';

/**
 * 내장 추출기 목록. projections의 내장 추출기 41종을 일곱 묶음에 배정하고 어디서 들어왔는지 적는다.
 * sources와 설명은 추출기 정의에 이미 적혀 있으니 여기 다시 적지 않는다. 테스트가 이 표와 등록된 추출기를
 * 맞대어 보므로 추출기를 더하거나 묶음을 옮기면 여기도 고친다
 */
export interface CatalogEntry {
  id: string;
  family: ExtractorFamily;
  riskTier: ExtractorRiskTier;
  /** riskTier가 toolchain일 때 기본 명령 */
  toolchain?: string;
  /** projections에서 같은 일을 하는 추출기 ID. gestalt에만 있으면 없다 */
  projections?: string;
  /** 처음 들어온 PR */
  since: 'pr1' | 'pr3' | 'followup';
}

const ro = (
  id: string,
  family: ExtractorFamily,
  since: CatalogEntry['since'],
  projections: string | null = id,
): CatalogEntry => ({
  id,
  family,
  riskTier: 'read-only',
  since,
  ...(projections ? { projections } : {}),
});

const tc = (
  id: string,
  family: ExtractorFamily,
  toolchain: string,
  projections: string | null = id,
): CatalogEntry => ({
  id,
  family,
  riskTier: 'toolchain',
  toolchain,
  since: 'pr3',
  ...(projections ? { projections } : {}),
});

export const EXTRACTOR_CATALOG: readonly CatalogEntry[] = [
  ro('workspace-deps', 'dependency-manifest', 'pr1', 'workspace-dependencies'),
  ro('bundler-dependencies', 'dependency-manifest', 'pr3'),
  tc('cargo-dependencies', 'dependency-manifest', 'cargo'),
  ro('go-dependencies', 'dependency-manifest', 'pr3'),
  ro('mix-dependencies', 'dependency-manifest', 'pr3'),
  tc('nuget-dependencies', 'dependency-manifest', 'dotnet'),
  ro('openrewrite-data-tables', 'dependency-manifest', 'pr3'),
  ro('python-dependencies', 'dependency-manifest', 'pr3'),
  tc('swift-package-dependencies', 'dependency-manifest', 'swift'),
  ro('xcode-modules', 'dependency-manifest', 'pr3'),

  ro('ts-public-api', 'public-api', 'pr1', 'typescript-public-api'),
  ro('mcp-tools', 'public-api', 'pr1', null),
  ro('dotnet-public-api', 'public-api', 'pr3'),
  tc('go-public-api', 'public-api', 'go'),
  tc('rust-public-api', 'public-api', 'cargo'),
  tc('swift-public-api', 'public-api', 'swift'),

  ro('django-migrations', 'db-schema', 'pr3'),
  tc('django-schema', 'db-schema', 'python3'),
  ro('ecto-schema', 'db-schema', 'pr3'),
  tc('efcore-schema', 'db-schema', 'dotnet'),
  ro('go-orm-schema', 'db-schema', 'pr3'),
  ro('jpa-schema', 'db-schema', 'pr3'),
  ro('prisma-schema', 'db-schema', 'pr3'),
  ro('rails-schema', 'db-schema', 'pr3'),
  ro('typeorm-schema', 'db-schema', 'followup', null),
  ro('sequelize-schema', 'db-schema', 'followup', null),
  ro('mongoose-schema', 'db-schema', 'followup', null),

  ro('frontend-routes', 'routes', 'pr3', null),
  ro('nestjs-routes', 'routes', 'pr3', null),
  ro('openapi-spec', 'routes', 'pr3'),
  ro('phoenix-routes', 'routes', 'pr3'),
  ro('rails-routes', 'routes', 'pr3'),

  ro('dotnet-di', 'di-graph', 'pr3'),
  ro('nestjs-di', 'di-graph', 'pr3'),
  ro('spring-di', 'di-graph', 'pr3'),

  ro('github-actions', 'infra-ci', 'pr1', 'github-actions-jobs'),
  ro('aspire-app-model', 'infra-ci', 'pr3'),
  tc('azure-what-if', 'infra-ci', 'az'),
  ro('github-agentic-workflows', 'infra-ci', 'pr3'),
  tc('terraform-infrastructure', 'infra-ci', 'terraform'),
  ro('terraform-modules', 'infra-ci', 'pr3'),
  tc('tetragon-policies', 'infra-ci', 'helm'),

  ro('plugin-assets', 'generic', 'pr1', null),
  ro('code-statistics', 'generic', 'pr3'),
  ro('frontend-components', 'generic', 'pr3', null),
  tc('command-output', 'generic', 'command'),
  ro('renderer-scenarios', 'generic', 'pr3'),
  ro('repository-map', 'generic', 'pr3'),
  tc('scip-file-references', 'generic', 'scip'),
];

/** 표와 등록된 추출기가 어긋난 곳. 비었으면 맞는다 */
export function catalogMismatches(extractors: readonly Extractor[]): string[] {
  const out: string[] = [];
  const byId = new Map(extractors.map((e) => [e.id, e]));
  for (const entry of EXTRACTOR_CATALOG) {
    const ex = byId.get(entry.id);
    if (!ex) {
      out.push(`${entry.id}: 등록되지 않았습니다`);
      continue;
    }
    if (ex.family !== entry.family) out.push(`${entry.id}: 묶음 ${ex.family} (표 ${entry.family})`);
    if (ex.riskTier !== entry.riskTier) {
      out.push(`${entry.id}: riskTier ${ex.riskTier} (표 ${entry.riskTier})`);
    }
    if ((ex.toolchain ?? undefined) !== entry.toolchain && entry.riskTier === 'toolchain') {
      out.push(`${entry.id}: toolchain ${String(ex.toolchain)} (표 ${String(entry.toolchain)})`);
    }
  }
  const listed = new Set(EXTRACTOR_CATALOG.map((e) => e.id));
  for (const ex of extractors) {
    if (!listed.has(ex.id)) out.push(`${ex.id}: 표에 없습니다`);
  }
  return out;
}
