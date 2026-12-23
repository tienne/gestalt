import type { AcChanges, Spec, SpecPatch, SpecDelta } from '#core/core/types.js';
import { maxAcIdNumber, mergeCriteriaPatch } from '../spec/acceptance-criteria.js';

/** 재실행 대상과 프롬프트가 보는 스펙 변경 */
export type SpecChanges = Pick<SpecDelta, 'fieldsChanged' | 'acChanges'>;

/**
 * Spec Patch Applier — 검증 완료된 패치를 현재 Spec에 머지한다.
 *
 * 반환: { newSpec, delta }
 *   - newSpec: 패치 적용된 새 Spec (원본 불변)
 *   - delta: 변경 필드 목록 + Jaccard similarity. AC를 고친 패치면 추가, 삭제, 수정된 AC id(acChanges)도 싣는다
 *
 * 새 AC 번호는 idFloor보다 큰 값부터 매긴다. 지운 id를 다시 쓰지 않게 진화 이력까지 본 값(computeAcIdFloor)을 넘긴다.
 * 빼면 현재 스펙의 가장 큰 번호를 쓴다.
 */
export function applySpecPatch(
  currentSpec: Spec,
  patch: SpecPatch,
  generation: number,
  idFloor: number = maxAcIdNumber([currentSpec]),
): { newSpec: Spec; delta: SpecDelta } {
  let acChanges: AcChanges | undefined;
  const fieldsChanged: string[] = [];
  const newSpec: Spec = structuredClone(currentSpec);

  // L1: acceptanceCriteria
  if (patch.acceptanceCriteria) {
    const merged = mergeCriteriaPatch(
      currentSpec.acceptanceCriteria,
      patch.acceptanceCriteria,
      idFloor,
    );
    newSpec.acceptanceCriteria = merged.next;
    acChanges = merged.changes;
    fieldsChanged.push('acceptanceCriteria');
  }

  // L2: constraints
  if (patch.constraints) {
    newSpec.constraints = patch.constraints;
    fieldsChanged.push('constraints');
  }

  // L3: ontologySchema (add/modify only, validated upstream)
  if (patch.ontologySchema) {
    if (patch.ontologySchema.entities) {
      // description/attributes를 생략한 엔티티는 기존 값을 유지한다. 비우려면 빈 값을 명시한다.
      // spread({...existing, ...entity})를 쓰면 undefined 키가 기존 값을 덮어쓴다. 필드마다 ??로 합치는 이유다.
      // 원본 배열 참조가 newSpec으로 새지 않게 복제본에서 읽는다.
      const existingByName = new Map(newSpec.ontologySchema.entities.map((e) => [e.name, e]));
      newSpec.ontologySchema.entities = patch.ontologySchema.entities.map((entity) => {
        const existing = existingByName.get(entity.name);
        if (!existing) return entity;
        return {
          name: entity.name,
          description: entity.description ?? existing.description,
          attributes: entity.attributes ?? existing.attributes,
        };
      });
      fieldsChanged.push('ontologySchema.entities');
    }
    if (patch.ontologySchema.relations) {
      newSpec.ontologySchema.relations = patch.ontologySchema.relations;
      fieldsChanged.push('ontologySchema.relations');
    }
  }

  // Update metadata generation timestamp
  newSpec.metadata = {
    ...newSpec.metadata,
    generatedAt: new Date().toISOString(),
  };

  const similarity = computeSpecSimilarity(currentSpec, newSpec);

  return {
    newSpec,
    delta: {
      fieldsChanged,
      similarity,
      generation,
      ...(acChanges ? { acChanges } : {}),
    },
  };
}

/**
 * 이어서 낸 패치들의 변경을 하나로 합친다. 구간 안에서 더했다가 지운 AC는 없던 일로 본다.
 * AC를 바꿨는데 acChanges가 없는 옛 delta가 섞이면 무엇이 바뀌었는지 몰라 결과의 acChanges도 비운다.
 */
export function foldSpecChanges(deltas: readonly SpecDelta[]): SpecChanges {
  const fieldsChanged = [...new Set(deltas.flatMap((d) => d.fieldsChanged))];
  const added = new Set<string>();
  const removed = new Set<string>();
  const modified = new Set<string>();
  for (const { fieldsChanged: fields, acChanges } of deltas) {
    if (!acChanges) {
      if (fields.includes('acceptanceCriteria')) return { fieldsChanged };
      continue;
    }
    for (const id of acChanges.removed) {
      modified.delete(id);
      if (!added.delete(id)) removed.add(id);
    }
    for (const id of acChanges.added) added.add(id);
    for (const id of acChanges.modified) if (!added.has(id)) modified.add(id);
  }
  if (!fieldsChanged.includes('acceptanceCriteria')) return { fieldsChanged };
  return {
    fieldsChanged,
    acChanges: { added: [...added], removed: [...removed], modified: [...modified] },
  };
}

/**
 * Jaccard similarity between two Specs (token-level comparison of serialized content).
 */
function computeSpecSimilarity(a: Spec, b: Spec): number {
  const tokensA = tokenize(serializeComparable(a));
  const tokensB = tokenize(serializeComparable(b));

  if (tokensA.size === 0 && tokensB.size === 0) return 1;
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }

  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 1 : Math.round((intersection / union) * 1000) / 1000;
}

/**
 * Serialize comparable fields (exclude metadata/timestamps).
 */
function serializeComparable(spec: Spec): string {
  return JSON.stringify({
    goal: spec.goal,
    constraints: spec.constraints,
    // criterion과 테스트 이름, 실행할 명령만 비교한다. id와 verifyBy 같은 필드 이름이 토큰에 섞이면 유사도가
    // AC가 문자열이던 때와 달라진다
    acceptanceCriteria: spec.acceptanceCriteria.map((ac) => {
      const check = ac.verifyBy === 'command' ? ac.check.run : ac.check;
      return check === undefined ? ac.criterion : `${ac.criterion} ${check}`;
    }),
    ontologySchema: spec.ontologySchema,
  });
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9가-힣\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 1),
  );
}
