import { describe, expect, it } from 'vitest';
import { formatSpecTrailer, parseSpecTrailers } from '#core/memory/outcome/spec-trailer.js';

const SPEC_A = '3f2b8c1e-9d4a-4e6f-8a7b-1c2d3e4f5a6b';
const SPEC_B = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

describe('parseSpecTrailers', () => {
  it('끝 줄과 본문 중간 줄을 찾고 꼴이 틀린 값은 버린다', () => {
    const single = `feat(auth): 로그인 화면 추가\n\n본문이다.\n\nGestalt-Spec: ${SPEC_A}\n`;
    expect(parseSpecTrailers(single)).toEqual([SPEC_A]);

    // GitHub 스쿼시는 커밋 메시지를 이어 붙여서 줄이 본문 중간에 온다
    const squashed = [
      'feat(auth): 로그인 (#12)',
      '',
      '* feat(auth): 화면 추가',
      '',
      `Gestalt-Spec: ${SPEC_A}`,
      '',
      '* fix(auth): 오타 수정',
      '',
      `Gestalt-Spec: ${SPEC_B}`,
      '',
      '---------',
      '',
      'Reviewed-by: someone',
    ].join('\n');
    expect(parseSpecTrailers(squashed)).toEqual([SPEC_A, SPEC_B]);

    for (const value of ['', 'spec-1', '<specId>', `spec-${SPEC_A}`, `${SPEC_A} 외`]) {
      expect(parseSpecTrailers(`제목\n\nGestalt-Spec: ${value}`)).toEqual([]);
    }
  });

  it('키와 값의 대소문자, 들여쓰기, CRLF가 달라도 같은 스펙 하나로 읽는다', () => {
    const message = [
      '제목',
      '',
      `gestalt-spec: ${SPEC_A}`,
      `    GESTALT-SPEC:${SPEC_A.toUpperCase()}  `,
    ].join('\r\n');
    expect(parseSpecTrailers(message)).toEqual([SPEC_A]);
  });

  it('문장 안에 끼어 있는 스펙 줄은 읽지 않는다', () => {
    expect(parseSpecTrailers(`커밋에 Gestalt-Spec: ${SPEC_A} 를 붙인다`)).toEqual([]);
    expect(parseSpecTrailers(`커밋 끝에 붙인 줄은 Gestalt-Spec: ${SPEC_A}`)).toEqual([]);
    expect(parseSpecTrailers(`Gestalt-Spec:\n${SPEC_A}`)).toEqual([]);
  });
});

describe('formatSpecTrailer', () => {
  it('만든 줄을 파서가 그대로 읽는다', () => {
    const line = formatSpecTrailer(SPEC_A);
    expect(line).toBe(`Gestalt-Spec: ${SPEC_A}`);
    expect(parseSpecTrailers(`제목\n\n${line}`)).toEqual([SPEC_A]);
  });

  it('스펙 번호가 없거나 UUID 꼴이 아니면 줄을 만들지 않는다', () => {
    for (const specId of [undefined, '', 'spec-1', `${SPEC_A}\nCo-Authored-By: x`]) {
      expect(formatSpecTrailer(specId)).toBeUndefined();
    }
  });
});
