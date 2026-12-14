// tsc만 보는 타입 검사다. 실행하지 않는다. tests/는 tsc 범위 밖이라 @ts-expect-error가 여기서만 걸린다
import { fail, formatError } from '../../src/mcp/tools/tool-failure.js';

export function toolFailureTypeAssertions(): void {
  // 받는 꼴
  fail('X', 'm', { captureIds: ['c1'], htmlPath: '/a.html' });
  fail('X', 'm', {} as { note?: string });
  formatError('m', { compact: true, extra: { sessionId: undefined, nextStep: 'x' } });

  // 앞 칸과 겹치는 키
  // @ts-expect-error ok를 덮는다
  fail('X', 'm', { ok: true });
  // @ts-expect-error errors를 덮는다
  fail('X', 'm', { errors: 1 });
  // @ts-expect-error error를 덮는다
  formatError('m', { extra: { error: 'z' } });

  // 키를 모르는 넓은 타입
  // @ts-expect-error 문자열 인덱스 시그니처
  fail('X', 'm', {} as Record<string, unknown>);
  // @ts-expect-error JSON.parse 결과
  fail('X', 'm', JSON.parse('{}'));
  // @ts-expect-error 문자열 인덱스 시그니처
  formatError('m', { extra: {} as Record<string, unknown> });
}
