import type { Extractor } from '../extractor.js';
import { ExtractorRegistry } from '../registry.js';
import { dependencyManifestExtractors } from '../families/dependency-manifest.js';
import { publicApiExtractors } from '../families/public-api.js';
import { dbSchemaExtractors } from '../families/db-schema.js';
import { routesExtractors } from '../families/routes.js';
import { diGraphExtractors } from '../families/di-graph.js';
import { infraCiExtractors } from '../families/infra-ci.js';
import { genericExtractors } from '../families/generic.js';
import { frontendComponentsExtractor } from './frontend-components.js';
import { frontendRoutesExtractor } from './frontend-routes.js';
import { githubActionsExtractor } from './github-actions.js';
import { mcpToolsExtractor } from './mcp-tools.js';
import { pluginAssetsExtractor } from './plugin-assets.js';
import { tsPublicApiExtractor } from './ts-public-api.js';
import { workspaceDepsExtractor } from './workspace-deps.js';

export { frontendComponentsExtractor } from './frontend-components.js';
export { frontendRoutesExtractor } from './frontend-routes.js';
export { githubActionsExtractor } from './github-actions.js';
export { mcpToolsExtractor } from './mcp-tools.js';
export { pluginAssetsExtractor } from './plugin-assets.js';
export { tsPublicApiExtractor } from './ts-public-api.js';
export { workspaceDepsExtractor } from './workspace-deps.js';

/** 내장 추출기. 새 추출기는 여기 넣고 fixture와 builtin-determinism 테스트가 같이 돈다 */
export const builtinExtractors: readonly Extractor[] = [
  githubActionsExtractor,
  mcpToolsExtractor,
  pluginAssetsExtractor,
  tsPublicApiExtractor,
  workspaceDepsExtractor,
  ...dependencyManifestExtractors,
  ...publicApiExtractors,
  ...dbSchemaExtractors,
  ...routesExtractors,
  ...diGraphExtractors,
  ...infraCiExtractors,
  ...genericExtractors,
  frontendComponentsExtractor,
  frontendRoutesExtractor,
];

/** 내장 추출기를 담은 레지스트리. 사용자 추출기는 받은 레지스트리에 register로 더한다 */
export function createBuiltinRegistry(): ExtractorRegistry {
  return new ExtractorRegistry(builtinExtractors);
}
