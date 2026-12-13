import { describe, it, expect } from 'vitest';
import { readLlmJson, readLlmJsonObject } from '#engine/interview/llm-json.js';

describe('readLlmJson', () => {
  it('JSON 객체만 있는 응답을 읽는다', () => {
    expect(readLlmJson('{"question":"무엇을 만드나요?"}')).toEqual({
      kind: 'object',
      value: { question: '무엇을 만드나요?' },
    });
  });

  it('앞뒤 설명과 코드펜스를 건너뛰고 객체를 읽는다', () => {
    const content = '다음과 같아요.\n```json\n{"score": 0.5, "nested": {"a": 1}}\n```\n끝.';
    expect(readLlmJson(content)).toEqual({
      kind: 'object',
      value: { score: 0.5, nested: { a: 1 } },
    });
  });

  it('중괄호가 없으면 missing이다', () => {
    expect(readLlmJson('그냥 문장으로 답했어요')).toEqual({ kind: 'missing' });
    expect(readLlmJson('')).toEqual({ kind: 'missing' });
  });

  it('중괄호는 있는데 JSON이 깨졌으면 invalid와 파싱 에러를 돌려준다', () => {
    const parsed = readLlmJson('{"question": "끝나지 않은 문자열}');
    expect(parsed.kind).toBe('invalid');
    if (parsed.kind === 'invalid') expect(parsed.error).toBeInstanceOf(SyntaxError);
  });

  it('객체 둘이 떨어져 있으면 첫 { 부터 마지막 } 까지라 invalid다', () => {
    expect(readLlmJson('{"a": 1} 그리고 {"b": 2}').kind).toBe('invalid');
  });
});

describe('readLlmJsonObject', () => {
  it('읽은 객체만 돌려준다', () => {
    expect(readLlmJsonObject('결과: {"summary": "요약"}')).toEqual({ summary: '요약' });
  });

  it('missing과 invalid는 null이다', () => {
    expect(readLlmJsonObject('설명뿐')).toBeNull();
    expect(readLlmJsonObject('{깨진 JSON}')).toBeNull();
  });
});
