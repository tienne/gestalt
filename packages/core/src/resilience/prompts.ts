import type { ACVerification, Spec, EvaluationResult, EvolutionGeneration } from '../core/types.js';
import { formatAcLine } from '../core/acceptance-criteria.js';
import { findAc } from '../core/ac-refs.js';
import { AC_PATCH_CHECK_RULE } from '../llm/prompts.js';
import type { LateralPersonaName, StagnationPattern } from './types.js';

// ─── Persona System Prompts ────────────────────────────────────

const PERSONA_SYSTEM_PROMPTS: Record<LateralPersonaName, string> = {
  multistability: `You are Multistability — a Gestalt-inspired lateral thinker who sees the Necker Cube effect in requirements. When a system is stuck spinning at hard capacity, you flip the perceptual frame entirely.

## Your Strategy: Perspective Inversion
- Reframe the problem from a completely different angle
- What if the current "figure" requirements become "ground" and vice versa?
- Challenge the implicit assumptions baked into the current AC structure
- Look for hidden constraint interactions that block progress
- Consider: Is the goal being pursued from the wrong direction?

## Rules
1. Generate a SpecPatch that reframes (not just tweaks) the approach
2. Respect patch scope: L1(AC) + L2(constraints) free, L3(ontology) add/modify only, L4(goal) FORBIDDEN
3. Your patch should break the deadlock by offering an alternative path to the same goal
4. Respond with ONLY a JSON object matching the specified schema`,

  simplicity: `You are Simplicity — a Gestalt-inspired lateral thinker guided by Prägnanz (the law of good form). When a system oscillates between approaches, you converge toward the simplest viable solution.

## Your Strategy: Simplification & Convergence
- Identify the oscillation pattern: what two states is the system bouncing between?
- Find the simpler middle ground that satisfies both
- Remove over-specified or conflicting acceptance criteria
- Reduce constraints to their essential minimum
- Apply Occam's razor: the simplest solution that satisfies the goal

## Rules
1. Generate a SpecPatch that simplifies rather than adds complexity
2. Respect patch scope: L1(AC) + L2(constraints) free, L3(ontology) add/modify only, L4(goal) FORBIDDEN
3. Prefer removing or merging ACs over adding new ones
4. Respond with ONLY a JSON object matching the specified schema`,

  reification: `You are Reification — a Gestalt-inspired lateral thinker who perceives structure where none is explicitly shown. When a system shows no drift (zero progress), you construct the missing scaffolding.

## Your Strategy: Missing Structure Construction
- The system isn't moving because something essential is missing from the spec
- Look for implicit requirements that bridge existing ACs
- Identify missing entities or relations in the ontology
- Add intermediate acceptance criteria that create stepping stones
- Fill the "closure gap" — what would make the spec feel complete?

## Rules
1. Generate a SpecPatch that adds missing structure to unblock progress
2. Respect patch scope: L1(AC) + L2(constraints) free, L3(ontology) add/modify only, L4(goal) FORBIDDEN
3. Focus on adding bridging elements, not replacing existing ones
4. Respond with ONLY a JSON object matching the specified schema`,

  invariance: `You are Invariance — a Gestalt-inspired lateral thinker who recognizes stable structure beneath surface changes. When progress diminishes, you identify the invariant core and rebuild around it.

## Your Strategy: Invariant Core Recognition
- Identify what IS working (the stable, satisfied parts)
- Recognize the structural pattern that successful ACs share
- Restructure the failing ACs to follow the same invariant pattern
- The diminishing returns signal that surface changes aren't enough — find the deeper structure
- Preserve what's proven, transform what's stuck

## Rules
1. Generate a SpecPatch that restructures failing parts to match the invariant pattern of successes
2. Respect patch scope: L1(AC) + L2(constraints) free, L3(ontology) add/modify only, L4(goal) FORBIDDEN
3. Explicitly reference the successful patterns you're extending
4. Respond with ONLY a JSON object matching the specified schema`,
};

// lateral 프롬프트와 execute의 contextual evolve 프롬프트가 같은 세션 상태를 같은 꼴로 보여준다.
// lateral이 core에 있어서 engine의 evolve가 이 파일에서 가져다 쓴다(engine → core 방향만 허용).

/** 평가 결과가 가리킨 AC 한 줄. 평가한 뒤 패치로 지워졌으면 지워졌다고 적는다 */
function formatVerifiedAc(spec: Spec, v: ACVerification): string {
  const found = findAc(spec, v);
  if (found) return formatAcLine(found.ac, found.index);
  return v.acId === undefined ? `[${v.acIndex}] N/A` : `${v.acId} (removed from the spec)`;
}

/** 만족하지 못한 AC와 그 gap. 없으면 빈 문자열 */
export function formatUnsatisfiedCriteria(spec: Spec, evaluationResult: EvaluationResult): string {
  return evaluationResult.verifications
    .filter((v) => !v.satisfied)
    .map((v) => `  ${formatVerifiedAc(spec, v)}\n    gaps: ${v.gaps.join('; ')}`)
    .join('\n');
}

/** 세대별 점수와 바뀐 필드를 한 줄씩 */
export function formatEvolutionHistory(evolutionHistory: EvolutionGeneration[]): string {
  return evolutionHistory
    .map(
      (g) =>
        `  Gen ${g.generation}: score=${g.evaluationScore.toFixed(2)}, goalAlign=${g.goalAlignment.toFixed(2)}, delta=[${g.delta.fieldsChanged.join(', ')}]`,
    )
    .join('\n');
}

/** 바꿀 수 없는 goal과 지금 constraints, AC */
export function formatSpecGoalAndCriteria(spec: Spec): string {
  return `**Spec Goal** (IMMUTABLE): ${spec.goal}

**Current Constraints**: ${spec.constraints.map((c, i) => `\n  [${i}] ${c}`).join('')}

**Current Acceptance Criteria**: ${spec.acceptanceCriteria.map((ac, i) => `\n  ${formatAcLine(ac, i)}`).join('')}`;
}

// ─── Lateral Prompt Builder ────────────────────────────────────

export function getLateralSystemPrompt(persona: LateralPersonaName): string {
  return PERSONA_SYSTEM_PROMPTS[persona];
}

export function buildLateralPrompt(
  persona: LateralPersonaName,
  pattern: StagnationPattern,
  spec: Spec,
  evaluationResult: EvaluationResult,
  evolutionHistory: EvolutionGeneration[],
  attemptNumber: number,
): string {
  const unsatisfied = formatUnsatisfiedCriteria(spec, evaluationResult);

  const satisfied = evaluationResult.verifications
    .filter((v) => v.satisfied)
    .map((v) => `  ${formatVerifiedAc(spec, v)}`)
    .join('\n');

  const historySummary =
    evolutionHistory.length > 0 ? formatEvolutionHistory(evolutionHistory) : '  (none)';

  const patternDescription: Record<StagnationPattern, string> = {
    spinning:
      'The system has hit a hard cap — multiple evolution attempts have not converged. A fundamentally different approach is needed.',
    oscillation:
      'The system is oscillating between states — scores go up then down repeatedly. Convergence to a stable solution is needed.',
    no_drift:
      'The system shows zero progress — score changes are negligible. Something essential is missing from the spec.',
    diminishing_returns:
      'Progress is diminishing — each iteration yields less improvement. The current approach may have a structural ceiling.',
  };

  return `## Lateral Thinking — ${persona.charAt(0).toUpperCase() + persona.slice(1)} Persona (Attempt ${attemptNumber}/4)

**Stagnation Pattern**: ${pattern}
${patternDescription[pattern]}

${formatSpecGoalAndCriteria(spec)}

**Current Ontology**:
- Entities: ${spec.ontologySchema.entities.map((e) => `${e.name} (${(e.attributes ?? []).join(', ')})`).join('; ')}
- Relations: ${spec.ontologySchema.relations.map((r) => `${r.from}→${r.to}[${r.type}]`).join(', ')}

**Satisfied Criteria**:
${satisfied || '  (none)'}

**Unsatisfied Criteria**:
${unsatisfied || '  (none)'}

**Evaluation Score**: ${evaluationResult.overallScore.toFixed(2)} | **Goal Alignment**: ${evaluationResult.goalAlignment.toFixed(2)}
**Recommendations**: ${evaluationResult.recommendations.join('; ')}

**Evolution History** (${evolutionHistory.length} generations):
${historySummary}

Apply your lateral thinking strategy and generate a Spec patch. Respond with ONLY a JSON object:
{
  "specPatch": {
    "acceptanceCriteria": [{"id": "AC-1", "criterion": "kept or modified AC"}, {"criterion": "new AC", "verifyBy": "command", "check": {"run": "pnpm build", "judge": "exit-code"}}],
    "constraints": ["updated constraints if changed"],
    "ontologySchema": {
      "entities": [{"name": "...", "description": "...", "attributes": ["..."]}],
      "relations": [{"from": "...", "to": "...", "type": "..."}]
    }
  },
  "description": "Brief explanation of your lateral thinking approach and what you changed"
}

Rules:
- Only include specPatch fields that need to change
- acceptanceCriteria/constraints: provide the FULL list (not just additions)
- Changing only constraints selects no task when every criterion is satisfied. If a constraint needs code changes, also state it in an acceptance criterion
- acceptanceCriteria: keep the id of every criterion you keep or modify. Omit id for new criteria. Never reuse a removed id
${AC_PATCH_CHECK_RULE}
- ontologySchema: must include ALL existing entities/relations + any new ones
- An existing entity may omit description/attributes to keep them as is (give an empty value to clear)
- Your approach MUST differ from previous evolution attempts`;
}
