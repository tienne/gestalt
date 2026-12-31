import { describe, expect, it } from 'vitest';
import { createPiiRedactor } from '#viewer/research/pii.js';

const pii = createPiiRedactor('test-seed');

/** 원래 숫자가 결과에 이어진 채로 가장 길게 남은 자릿수 */
function longestSharedRun(original: string, output: string): number {
  const digits = output.replace(/\D/g, '');
  for (let size = original.length; size > 0; size--) {
    for (let i = 0; i + size <= original.length; i++) {
      if (digits.includes(original.slice(i, i + size))) return size;
    }
  }
  return 0;
}

describe('개인정보 가짜 값 치환', () => {
  it('전화번호는 지역번호만 남기고 같은 값에 같은 가명을 준다', () => {
    const a = pii.redactText('연락처 010-1234-5678 입니다').text;
    const b = pii.redactText('다시 010-1234-5678 로 연락').text;
    expect(a).not.toContain('1234');
    expect(a).toMatch(/010-0000-\d{4}/);
    const tailA = /010-0000-(\d{4})/.exec(a)![1];
    const tailB = /010-0000-(\d{4})/.exec(b)![1];
    expect(tailA).toBe(tailB);
  });

  it('구분자 없는 번호도 길이를 유지한다', () => {
    const out = pii.redactText('01012345678').text;
    expect(out).toHaveLength(11);
    expect(out.startsWith('010')).toBe(true);
    expect(out).not.toBe('01012345678');
  });

  // 가입자 번호는 모두 12345678이다
  const PHONES = [
    ['+82 1012345678', /^\+82 100000\d{4}$/],
    ['+82-1012345678', /^\+82-100000\d{4}$/],
    ['+821012345678', /^\+82100000\d{4}$/],
    ['+8210 12345678', /^\+8210 0000\d{4}$/],
    ['+8210-1234-5678', /^\+8210-0000-\d{4}$/],
    ['+82 10-1234-5678', /^\+82 10-0000-\d{4}$/],
    ['+82 (0)10-1234-5678', /^\+82 \(0\)10-0000-\d{4}$/],
    ['(+82) 10-1234-5678', /^\(\+82\) 10-0000-\d{4}$/],
    ['+82 2-1234-5678', /^\+82 2-0000-\d{4}$/],
    ['+82 507-1234-5678', /^\+82 507-0000-\d{4}$/],
    ['01012345678', /^0100000\d{4}$/],
    ['010-1234-5678', /^010-0000-\d{4}$/],
    ['010 12345678', /^010 0000\d{4}$/],
    ['0101234 5678', /^0100000 \d{4}$/],
    ['02-1234-5678', /^02-0000-\d{4}$/],
    ['0507-1234-5678', /^0507-0000-\d{4}$/],
    ['1234-5678', /^0000-\d{4}$/],
  ] as const;

  it.each(PHONES)('라벨 옆 전화번호 %s에서 가입자 번호를 남기지 않는다', (value, shape) => {
    const out = pii.redactText(value, 'phone').text;
    expect(out).toMatch(shape);
    expect(longestSharedRun('12345678', out)).toBeLessThan(3);
  });

  it.each(['+82 1012345678', '+82-1012345678', '+821012345678', '01012345678', '010-1234-5678'])(
    '한 줄에 라벨과 함께 있는 %s에서도 가입자 번호를 남기지 않는다',
    (value) => {
      const out = pii.redactText(`연락처 ${value}`).text;
      expect(longestSharedRun('12345678', out)).toBeLessThan(3);
    },
  );

  it('번호 뒤에 다른 숫자가 이어져도 가입자 번호를 남기지 않는다', () => {
    const out = pii.redactText('01012345678 내선 2', 'phone').text;
    expect(out).toMatch(/^01000000000 내선 \d{4}$/);
  });

  it.each([
    '0',
    '12',
    '567',
    '010',
    '1234',
    '1612',
    '02345',
    '15881',
    '12345',
    '123456',
    '+82',
    '내선 3번',
  ])('번호 조각 %s도 전화번호로 판정했으면 오류 없이 바꾼다', (value) => {
    const { text, spans } = pii.redactText(value, 'phone');
    expect(spans).toHaveLength(1);
    expect(text).toMatch(/^\D*0*\d{4}\D*$/);
    expect(longestSharedRun(value.replace(/\D/g, ''), text)).toBeLessThan(3);
  });

  it('가명의 끝 네 자리가 우연히 원래 번호와 같아지지 않는다', () => {
    // test-seed에서 가명의 해시 끝자리가 원래 끝자리와 같은 번호다
    expect(pii.redactText('010-1234-4561', 'phone').text).toMatch(/^010-0000-(?!4561)\d{4}$/);
  });

  it('대표번호는 앞 네 자리를 남긴다', () => {
    expect(pii.redactText('1588-1234', 'phone').text).toMatch(/^1588-(?!1234)\d{4}$/);
  });

  it.each([
    ['1588-1234 내선 1', /^1588-0000 내선 \d{4}$/],
    ['1600-1234 (평일 9-18시)', /^1600-0000 \(평일 0-\d{4}시\)$/],
    ['전화 1588-1234 9시부터', /^전화 1588-0000 \d{4}시부터$/],
    ['+82 1588-1234', /^\+82 1588-(?!1234)\d{4}$/],
    ['+82 1612345678', /^\+82 160000\d{4}$/],
    ['1588 - 1234', /^1588 - (?!1234)\d{4}$/],
    ['(1588) 1234', /^\(1588\) (?!1234)\d{4}$/],
  ])('대표번호 자리만 가려 앞자리를 남긴다: %s', (value, shape) => {
    expect(pii.redactText(value, 'phone').text).toMatch(shape);
  });

  it.each([
    '1588\u00a0-\u00a01234',
    '1588\u00a01234',
    '1588\t1234',
    '1588\n1234',
    '1588.1234',
    '1588\u20101234',
    '1588\u20131234',
    '1588\u20141234',
    '1588\u22121234',
    '1588\uFF0D1234',
    '1588  -  1234',
    '1588\u00a01234 내선 1',
  ])('구분자가 다른 공백이나 대시여도 대표번호 앞자리를 남긴다: %j', (value) => {
    const { text } = pii.redactText(value, 'phone');
    expect(text).toMatch(/^1588\D/);
    expect(text).not.toContain('1234');
  });

  it.each(['1) 612-3456', '집1 612-3456'])(
    '앞에 따로 적힌 숫자를 합쳐 대표번호로 읽지 않는다: %s',
    (value) => {
      expect(pii.redactText(value, 'phone').text).toMatch(/000-\d{4}$/);
    },
  );

  it.each([
    ['010-1588-1234', /^010-0000-\d{4}$/],
    ['010 1612 3456', /^010 0000 \d{4}$/],
  ])('가운데가 대표번호 꼴인 휴대폰 번호는 가운데를 남기지 않는다: %s', (value, shape) => {
    expect(pii.redactText(value, 'phone').text).toMatch(shape);
  });

  it('가운데가 세 자리인 지역번호도 가입자 번호를 남기지 않는다', () => {
    expect(pii.redactText('02-123-4567', 'phone').text).toMatch(/^02-000-(?!4567)\d{4}$/);
  });

  it.each([
    ['hong12@gmail.com', /^user\d{3}@example\.com$/],
    ['hong@gmail.com', /^user\d{3}@example\.com$/],
    ['010-1234-5678 / hong12@gmail.com', /^010-0000-\d{4} \/ user\d{3}@example\.com$/],
    ['hong12@gmail.com / 010-1234-5678', /^user\d{3}@example\.com \/ 010-0000-\d{4}$/],
    ['user100@example.com', /^user100@example\.com$/],
  ])('전화번호 라벨 옆에 이메일이 있으면 이메일 가명으로 바꾼다: %s', (value, shape) => {
    expect(pii.redactText(value, 'phone').text).toMatch(shape);
  });

  it('이메일은 example.com 가명으로 바꾸고 이미 가명이면 건너뛴다', () => {
    const out = pii.redactText('문의 hong.real@company.co.kr').text;
    expect(out).toMatch(/user\d{3}@example\.com/);
    expect(out).not.toContain('company');
    expect(pii.redactText('user100@example.com').spans).toHaveLength(0);
  });

  it('라벨 뒤 이름은 같은 글자 수 가명으로 바꾸고 님은 유지한다', () => {
    const out = pii.redactText('수령인 김민준님').text;
    expect(out).not.toContain('민준');
    expect(out.endsWith('님')).toBe(true);
    const name = out.replace('수령인 ', '').replace('님', '');
    expect(name).toHaveLength(3);
  });

  it('라벨 없는 이름님은 성씨로 시작할 때만 바꾼다', () => {
    expect(pii.redactText('박서준님 환영합니다').text).not.toContain('서준');
    expect(pii.redactText('고객님 환영합니다').text).toBe('고객님 환영합니다');
  });

  it('앱이 별표로 가린 이름님도 성씨로 시작하면 가명으로 바꾼다', () => {
    const out = pii.redactText('백도*님의 상품권 총액').text;
    expect(out).not.toContain('백도');
    expect(out).not.toContain('*');
    expect(out).toContain('님의 상품권 총액');
    expect(pii.redactText('백*님').spans).toHaveLength(1);
    expect(pii.redactText('고객*님 환영합니다').spans).toHaveLength(0);
    expect(pii.redactText('라이*님 환영합니다').spans).toHaveLength(0);
  });

  it('주민등록번호와 카드 번호를 바꾼다', () => {
    const rrn = pii.redactText('900101-1234567').text;
    expect(rrn).toMatch(/^\d{6}-1000000$/);
    const card = pii.redactText('1234-5678-9012-3456').text;
    expect(card).toMatch(/^0000-0000-0000-\d{4}$/);
  });

  it('생년월일은 같은 형식의 가짜 날짜로 바꾼다', () => {
    const out = pii.redactText('생년월일 1992.03.15').text;
    expect(out).toMatch(/생년월일 \d{4}\.\d{2}\.\d{2}/);
    expect(out).not.toContain('1992.03.15');
  });

  it('주소는 가짜 도로명 주소로 바꾼다', () => {
    const out = pii.redactText('배송지 서울특별시 강남구 테헤란로 123 4층').text;
    expect(out).toContain('서울특별시 샘플구 예시로');
    expect(out).not.toContain('테헤란');
  });

  it('상품권 바코드와 핀 번호는 형태를 유지하며 바꾼다', () => {
    const out = pii.redactText('핀 번호 1234 5678 9012 3456').text;
    expect(out).not.toContain('1234 5678');
    const bare = pii.redactText('코드 1234567890123456').text;
    expect(bare).not.toContain('1234567890123456');
  });

  it('주문 번호는 문자 자리를 지키고 숫자만 바꾼다', () => {
    const out = pii.redactText('주문번호 A20261016-0012345').text;
    expect(out.startsWith('주문번호 ')).toBe(true);
    expect(out).not.toContain('0012345');
  });

  it('사업자 정보 줄은 대표자 이름과 등록 번호까지 함께 바꾼다', () => {
    const out = pii.redactText(
      '대표이사 서지훈 사업자등록번호 123-45-67890 통신판매업신고번호 2024-서울강남-01234 주소 서울특별시 강남구 테헤란로 123',
    ).text;
    expect(out).not.toContain('서지훈');
    expect(out).not.toContain('67890');
    expect(out).not.toContain('01234');
    expect(out).not.toContain('테헤란로 123');
    expect(out).toMatch(/사업자등록번호 000-00-0\d{4}/);
    expect(out).toContain('서울강남');
  });

  it('콜론이 붙은 대표 라벨만 이름으로 본다', () => {
    expect(pii.redactText('대표: 서지훈').text).not.toContain('서지훈');
    expect(pii.redactText('대표 이미지').spans).toHaveLength(0);
  });

  it('사업자 번호는 같은 값에 같은 가명을 주고 라벨과 입력 속성 힌트로도 정한다', () => {
    const a = pii.redactText('사업자등록번호: 123-45-67890').text;
    const b = pii.redactText('다시 사업자등록번호 123-45-67890').text;
    expect(a.match(/0\d{4}$/)![0]).toBe(b.match(/0\d{4}$/)![0]);
    expect(pii.redactText('123-45-67890', 'biz').text).not.toContain('67890');
    expect(pii.labelKindOf('사업자등록번호')).toBe('biz');
    expect(pii.kindFromHints('name=business_no')).toBe('biz');
  });

  it('seed가 다르면 같은 값도 다른 가명이 나온다', () => {
    const other = createPiiRedactor('other-seed');
    const outs = new Set<string>();
    for (const p of [pii, other, createPiiRedactor('third')]) {
      outs.add(p.redactText('user@real.com').text);
    }
    expect(outs.size).toBeGreaterThan(1);
  });

  it('라벨이 따로 떨어진 글자에는 문맥 종류로 판정한다', () => {
    expect(pii.labelKindOf('수령인')).toBe('name');
    expect(pii.labelKindOf('휴대폰 번호:')).toBe('phone');
    expect(pii.labelKindOf('오늘의 추천 상품')).toBeNull();
    const ctx = pii.redactText('홍실제', 'name');
    expect(ctx.spans).toHaveLength(1);
    expect(ctx.text).not.toBe('홍실제');
  });

  it('개인정보가 없는 글은 그대로 둔다', () => {
    const plain = '지금 구매하면 최대 10% 할인, 2026년 10월 16일까지';
    expect(pii.redactText(plain).text).toBe(plain);
  });

  it('입력 속성 힌트로 종류를 정한다', () => {
    expect(pii.kindFromHints('autocomplete=tel')).toBe('phone');
    expect(pii.kindFromHints('name=email')).toBe('email');
    expect(pii.kindFromHints('class=title')).toBeNull();
  });
});
