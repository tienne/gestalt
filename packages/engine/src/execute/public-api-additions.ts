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
 * 줄바꿈이나 글자 방향을 바꾸는 문자처럼 화면에 보이는 글을 바꿔 놓는 문자. 이름과 이유는 평가 응답과
 * 구조 검사 출력에 그대로 실린다. 폭 없는 연결 문자(U+200C, U+200D)는 TS 식별자에 쓸 수 있고 이유에 적은
 * 이모지나 일부 문자 조합에도 들어가서 뺀다
 */
const UNSAFE = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** Swift 연산자. 이름이 기호뿐이고 매개변수 자리가 늘 `_:`다. 최상위면 `M#*(_:_:)`처럼 와일드카드와 닮는다 */
const SWIFT_OPERATOR = /(?:^|[#.])[^\p{L}\p{N}_\s#()[\]]+\((?:_:)+\)/u;

/**
 * 이름 하나로 읽을 수 없는 값인지 본다. 판정은 글자 그대로 맞춰서 `solo#*`를 받아도 덮는 게 없다.
 * 그래도 받아 주면 한꺼번에 허용된 줄 알고 넘어간다. 시그니처가 붙은 이름은 `operator *(N.C, N.C)`처럼
 * 같은 글자를 이름으로 쓴다
 */
function coversManyNames(name: string): boolean {
  const rest = withoutGroups(name);
  // 이름에 안 붙은 괄호 묶음이거나 괄호 짝이 안 맞는다
  if (/^(?:[[({]|<[^<>]*>$)|#[[(]/.test(name) || /[()[\]]/.test(rest)) return true;
  if (/[,;、，]/.test(rest) || /(?:[#./]|::)$/.test(name)) return true;
  if (/[)\]]$/.test(name)) {
    if (/\boperator\b/.test(rest)) return false;
    if (/[*?]\s*$|\|/.test(rest) && !SWIFT_OPERATOR.test(name)) return true;
    // 이름 하나에 공백이 남는 건 C#의 `List<T> Find<A>(string)`처럼 제네릭 반환 타입이 붙었을 때뿐이다
    return /\s/.test(rest.trim()) && !/>[^\s()]*\s+[^\s()]+</.test(name);
  }
  return /[*?{}|]/.test(name) || /\s/.test(rest);
}

/** 지금 이 세션에 이름을 더할 수 없는 이유. 더할 수 있으면 undefined다 */
export function whyCannotAddPublicApi(session: ExecuteSession): string | undefined {
  const plan = session.executionPlan;
  if (session.status === 'planning' || !plan) {
    return '아직 계획을 확정하지 않았어요. plan_submit에 낼 plan.plannedStructure.publicApi에 넣으세요. 네 단계를 이미 냈으면 고친 계획을 plan_submit으로 다시 내세요. plan_step으로 내는 중이면 continuity 단계에 적으면 됩니다';
  }
  if (!plan.plannedStructure?.publicApi) {
    return '확정한 계획에 plannedStructure.publicApi가 없어서 공개 API 대조를 안 해요. 더할 필요가 없어요';
  }
  // 주문에는 계획만 실려서 워커 세션이 더한 이름을 모른다. 이미 시작한 계획은 주문으로 못 넘기니 여기서 더해도 된다
  if (session.conductorPlan && !session.assignedWorktree && session.status === 'plan_complete') {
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

/** 앞뒤 공백을 떼고 이유를 한 줄로 만든 항목과 거절할 이유. 이유가 하나라도 있으면 부르는 쪽은 아무것도 저장하지 않는다 */
export function checkPublicApiAdditions(
  session: ExecuteSession,
  inputs: readonly PublicApiAdditionInput[],
): { additions: PublicApiAdditionInput[]; problems: string[] } {
  const additions = inputs.map(({ name, reason }) => ({
    name: name.trim(),
    reason: reason.trim().replace(/\s+/g, ' '),
  }));
  const planned = new Set(session.executionPlan?.plannedStructure?.publicApi);
  const added = new Set(session.publicApiAdditions?.map((a) => a.name));
  const seen = new Set<string>();
  const problems: string[] = additions.length > 0 ? [] : ['더할 이름이 없어요'];
  additions.forEach(({ name, reason }, i) => {
    const label = name ? JSON.stringify(name) : `${i + 1}번째 항목`;
    if (!name) problems.push(`${label}: 이름이 비었어요`);
    else if (UNSAFE.test(name)) {
      problems.push(`${label}: 이름에 줄바꿈이나 안 보이는 제어 문자가 들어 있어요`);
    } else if (coversManyNames(name)) {
      problems.push(`${label}: 와일드카드나 묶음 말고 이름을 하나씩 적으세요`);
    } else if (planned.has(name)) problems.push(`${label}: 계획에 이미 있어요`);
    else if (added.has(name)) problems.push(`${label}: 이미 더한 이름이라 못 바꿔요`);
    else if (seen.has(name)) problems.push(`${label}: 같은 이름을 두 번 적었어요`);
    if (!reason) problems.push(`${label}: 더하는 이유를 적으세요`);
    else if (UNSAFE.test(reason)) {
      problems.push(`${label}: 이유에 안 보이는 제어 문자가 들어 있어요`);
    }
    seen.add(name);
  });
  return { additions, problems };
}
