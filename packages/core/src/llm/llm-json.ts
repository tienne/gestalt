/** LLM 응답 본문에서 JSON 객체를 꺼낸 결과. fallback은 부르는 쪽이 정한다 */
export type LlmJson =
  | { kind: 'object'; value: Record<string, unknown> }
  | { kind: 'missing' }
  | { kind: 'invalid'; error: unknown };

/**
 * 첫 `{`부터 마지막 `}`까지를 JSON으로 읽는다. 모델이 앞뒤에 설명을 붙여도 읽히게 하려는 것이다.
 * 인터뷰 질문 생성, 해상도 채점, 스펙 추출, 압축 요약과 explain 심판, 코드 지식 요약이 이 함수 하나로 응답을 읽는다.
 */
export function readLlmJson(content: string): LlmJson {
  const match = content.match(/\{[\s\S]*\}/);
  if (!match) return { kind: 'missing' };
  try {
    return { kind: 'object', value: JSON.parse(match[0]) as Record<string, unknown> };
  } catch (error) {
    return { kind: 'invalid', error };
  }
}

/** 읽은 객체만 돌려준다. 못 읽었으면 null */
export function readLlmJsonObject(content: string): Record<string, unknown> | null {
  const parsed = readLlmJson(content);
  return parsed.kind === 'object' ? parsed.value : null;
}
