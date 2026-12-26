import type { ExecuteSession, PublicApiAddition } from '#core/core/types.js';

/** 호스트가 낸 더할 이름 하나. 시각은 서버가 붙인다 */
export type PublicApiAdditionInput = Pick<PublicApiAddition, 'name' | 'reason'>;

/** 괄호로 묶인 자리를 안쪽부터 지운다. 시그니처 안의 쉼표와 공백은 이름을 여러 개 묶은 게 아니다 */
function withoutGroups(name: string): string {
  let rest = name;
  for (const group of [/\([^()]*\)|\[[^[\]]*\]/g, /<[^<>]*>/g]) {
    for (let prev = ''; prev !== rest; ) {
      prev = rest;
      rest = rest.replace(group, '');
    }
  }
  return rest;
}

/**
 * 이름 하나로 읽을 수 없는 값인지 본다. 판정은 글자 그대로 맞춰서 `solo#*`를 받아도 덮는 게 없다.
 * 그래도 받아 주면 한꺼번에 허용된 줄 알고 넘어간다. 시그니처가 붙은 이름은 `operator *(N.C, N.C)`처럼
 * 같은 글자를 이름으로 쓴다
 */
function coversManyNames(name: string): boolean {
  const rest = withoutGroups(name);
  if (rest.includes(',') || /(?:[#./]|::)$/.test(name)) return true;
  if (/[)\]]$/.test(name)) return false;
  return /[*?{}|]/.test(name) || /\s/.test(rest);
}

/** 지금 이 세션에 이름을 더할 수 없는 이유. 더할 수 있으면 undefined다 */
export function whyCannotAddPublicApi(session: ExecuteSession): string | undefined {
  const plan = session.executionPlan;
  if (session.status === 'planning' || !plan) {
    return '아직 계획을 확정하지 않았어요. continuity 단계의 plannedStructure.publicApi에 적고 plan_complete를 부르세요';
  }
  if (!plan.plannedStructure?.publicApi) {
    return '확정한 계획에 plannedStructure.publicApi가 없어서 공개 API 대조를 안 해요. 더할 필요가 없어요';
  }
  // 주문에는 계획만 실려서 워커 세션이 더한 이름을 모른다
  if (session.conductorPlan && !session.assignedWorktree) {
    return '컨덕터 주문으로 넘길 계획이에요. 주문을 받은 워커 세션에서 더하세요';
  }
  if (session.terminationReason) return '이미 끝낸 실행이에요';
  if (session.status === 'plan_complete') return undefined;
  if (session.status === 'executing') {
    // 구조 검사를 지난 뒤라 여기서 더한 이름은 대조를 안 거치고 끝난다
    return session.evaluateStage === 'contextual'
      ? '구조 검사를 이미 통과해서 지금 더하면 대조하지 못해요. evaluate를 sessionId만으로 다시 불러 구조 검사부터 시작한 뒤 더하세요'
      : undefined;
  }
  const failedStructural = session.structuralResult?.allPassed === false;
  if (session.status === 'completed' && failedStructural) return undefined;
  return `세션 상태가 "${session.status}"라 더할 수 없어요`;
}

/** 앞뒤 공백을 뗀 항목과 거절할 이유. 이유가 하나라도 있으면 부르는 쪽은 아무것도 저장하지 않는다 */
export function checkPublicApiAdditions(
  session: ExecuteSession,
  inputs: readonly PublicApiAdditionInput[],
): { additions: PublicApiAdditionInput[]; problems: string[] } {
  const additions = inputs.map(({ name, reason }) => ({
    name: name.trim(),
    reason: reason.trim(),
  }));
  const planned = new Set(session.executionPlan?.plannedStructure?.publicApi);
  const added = new Set(session.publicApiAdditions?.map((a) => a.name));
  const seen = new Set<string>();
  const problems: string[] = additions.length > 0 ? [] : ['더할 이름이 없어요'];
  additions.forEach(({ name, reason }, i) => {
    const label = name || `${i + 1}번째 항목`;
    if (!name) problems.push(`${label}: 이름이 비었어요`);
    else if (coversManyNames(name)) {
      problems.push(`${label}: 와일드카드나 묶음 말고 이름을 하나씩 적으세요`);
    } else if (planned.has(name)) problems.push(`${label}: 계획에 이미 있어요`);
    else if (added.has(name)) problems.push(`${label}: 이미 더한 이름이라 못 바꿔요`);
    else if (seen.has(name)) problems.push(`${label}: 같은 이름을 두 번 적었어요`);
    if (!reason) problems.push(`${label}: 더하는 이유를 적으세요`);
    seen.add(name);
  });
  return { additions, problems };
}
