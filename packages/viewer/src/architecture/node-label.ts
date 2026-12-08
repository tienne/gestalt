/**
 * 노드마다 쉬운 이름과 기술 용어를 한 쌍으로 단다. 쉬운 이름은 displayName, 기술 용어는 label이다.
 * 어느 쪽을 크게 보일지는 explain audience가 정한다.
 *
 * 만나게 될 용어 칩의 뜻풀이는 explain의 terms.ts가 뽑는다. 사전을 따로 두지 않고 노드 설명에서
 * 용어를 뽑은 뒤 그 용어를 풀어 준 문장을 뜻풀이로 쓴다.
 */
import type { Audience } from '#engine/explain/audience.js';
import {
  coreTerms,
  extractTerms,
  findTermUses,
  sentenceSpans,
  type Term,
} from '#engine/explain/terms.js';
import type { ArchitectureNode } from './types.js';

export type LabelSide = 'plain' | 'technical';

export interface NodeLabel {
  nodeId: string;
  /** 쉬운 이름. displayName이 비면 label, 그것도 비면 id로 채운다 */
  plainName: string;
  /** 기술 용어. label이 비면 displayName, 그것도 비면 id로 채운다 */
  technicalTerm: string;
  emphasizedSide: LabelSide;
}

/**
 * 기술 용어를 크게 보일 audience. 개발자인 동료와 주니어만 코드 이름으로 길을 찾는다.
 * 나머지는 무슨 일을 하는 자리인지가 먼저라 쉬운 이름을 키운다
 */
const TECHNICAL_FIRST: ReadonlySet<Audience> = new Set<Audience>(['peer', 'junior']);

/** audience를 안 주면 지금까지처럼 쉬운 이름을 크게 보인다 */
export function emphasisFor(audience: Audience | undefined): LabelSide {
  return audience !== undefined && TECHNICAL_FIRST.has(audience) ? 'technical' : 'plain';
}

type LabelSource = Pick<ArchitectureNode, 'id' | 'label' | 'displayName'>;

/**
 * 두 이름을 늘 다 채워서 낸다. displayName이 없는 예전 IR도 카드에 빈 쪽이 안 생기게
 * 반대쪽 값이나 id로 메운다. 원래 빈 쪽이 있었는지는 missingLabelSides로 따로 본다
 */
export function nodeLabel(node: LabelSource, audience?: Audience): NodeLabel {
  const plain = node.displayName?.trim() ?? '';
  const technical = node.label.trim();
  return {
    nodeId: node.id,
    plainName: plain || technical || node.id,
    technicalTerm: technical || plain || node.id,
    emphasizedSide: emphasisFor(audience),
  };
}

/** IR에 원래 비어 있던 쪽. nodeLabel이 메우기 전 값을 본다 */
export function missingLabelSides(
  node: Pick<ArchitectureNode, 'label' | 'displayName'>,
): LabelSide[] {
  const out: LabelSide[] = [];
  if ((node.displayName?.trim() ?? '') === '') out.push('plain');
  if (node.label.trim() === '') out.push('technical');
  return out;
}

export interface NodeLabelMissingWarning {
  code: 'NODE_LABEL_MISSING';
  message: string;
  plainMissing: string[];
  technicalMissing: string[];
}

/**
 * 쉬운 이름이나 기술 용어를 IR에 안 적은 노드. 카드는 nodeLabel이 메워서 그리므로 렌더를
 * 막지 않고 고칠 자리만 알린다. 코드마다 한 건으로 묶는다
 */
export function nodeLabelWarnings(
  nodes: readonly ArchitectureNode[],
  drawableNodeIds: ReadonlySet<string>,
): NodeLabelMissingWarning[] {
  const plainMissing: string[] = [];
  const technicalMissing: string[] = [];
  for (const n of nodes) {
    if (!drawableNodeIds.has(n.id)) continue;
    const missing = missingLabelSides(n);
    if (missing.includes('plain')) plainMissing.push(n.id);
    if (missing.includes('technical')) technicalMissing.push(n.id);
  }
  if (plainMissing.length === 0 && technicalMissing.length === 0) return [];
  const parts = [
    ...(plainMissing.length > 0
      ? [`쉬운 이름(displayName)이 빈 노드 ${plainMissing.length}개`]
      : []),
    ...(technicalMissing.length > 0
      ? [`기술 용어(label)가 빈 노드 ${technicalMissing.length}개`]
      : []),
  ];
  return [
    {
      code: 'NODE_LABEL_MISSING',
      message: `${parts.join(', ')}가 있다. 카드는 반대쪽 이름으로 메워 그리니 둘 다 채운다.`,
      plainMissing: plainMissing.sort(),
      technicalMissing: technicalMissing.sort(),
    },
  ];
}

/**
 * 카드에 찍을 큰 이름과 작은 이름. 두 값이 같으면 같은 글자를 두 번 찍지 않는다
 */
export function cardNames(label: NodeLabel): { primary: string; secondary?: string } {
  if (label.plainName === label.technicalTerm) return { primary: label.plainName };
  return label.emphasizedSide === 'technical'
    ? { primary: label.technicalTerm, secondary: label.plainName }
    : { primary: label.plainName, secondary: label.technicalTerm };
}

export const TERM_CHIP_SOURCE = 'engine/explain/terms';

export interface TermChip {
  term: string;
  /** 그 용어를 풀어 준 문장 */
  gloss: string;
  /** 뜻풀이를 뽑은 모듈. 사전을 새로 만들지 않았다는 걸 결과에 남긴다 */
  sourceModule: typeof TERM_CHIP_SOURCE;
}

const DEFAULT_CHIP_LIMIT = 8;

/**
 * 글에서 핵심 용어를 뽑고 그 용어를 풀어 준 첫 문장을 뜻풀이로 단다.
 * 풀어 준 문장이 없는 용어는 칩으로 안 낸다. 뜻 없는 칩은 처음 보는 사람에게 도움이 안 된다
 */
export function termChipsFromText(text: string, limit = DEFAULT_CHIP_LIMIT): TermChip[] {
  if (text.trim() === '') return [];
  const terms: Term[] = coreTerms(extractTerms(text).terms, Number.MAX_SAFE_INTEGER);
  const spans = sentenceSpans(text);
  const glossOf = new Map<string, string>();
  for (const use of findTermUses(text, terms)) {
    if (!use.glossed || glossOf.has(use.term)) continue;
    const span = spans.find((s) => use.index >= s.start && use.index < s.end);
    if (span !== undefined) glossOf.set(use.term, span.text.trim());
  }
  const chips: TermChip[] = [];
  for (const term of terms) {
    const gloss = glossOf.get(term.text);
    if (gloss === undefined) continue;
    chips.push({ term: term.text, gloss, sourceModule: TERM_CHIP_SOURCE });
    if (chips.length >= limit) break;
  }
  return chips;
}

/** 노드 설명과 레벨 요약을 한 글로 이어 칩을 뽑는다 */
export function termChipsForNodes(
  nodes: readonly Pick<ArchitectureNode, 'description' | 'summary'>[],
  limit = DEFAULT_CHIP_LIMIT,
): TermChip[] {
  const text = nodes
    .flatMap((n) => [n.description, n.summary])
    .filter((t): t is string => t !== undefined && t.trim() !== '')
    .join('\n');
  return termChipsFromText(text, limit);
}
