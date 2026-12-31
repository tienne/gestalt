import { Window } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDomRedactionScript } from '#viewer/research/pii-dom.js';
import { planRedaction, type OcrResult } from '#viewer/research/pii-image.js';
import { createPiiRedactor } from '#viewer/research/pii.js';

const pii = createPiiRedactor('detect-seed');

const windows: Window[] = [];
afterEach(async () => {
  await Promise.all(windows.splice(0).map((w) => w.happyDOM.close()));
});

/** 라벨과 값이 떨어진 화면은 앞 원소가 라벨이다 */
type Screen = string | readonly [label: string, value: string];

const lineOf = (text: string, y: number): OcrResult['lines'][number] => ({
  text,
  box: { x: 20, y, w: text.length * 10, h: 20 },
  confidence: 1,
  tokens: [],
});

function viaImage(screen: Screen): string {
  const texts = typeof screen === 'string' ? [screen] : [...screen];
  const lines = texts.map((text, i) => lineOf(text, 100 + i * 30));
  const plan = planRedaction(
    { width: 900, height: 600, languages: [], lines, faces: [], barcodes: [] },
    pii,
  );
  // 안 덮은 단어는 이미지에 원문으로 남으므로 덮은 칸의 단어만 빼고 나머지에 가짜 값을 잇는다
  const value = lines.at(-1)!;
  const left = [...value.text.matchAll(/\S+/g)].filter((m) => {
    const center = 20 + (m.index + m[0].length / 2) * 10;
    return !plan.items.some(
      ({ box, cover = box }) =>
        box.y === value.box.y && center > cover.x && center < cover.x + cover.w,
    );
  });
  return [...left.map((m) => m[0]), ...plan.items.map((i) => i.text)].join(' ');
}

function viaText(screen: Screen): string {
  if (typeof screen === 'string') return pii.redactText(screen).text;
  return pii.redactText(screen[1], pii.labelKindOf(screen[0])).text;
}

function openPage(body: string) {
  const window = new Window({
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  windows.push(window);
  window.document.write(`<!doctype html><body>${body}</body>`);
  window.eval(buildDomRedactionScript('detect-seed'));
  return window.document;
}

function viaDom(screen: Screen): string {
  const texts = typeof screen === 'string' ? [screen] : [...screen];
  const doc = openPage(texts.map((t) => `<span>${t}</span>`).join(''));
  return [...doc.querySelectorAll('span')].at(-1)!.textContent;
}

const ROUTES = [
  ['이미지', viaImage],
  ['텍스트', viaText],
  ['DOM', viaDom],
] as const;

/** 가입자 번호로만 쓰는 숫자다. 가명에 우연히 세 자리가 겹치는 일은 있어서 네 자리씩 본다 */
const SECRETS = ['1111', '2222', '3333', '4444', '5555', '6666', '9876', '5432', '987', '6543'];

function expectNoSecret(output: string) {
  expect(SECRETS.filter((s) => new RegExp(`(?<!\\d)${s}|${s}(?!\\d)`).test(output))).toEqual([]);
}

describe.each(ROUTES)('%s 경로의 개인정보 찾기', (_, redact) => {
  it.each([
    '연락처 010-1111-2222 010-3333-4444',
    '연락처 01011112222 01033334444',
    '연락처 010-1111-2222 010-3333-4444 010-5555-6666',
    '연락처 010-1111-2222 02-333-4444',
    '전화 1111-2222 / 3333-4444',
    '전화 1111-2222, 3333-4444, 5555-6666',
    '전화 1111 2222 / 3333 4444',
    '전화 1111-2222(집) 3333-4444(회사)',
    '연락처 +82 10-1111-2222 / +82 10-3333-4444',
    '연락처 +82 10-1111-2222 +82 10-3333-4444',
    '연락처 +82 10-1111-2222 직장 +82 10-3333-4444',
    '연락처 010-1111-2222, 010-3333-44445',
  ])('한 줄에 번호가 둘 이상이어도 모두 바꾼다: %s', (screen) => {
    expectNoSecret(redact(screen));
  });

  it.each([
    '연락처 (010) 9876-5432',
    '연락처(010) 9876-5432',
    '연락처: (010)9876-5432',
    '연락처 （010） 9876-5432',
    '연락처 (02) 987-6543',
    '연락처 02) 987-6543',
    '연락처(자택) 987-6543',
    '연락처 (직장): +82 10-9876-5432',
    '연락처 +82 (0)10-9876-5432',
    '연락처 +82(0)10-9876-5432',
    '연락처 +82 (0) 10 9876 5432',
    '연락처 (+82) 10-9876-5432',
    '연락처 +1 (987) 987-6543',
    '(010) 9876-5432',
    '(02)987-6543',
    '02)987-6543',
  ])('괄호가 섞인 번호를 바꾼다: %s', (screen) => {
    expectNoSecret(redact(screen));
  });

  it.each([
    '연락처 010–9876–5432',
    '연락처 010 – 9876 – 5432',
    '연락처 010-9876–5432',
    '연락처 010  -  9876  -  5432',
    '연락처 +82  10  -  9876  -  5432',
    '연락처 +82 10–9876–5432',
    '연락처 02 – 987 – 6543',
    '연락처 010–9876–54321',
    '전화 9876–5432',
    '010–9876–5432',
    '010 - 9876 - 5432',
    '010 9876–5432',
    '02–987–6543',
    '02 - 987 - 6543',
    '(031) 987–6543',
  ])('대시가 다르거나 구분자 앞뒤에 공백이 있어도 바꾼다: %s', (screen) => {
    expectNoSecret(redact(screen));
  });

  it.each([
    '연락처 (010) 1111-2222 (010) 3333-4444',
    '연락처 (010) 1111–2222 / (02) 333–4444',
    '연락처 (010) 1111 - 2222, +82 (0)10 - 3333 - 4444',
    '(010) 1111-2222 (010) 3333-4444',
    '연락처 010 – 1111 – 2222 010 – 3333 – 4444',
  ])('괄호 번호와 다른 대시가 한 줄에 겹쳐도 모두 바꾼다: %s', (screen) => {
    expectNoSecret(redact(screen));
  });

  it.each([
    '전화 010-1111-2222 12hong@gmail.com',
    '연락처 (010) 1111-2222 hong12@gmail.com',
    '연락처 hong12@gmail.com (010) 1111-2222',
    '연락처 010–1111–2222 / 010–3333–4444 / 12hong@gmail.com',
    '핀번호 1111 2222 hong.gil12@gmail.com',
    '생년월일 1992/03/15hong@gmail.com',
    ['계좌번호', '1111-2222 hong12@gmail.com'],
  ] as Screen[])('번호와 이메일이 한 줄에 있으면 둘 다 바꾼다: %j', (screen) => {
    const out = redact(screen);
    expectNoSecret(out);
    expect(out).not.toMatch(/hong|gil|gmail/);
    expect(out).toMatch(/user\d{3}@example\.com/);
  });

  // 숫자를 남기지 않는지만 보므로 자릿수마다 다른 숫자를 쓴다
  it.each([
    ['1234–5678–9012–3456', '1234 5678 9012 3456'],
    ['1234 - 5678 - 9012 - 3456', '1234 5678 9012 3456'],
    ['1234 – 5678 – 9012 – 3456', '1234 5678 9012 3456'],
    ['1234–5678–9012', '1234 5678 9012'],
    ['900101–1234567', '900101 1234567'],
    ['900101 - 1234567', '900101 1234567'],
    ['900101 – 1234567', '900101 1234567'],
    ['계좌번호 110–123–456789', '110 123 456789'],
    ['계좌번호 110 - 123 - 456789', '110 123 456789'],
    ['환불계좌: 110  –  123  –  456789', '110 123 456789'],
    ['사업자등록번호 123–45–67890', '123 45 67890'],
    ['사업자번호 123 - 45 - 67890', '123 45 67890'],
    ['통신판매업신고번호 2024–서울강남–01234', '2024 01234'],
    ['주문번호 2026–0012345', '2026 0012345'],
    ['주문번호 A2026 - 0012345', '2026 0012345'],
    ['생년월일 1992–03–15', '1992–03–15'],
    ['생년월일 1992 – 03 – 15', '1992 – 03 – 15'],
    ['핀번호 1234–5678–9012', '1234 5678 9012'],
    ['인증번호 12345 – 67890', '12345 67890'],
    ['계좌번호 110 123 456789', '110 123 456789'],
    ['환불계좌: 110.123.456789', '110 123 456789'],
    ['사업자번호 123 45 67890', '123 45 67890'],
    ['주문번호 2026 0012345', '2026 0012345'],
    ['계좌번호 110-123 456789', '110 123 456789'],
    ['사업자번호 123-45 67890', '123 45 67890'],
    ['주문번호 202612 7890123', '202612 7890123'],
    ['서울특별시 강남구 테헤란로 123–45', '123 45'],
  ])('전화번호가 아닌 번호도 대시와 공백을 가리지 않고 바꾼다: %s', (screen, parts) => {
    const out = redact(screen);
    const wanted = /[–-]/.test(parts) ? [parts] : parts.split(' ');
    expect(wanted.filter((p) => new RegExp(`(?<!\\d)${p}(?!\\d)`).test(out))).toEqual([]);
  });

  it.each([
    [['연락처(자택)', '987-6543'], '987 6543'],
    [['연락처 *', '+82 10-9876-5432'], '9876 5432'],
    [['휴대폰 (필수) *', '+82 10-9876-5432'], '9876 5432'],
    [['계좌번호 *', '110-123-456789'], '110 123 456789'],
    [['주문번호(선택)', 'A2026-0012345'], '2026 0012345'],
    ['계좌번호(환불용) 110-123-456789', '110 123 456789'],
    ['계좌번호 * 110-123-456789', '110 123 456789'],
    ['계좌번호 - 110-123-456789', '110 123 456789'],
    ['계좌번호110-123-456789', '110 123 456789'],
    ['사업자등록번호123-45-67890', '123 45 67890'],
    ['생년월일(필수): 1992-03-15', '1992-03-15'],
    ['생년월일19920315', '19920315'],
    ['전화 * 987-6543', '987 6543'],
    ['전화 – 987-6543', '987 6543'],
    ['전화987-6543', '987 6543'],
    ['환불계좌 국민은행 110-123-456789', '110 123 456789'],
    ['입금계좌: 신한 110–123–456789', '110 123 456789'],
    ['계좌번호 농협(홍길동) 110 123 456789', '110 123 456789'],
    ['주문번호는 20260012345', '20260012345'],
    ['계좌번호는 110-123-456789', '110 123 456789'],
    ['연락처는 987-6543', '987 6543'],
    ['연락처 02·987·6543', '987 6543'],
    ['010·9876·5432', '9876 5432'],
    ['010 ㆍ 9876 ㆍ 5432', '9876 5432'],
    ['이름(한글) 황보라희', '황보라희'],
    ['받는 분 * 황보라희', '황보라희'],
    ['배송지(기본) 서울시 강남구 역삼동 12', '역삼동'],
  ] as const)('설명, 필수 표시, 은행 이름이 끼어도 라벨 옆 번호를 찾는다: %j', (screen, parts) => {
    const out = redact(screen);
    const wanted = parts.includes('-') ? [parts] : parts.split(' ');
    expect(wanted.filter((p) => new RegExp(`(?<!\\d)${p}(?!\\d)`).test(out))).toEqual([]);
  });

  it.each([
    '전화 98765432',
    '전화: 9876543',
    '연락처 987-6543',
    '대표전화 9876 5432',
    '전화 98765432, 12345678',
  ])('전화 라벨과 한 줄에 있는 7~8자리 번호를 바꾼다: %s', (line) => {
    const out = redact(line);
    expect(out.match(/987|6543|5432|1234|5678/g)).toBeNull();
  });

  it.each(['계좌번호', '주문번호', '사업자등록번호', '생년월일'])(
    '%s 라벨과 떨어진 이메일을 이메일 가명으로 바꾼다',
    (label) => {
      expect(redact([label, 'hong12@gmail.com'])).toMatch(/^user\d{3}@example\.com$/);
      expect(redact([label, 'hong12@example.com'])).not.toContain('hong');
    },
  );
});

describe('이메일이 든 입력칸', () => {
  it.each(['account', 'order', 'business', 'birth', 'cc-number'])(
    '%s 입력칸의 이메일을 이메일 가명으로 바꾼다',
    (name) => {
      const doc = openPage(`<input name="${name}" value="hong12@gmail.com">`);
      expect(doc.querySelector('input')!.value).toMatch(/^user\d{3}@example\.com$/);
    },
  );
});

describe('가짜 전화번호의 꼴', () => {
  it.each([
    ['연락처 010-1111-2222 010-3333-4444', /^연락처 010-0000-\d{4} 010-0000-\d{4}$/],
    ['전화 1588-1111 / 1644-2222', /^전화 1588-\d{4} \/ 1644-\d{4}$/],
    ['연락처 (010) 9876-5432', /^연락처 \(010\) 0000-\d{4}$/],
    ['연락처 +82 (0)10-9876-5432', /^연락처 \+82 \(0\)10-0000-\d{4}$/],
    ['연락처 02)987-6543', /^연락처 02\)000-\d{4}$/],
    ['010–9876–5432', /^010–0000–\d{4}$/],
    ['연락처 +82 10 - 9876 - 5432', /^연락처 \+82 10 - 0000 - \d{4}$/],
    ['전화 010-1111-2222 12hong@gmail.com', /^전화 010-0000-\d{4} +user\d{3}@example\.com$/],
  ])('번호마다 앞자리와 구분자를 지킨다: %s', (value, shape) => {
    expect(pii.redactText(value).text).toMatch(shape);
  });

  it.each([...'\u2010\u2011\u2012\u2013\u2014\u2015\u2043\u2212\u2500\u30FC\u3161\uFE63\uFF0D'])(
    '대시 문자 %j로 나눈 번호를 바꾼다',
    (dash) => {
      const out = pii.redactText(`010${dash}9876${dash}5432`).text;
      expect(out).toMatch(new RegExp(`^010${dash}0000${dash}(?!5432)\\d{4}$`));
      expect(pii.redactText(`1588${dash}9876`, 'phone').text).toMatch(/^1588\D(?!9876)\d{4}$/);
    },
  );
});

describe('전화번호나 이메일이 아닌 값', () => {
  it.each([
    '12,000원',
    '1,234,567원',
    '₩ 10000 – 20000',
    '3,000 - 5,000원',
    '12.24 – 12.31',
    '2026.12.24 – 2026.12.31',
    '2026-12-24 - 2026-12-31',
    '2026. 02. 01 – 2026. 02. 28',
    '2024.02 – 2025 – 2026',
    '2024 – 2025',
    '2026년 2월 1일 (일) 10:00 – 19:00',
    '09:00-18:00',
    '오전 09:00 – 1200명',
    '수량 02 – 10',
    '010 – 020',
    '02) 1000 2000',
    '02 – 20261231',
    '3개 (10) 1000-2000',
    'v1.10.2000',
    '버전 10.0.1234.5678',
    '테헤란로 123-45',
    '역삼동 736-1',
    '4.8 (1,234)',
    '1 / 10',
    '전화 상담 10:00 – 19:00',
    '전화 12.24 – 12.31 휴무',
    '전화 09.00 – 18.00',
    '연락처 (선택)',
    '전화 문의 3건',
    '메일 @example',
    '10,000 – 20,000',
    '10000 – 20000원',
    '100000 – 2000000원',
    '20261224 – 20261231',
    '2024 – 2025 – 2026',
    '2024 – 2025 2026 – 2027',
    '1000 – 2000 3000 – 4000',
    '10:00 – 11:00 12:00 – 13:00',
    '10 20 30 40',
    '수량 100 200 300',
    '10000000 – 20000000',
    '계좌 이체일 2026.12.31',
    '계좌 이체일 2026-12-31',
    '계좌 잔액 1000000000원',
    '계좌 3개',
    '주문번호 안내 1000000000원',
    '전화 예약 2026-12-31',
    '전화 예약 20261231',
    '전화 상담 1000000원',
    '전화 10,000원',
    '전화 1234567원',
    '전화 12345678건',
    '12345678',
    '1·2·3차',
    '주문번호는 6자리',
    '이름(필수) 입력',
    '구매자는 한국에서',
    '배송지는 주문 후 3시간 안에 변경',
    '전화는 평일 09:00 – 18:00',
    '1234567',
    '재고 1234567',
    '계좌 2026. 12. 31',
    '계좌 10 20 30',
    '주문번호 확인 2026 – 2027',
  ])('화면에 흔한 값은 그대로 둔다: %s', (value) => {
    expect(pii.redactText(value).text).toBe(value);
  });

  it('라벨 옆 번호 뒤에 날짜 범위가 이어져도 날짜는 그대로 둔다', () => {
    const out = pii.redactText('연락처 (010) 9876-5432 12.24 – 12.31').text;
    expect(out).toMatch(/^연락처 \(010\) 0000-\d{4} 12\.24 – 12\.31$/);
  });
});

describe('다른 대시로 나눈 번호의 꼴', () => {
  it.each([
    ['예약번호 123456 2026.12.31 18:00', ' 2026.12.31 18:00'],
    ['예약번호 123456 2026 12 31', ' 2026 12 31'],
    ['주문번호 123456 1000000원', ' 1000000원'],
    ['주문번호 20260012345 – 3개', ' – 3개'],
    ['주문번호 20260012345 – 2026-12-31', ' – 2026-12-31'],
    ['예약번호 A12345 – 12:30', ' – 12:30'],
    ['쿠폰번호 A1B2C3 – 2026.12.31', ' – 2026.12.31'],
    ['쿠폰번호 A1B2C3 – 10% 할인', ' – 10% 할인'],
  ])('번호 뒤에 따로 적은 날짜, 시간, 가격, 수량은 둔다: %s', (value, rest) => {
    const out = pii.redactText(value).text;
    expect(out).not.toBe(value);
    expect(out.endsWith(rest)).toBe(true);
  });

  it('날짜처럼 보이는 자리가 번호 가운데에 있어도 번호를 다 바꾼다', () => {
    expect(pii.redactText('계좌번호 110.2012.345678').text).toMatch(
      /^계좌번호 000\.0000\.00\d{4}$/,
    );
    expect(pii.redactText('계좌번호 110 – 2012 – 345678').text).toMatch(
      /^계좌번호 000 – 0000 – 00\d{4}$/,
    );
  });

  it.each([
    ['1234 – 5678 – 9012 – 3456', /^0000 – 0000 – 0000 – \d{4}$/],
    ['900101 – 1234567', /^\d{6} – 1000000$/],
    ['계좌번호 110–123–456789', /^계좌번호 000–000–00\d{4}$/],
    ['생년월일 1992 – 03 – 15', /^생년월일 \d{4} – \d{2} – \d{2}$/],
  ])('구분자를 지킨다: %s', (value, shape) => {
    expect(pii.redactText(value).text).toMatch(shape);
  });

  it('하이픈으로 적은 번호와 자릿수 조건이 같다', () => {
    for (const value of ['1234–5678–901', '90010–1234567', '900101–9234567', '계좌번호 110–12']) {
      expect(pii.redactText(value).text).toBe(value);
      expect(pii.redactText(value.replaceAll('–', '-')).text).toBe(value.replaceAll('–', '-'));
    }
  });
});

describe('구간이 겹치는 입력', () => {
  const PARTS = [
    '전화 ',
    '연락처 ',
    '핀번호 ',
    '계좌번호 ',
    '생년월일 ',
    '주소 서울시 ',
    '(010) ',
    '010-1111-2222',
    '+82 10',
    '1588–1234',
    'hong12@gmail.com',
    '900101-1234567',
    '1992/03/15',
    '1234 5678 9012',
    '김민준님',
    ' ',
    '-',
    '/',
    '7',
  ];
  // 시드를 고정한 난수라 실패하면 같은 입력으로 다시 나온다
  let state = 20261231;
  const next = (n: number) => {
    state = (state * 48271) % 2147483647;
    return state % n;
  };

  it('찾은 구간은 순서대로 놓이고 서로 겹치지 않으며 이메일과 하이픈 번호를 남기지 않는다', () => {
    for (let i = 0; i < 3000; i++) {
      const text = Array.from({ length: 2 + next(7) }, () => PARTS[next(PARTS.length)]!).join('');
      const spans = pii.detect(text);
      spans.forEach((s, k) => {
        expect(s.end, text).toBeGreaterThan(s.start);
        if (k > 0) expect(s.start, text).toBeGreaterThanOrEqual(spans[k - 1]!.end);
      });
      const covered = (at: number) => spans.some((s) => s.start <= at && at < s.end);
      for (const m of text.matchAll(/hong12@gmail\.com|(?<!\d)010-1111-2222(?!\d)/g)) {
        for (let at = m.index; at < m.index + m[0].length; at++)
          expect(covered(at), text).toBe(true);
      }
    }
  });
});

describe('긴 입력', () => {
  const LENGTH = 20_000;
  it.each([
    ['숫자', '전화 ' + '1'.repeat(LENGTH)],
    ['0', '전화 ' + '0'.repeat(LENGTH)],
    ['공백', '전화 010' + ' '.repeat(LENGTH) + '1'],
    ['띄어 쓴 0', '전화 ' + '0   '.repeat(LENGTH / 4)],
    ['대시', '전화 010' + '–'.repeat(LENGTH)],
    ['여는 괄호', '전화 ' + '('.repeat(LENGTH)],
    ['라벨', '전화 0   0   0   0 '.repeat(LENGTH / 18)],
    ['번호', '전화 ' + '010 – 1111 – 2222 / '.repeat(LENGTH / 20)],
  ])('%s만 이어진 2만 자도 금방 끝난다', (_, text) => {
    // 벽시계로 재면 다른 작업이 CPU를 나눠 쓸 때 코드가 그대로여도 깨진다
    const started = process.cpuUsage();
    pii.detect(text);
    const { user, system } = process.cpuUsage(started);
    expect((user + system) / 1_000).toBeLessThan(5_000);
  });
});
