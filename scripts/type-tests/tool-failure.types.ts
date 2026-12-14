// tsc만 보는 타입 검사다. 실행하지 않는다. tests/는 tsc 범위 밖이라 @ts-expect-error가 여기서만 걸린다
import { fail, formatError } from '../../src/mcp/tools/tool-failure.js';

export function toolFailureTypeAssertions(): void {
  // 받는 꼴
  fail('X', 'm', { captureIds: ['c1'], htmlPath: '/a.html' });
  fail('X', 'm', {} as { note?: string });
  formatError('m', { compact: true, extra: { sessionId: undefined, nextStep: 'x' } });
  fail('X', 'm', {} as { kind: 'a'; a: 1 } | { kind: 'b'; b: 2 });
  formatError<{ kind: 'a' } | { kind: 'b'; sessionId: string }>('m', { extra: { kind: 'a' } });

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

  // 유니언은 keyof가 모든 멤버에 공통인 키만 보므로 멤버 하나에 숨은 키도 막아야 한다
  // @ts-expect-error 멤버 하나가 ok를 덮는다
  fail<{ tag: 'good' } | { tag: 'bad'; ok: true }>('X', 'm', { tag: 'bad', ok: true });
  // @ts-expect-error 멤버 하나가 errors를 덮는다
  fail('X', 'm', {} as { tag: 'good' } | { tag: 'bad'; errors: 1 });
  // @ts-expect-error 멤버 하나가 문자열 인덱스 시그니처다
  fail('X', 'm', {} as { tag: 'good' } | Record<string, unknown>);
  type HidesError = { tag: 'good' } | { tag: 'bad'; error: string };
  // @ts-expect-error 멤버 하나가 error를 덮는다
  formatError<HidesError>('m', { extra: { tag: 'bad', error: 'z' } });
  // @ts-expect-error 멤버 하나가 문자열 인덱스 시그니처다
  formatError('m', { extra: {} as { tag: 'good' } | Record<string, unknown> });
}
