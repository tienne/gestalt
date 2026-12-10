import type { Extractor, ExtractorContext } from '../extractor.js';
import { relationId, stableId } from '../stable-id.js';
import type { ExtractedStructure, JsonValue, StructureItem, StructureRelation } from '../types.js';
import { asString, isRecord, readYaml, sortedUnique, stringList } from './shared.js';

/** `on:`은 문자열, 목록, 맵 셋 다 된다. 이벤트 이름만 모은다 */
function triggersOf(on: unknown): string[] {
  if (isRecord(on)) return sortedUnique(Object.keys(on));
  return sortedUnique(stringList(on));
}

/** runs-on은 문자열, 목록, `{ group, labels }` 맵이 다 된다. 비교할 수 있게 JSON 값으로 남긴다 */
function toJson(value: unknown): JsonValue | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (Array.isArray(value)) return value.map((v) => toJson(v) ?? null);
  if (isRecord(value)) {
    const out: Record<string, JsonValue> = {};
    for (const [k, v] of Object.entries(value)) {
      const j = toJson(v);
      if (j !== undefined) out[k] = j;
    }
    return out;
  }
  return String(value);
}

/** 스텝은 순서가 뜻이 있어서 정렬하지 않는다. run 본문은 담지 않는다 */
function stepLabel(step: unknown): string {
  if (!isRecord(step)) return 'unknown';
  const uses = asString(step['uses']);
  if (uses) return uses;
  const name = asString(step['name']);
  if (name) return `name:${name}`;
  return step['run'] !== undefined ? 'run' : 'unknown';
}

function extract(ctx: ExtractorContext): ExtractedStructure {
  const items: StructureItem[] = [];
  const relations: StructureRelation[] = [];

  for (const file of ctx.files) {
    const doc = readYaml(ctx.source, file);
    if (!isRecord(doc)) continue;
    const workflowId = stableId('gha-workflow', file);
    items.push({
      id: workflowId,
      kind: 'gha-workflow',
      name: asString(doc['name']) ?? file,
      path: file,
      attributes: { triggers: triggersOf(doc['on']) },
    });

    const jobs = isRecord(doc['jobs']) ? doc['jobs'] : {};
    const jobIds = new Set(Object.keys(jobs));
    for (const [jobKey, job] of Object.entries(jobs)) {
      if (!isRecord(job)) continue;
      const jobId = stableId('gha-job', file, jobKey);
      const needs = sortedUnique(stringList(job['needs']));
      const attributes: Record<string, JsonValue> = {
        needs,
        steps: Array.isArray(job['steps']) ? job['steps'].map(stepLabel) : [],
      };
      const runsOn = toJson(job['runs-on']);
      if (runsOn !== undefined) attributes['runsOn'] = runsOn;
      const uses = asString(job['uses']);
      if (uses) attributes['uses'] = uses;
      const condition = job['if'];
      if (condition !== undefined) attributes['if'] = String(condition);

      items.push({
        id: jobId,
        kind: 'gha-job',
        name: asString(job['name']) ?? jobKey,
        path: file,
        attributes,
      });
      relations.push({
        id: relationId('contains', workflowId, jobId),
        kind: 'contains',
        from: workflowId,
        to: jobId,
        attributes: {},
      });
      for (const need of needs) {
        // 없는 잡을 needs로 걸면 워크플로가 안 돈다. 관계는 안 긋고 needs 속성에만 남긴다
        if (!jobIds.has(need)) continue;
        const target = stableId('gha-job', file, need);
        relations.push({
          id: relationId('needs', jobId, target),
          kind: 'needs',
          from: jobId,
          to: target,
          attributes: {},
        });
      }
    }
  }
  return { items, relations };
}

/** GitHub Actions 워크플로의 트리거와 잡, 잡 사이의 needs */
export const githubActionsExtractor: Extractor = {
  id: 'github-actions',
  family: 'infra-ci',
  riskTier: 'read-only',
  description: 'GitHub Actions 워크플로와 잡, needs 관계',
  sources: ['.github/workflows/*.yml', '.github/workflows/*.yaml'],
  version: 1,
  extract,
};
