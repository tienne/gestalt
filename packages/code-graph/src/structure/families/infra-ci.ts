import type { Extractor } from '../extractor.js';
import { githubAgenticWorkflowsExtractor } from './infra-agentic.js';
import { aspireAppModelExtractor } from './infra-aspire.js';
import { azureWhatIfExtractor } from './infra-azure.js';
import { tetragonPoliciesExtractor } from './infra-tetragon.js';
import { terraformInfrastructureExtractor, terraformModulesExtractor } from './infra-terraform.js';

/** 인프라와 CI 묶음. PR 1의 github-actions 추출기는 자기 모양을 그대로 쓰므로 여기 안 넣는다 */
export const infraCiExtractors: readonly Extractor[] = [
  aspireAppModelExtractor,
  azureWhatIfExtractor,
  githubAgenticWorkflowsExtractor,
  terraformInfrastructureExtractor,
  terraformModulesExtractor,
  tetragonPoliciesExtractor,
];
