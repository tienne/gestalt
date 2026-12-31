/**
 * 개인정보 탐지와 가짜 값 치환 코어.
 *
 * Node(이미지 경로의 OCR 결과 글자)와 브라우저(DOM 글자)가 같은 구현을 쓰도록 소스 문자열로
 * 둔다. `Function.toString()`으로 뽑지 않는 건 번들러가 함수 안에 헬퍼를 끼워 넣어 브라우저에서
 * 깨지기 때문이다. 이 문자열은 `node:vm`과 `page.evaluate` 양쪽에서 그대로 평가된다.
 *
 * 규칙
 * - 실제 값과 가명의 대응표를 만들지 않는다. 가명은 `seed + 종류 + 정규화한 값`의 해시로
 *   정해서, 같은 값이면 같은 가명이 나오지만 가명에서 실제 값을 되돌릴 수 없다.
 * - 이 소스 안에서 백틱과 `${`를 쓰지 않는다. String.raw가 깨진다.
 * - 못 잡는 것: 라벨 없는 이름, 성씨 목록 밖의 이름, 사진 속 글자가 아닌 정보. `pii: none`은
 *   "탐지기가 돌았고 0건"이라는 뜻이지 개인정보가 없다는 보증이 아니다.
 */
export const PII_CORE_SOURCE = String.raw`(function () {
  var SURNAMES = '김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민나진지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용';
  var COMPOUND_SURNAMES = ['남궁', '선우', '독고', '황보', '제갈', '사공', '서문', '동방'];
  var NOT_NAMES = ['고객', '선생', '손님', '구매', '이용', '기사', '주인', '입력', '필수', '선택', '확인', '정보', '변경', '등록', '수정', '삭제', '조회', '주문', '배송', '전체', '회원', '사용', '결제', '인증', '번호', '주소', '이름', '성명', '연락'];
  var POOL = {
    2: ['이솔', '김하', '박온', '최윤', '정서', '강율', '조안', '한결'],
    3: ['홍길동', '김철수', '이영희', '박민수', '최지우', '정수민', '강다은', '조현우', '윤서연', '한지민'],
    4: ['남궁민수', '선우지안', '독고서진', '황보라희', '제갈민준', '사공유나', '서문하늘', '동방지후']
  };
  var LABELS = {
    name: '이름|성명|성함|수령인|받는\\s?분|보내는\\s?분|예금주|구매자|주문자|수취인|대표자|대표이사|대표(?=\\s*[:：])',
    birth: '생년월일|생일',
    address: '주소|배송지|배송\\s?주소|도로명',
    account: '환불\\s?계좌|입금\\s?계좌|계좌\\s?번호|계좌',
    order: '주문\\s?번호|예약\\s?번호|승인\\s?번호|운송장\\s?번호|거래\\s?번호',
    biz: '사업자\\s?등록\\s?번호|사업자\\s?번호|법인\\s?등록\\s?번호|통신판매업\\s?신고(?:\\s?번호)?|통신판매업\\s?번호',
    gift: '바코드(?:\\s?번호)?|PIN(?:\\s?번호)?|핀\\s?번호|쿠폰\\s?번호|교환\\s?번호|인증\\s?번호|시리얼(?:\\s?번호)?|상품권\\s?번호|기프티콘\\s?번호',
    phone: '전화번호|휴대폰(?:\\s?번호)?|핸드폰(?:\\s?번호)?|연락처|전화',
    email: '이메일|메일'
  };
  // 하이픈 자리에 오는 대시들. 한글 ㅡ와 가타카나 장음은 입력이나 글자 인식에서 대시 대신 나온다
  var DASH = '\\-\\u00AD\\u02D7\\u2010-\\u2015\\u2043\\u2212\\u2500\\u2501\\u30FC\\u3161\\uFE58\\uFE63\\uFF0D';
  var OPEN = '[(（]';
  var CLOSE = '[)）]';
  var NOTE = OPEN + '[^()（）\\d\\n]{1,10}' + CLOSE;
  // 라벨에 붙는 "(필수)" 같은 설명과 별표
  var MARK_ITEM = '(?:\\s*(?:' + NOTE + '|[*＊]))';
  var MARK = MARK_ITEM + '{0,2}';
  // 이름과 주소 라벨에 조사를 허용하면 평범한 문장이 값으로 잡혀서 번호 라벨에만 쓴다
  var NUMBER_MARK = '[은는]?' + MARK;
  var LABEL_END = NUMBER_MARK + '(?:\\s*[:：' + DASH + ']\\s*|\\s+|(?=\\d))';
  var COUNT_UNITS = '원|건|명|개|회|통';
  var WON_WITH_PARTICLE = '원(?:을|은|이|에|만|으로|입니다|부터|까지|짜리|대)(?![가-힣])';
  var AMOUNT_UNIT = '(?:%|(?:' + COUNT_UNITS + '|장|박|일|분)(?![가-힣]))';
  // 앞에 다른 숫자 묶음이 없고 같은 구분자로 이어진 아래 꼴의 묶음 바로 뒤에 오는 다섯 자리 이상은 띄어 쓴 '원' 앞이라도
  // 번호의 마지막 묶음으로 본다. 앞에 숫자가 열한 자리 이상이면 NOT_NEXT_GROUP의 마지막 조건을 따른다
  var SHORT_GROUPS = [' {1,3}', ' {0,3}\\. {0,3}', ' {0,3}[' + DASH + '] {0,3}'].map(function (sep) {
    return '\\d{3}' + sep + '\\d{6}' + sep + '|\\d{5,6}' + sep + '\\d{2,3}' + sep + '|(?:\\d{2,4}' + sep + '){2,3}|(?:\\d{2,3}' + sep + '){4}';
  }).join('|');
  // 번호 뒤에 날짜, 시간, 가격, 수량을 따로 적는 화면이 많다. 이런 값은 번호에 잇지 않는다
  var NOT_NEXT_GROUP = '(?!' + [
    '(?:19|20)\\d\\d(?:년|(?: {1,2}| {0,3}[./-] {0,3})(?:0?[1-9]|1[0-2])(?: {1,2}| {0,3}[./-] {0,3})(?:[0-2]?\\d|3[01])(?!\\d))',
    '(?:19|20)\\d\\d\\.(?:0?[1-9]|1[0-2])(?![ ./-]?\\d)',
    '(?:0?[1-9]|1[0-2])\\. {1,3}(?:0?[1-9]|[12]\\d|3[01])(?!\\d| {0,3}\\. {0,3}\\d)',
    '(?:0?[1-9]|1[0-2])/(?:0?[1-9]|[12]\\d|3[01])(?![\\d/])',
    '\\d{1,2}(?:[:시]|월)',
    '\\d{1,3}\\s?개월',
    '\\d{1,3},\\d{3}',
    '\\d+' + WON_WITH_PARTICLE,
    '\\d{1,4}\\s원(?:을|은|이|입니다|부터|까지)?(?![가-힣])',
    '(?<!(?<!\\d[ .' + DASH + ']{0,3})(?:' + SHORT_GROUPS + '))\\d{5,}\\s원(?:을|은|이|입니다|부터|까지)?(?![가-힣])',
    '(?:\\d+|\\d{1,4}\\s)' + AMOUNT_UNIT,
    // 띄어 쓴 단위 앞의 다섯 자리 이상은 번호의 마지막 묶음일 수 있어 앞에 숫자가 열한 자리 이상 있을 때만 수량으로 본다.
    // 위에서 번호의 마지막 묶음으로 본 숫자도 조사가 없거나 을, 은, 이, 입니다, 부터, 까지가 붙은 '원' 앞이면 이 조건에서 가격으로 본다
    '(?<=(?:\\d[ .' + DASH + ']{0,3}){11})\\d{5,}\\s(?:' + AMOUNT_UNIT + '|원(?:을|은|이|입니다|부터|까지)(?![가-힣]))'
  ].join('|') + ')';
  // 날짜 뒤에 일련번호가 바로 이어지면 날짜가 아니라 번호다
  var DATED_SERIAL = '(?=(?:19|20)\\d\\d[.-](?:0?[1-9]|1[0-2])[.-](?:0?[1-9]|[12]\\d|3[01])[.-](?!\\d+\\s?원)' + NOT_NEXT_GROUP + '\\d{3,}(?!\\d|[.-]\\d))';
  var NUMBER_START = '(?:' + DATED_SERIAL + '|' + NOT_NEXT_GROUP + ')';
  // "계좌번호 (110-123-456789)"처럼 번호를 괄호로 감싸 적기도 한다. 괄호 안의 날짜와 가격은 두지만 생년월일은 날짜가 값이다
  var BRACKET = '[(（\\[{【「『<〈《"\'“‘]';
  var CLOSE_BRACKET = '[)）\\]}】」』>〉》"\'”’]';
  function numberEnd(kind) {
    return '(?:' + LABEL_END + '|' + NUMBER_MARK + '\\s*(?:[:：' + DASH + ']\\s*)?' + BRACKET + '[^\\S\\n]{0,3}' + (kind === 'birth' ? '' : NUMBER_START) + '(?=[A-Za-z]{0,6}\\d))';
  }
  var LABEL_ONLY = {};
  var LABEL_INLINE = {};
  Object.keys(LABELS).forEach(function (kind) {
    LABEL_ONLY[kind] = new RegExp('^(?:' + LABELS[kind] + ')' + MARK + '\\s*[:：]?$');
  });
  var VALUE_PATTERNS = {
    name: '[가-힣]{2,4}',
    birth: '\\d{4}[.\\-/년 ]+\\d{1,2}[.\\-/월 ]+\\d{1,2}일?|\\d{8}|\\d{6}',
    address: '[^\\n]{4,100}',
    account: '\\d[\\d-]{7,24}\\d',
    order: '[A-Za-z0-9-]{6,32}',
    biz: '[0-9][0-9A-Za-z가-힣-]{5,28}',
    gift: '[A-Za-z0-9][A-Za-z0-9 -]{4,30}[A-Za-z0-9]',
    phone: '\\+?[\\d][\\d .-]{7,16}\\d',
    email: '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}'
  };
  Object.keys(LABELS).forEach(function (kind) {
    var end = kind === 'name' || kind === 'address' || kind === 'email' ? MARK + '(?:\\s*[:：]\\s*|\\s+)' : numberEnd(kind);
    // 띄어 쓴 괄호는 "주소 (역삼동) 12"처럼 주소의 일부일 수 있어 설명으로 건너뛰지 않는 쪽을 먼저 본다.
    // 라벨이나 콜론 뒤에 괄호나 별표만 있고 줄이 끝나면 주소는 다음 줄에 있다
    if (kind === 'address') {
      var noteLine = '(?:(?:' + NOTE + '|[*＊])[^\\S\\n]*){1,2}(?:[:：][^\\S\\n]*)?';
      // 값이 네 글자부터라 앞에 붙는 공백은 세 칸이면 된다. 칸 수를 막아야 빈 줄이 길게 이어져도 느려지지 않는다
      end = MARK_ITEM + '{0,2}?(?:\\s*[:：](?:[^\\S\\n]*' + noteLine + '(?=\\n))?\\s*|\\s+)'
        + '(?=[^\\S\\n]{0,3}\\S)(?![^\\S\\n]{0,3}' + noteLine + '\\n)';
    }
    LABEL_INLINE[kind] = new RegExp('(?:' + LABELS[kind] + ')' + end + '(' + VALUE_PATTERNS[kind] + ')(님)?', 'dg');
  });

  var NIM_NAME = /(?<![가-힣])([가-힣]{2,4})님/dg;
  var MASKED_NIM_NAME = /(?<![가-힣])([가-힣]{1,3}[*＊○●]{1,2}[가-힣]{0,2})님/dg;
  // 첫 캡처 그룹(도메인)이 있을 때만 이메일이다. 도메인을 필수로 두면 @가 없는 긴 숫자나 영문에서 글자마다 끝까지 다시 훑는다
  var EMAIL_OR_LOCAL = /[A-Za-z0-9._%+-]+(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})?/g;
  var PHONE = /(?<!\d)(?:\+82[-. ]?)?0\d{1,2}[-. ]?\d{3,4}[-. ]?\d{4}(?!\d)/g;

  var GAP = '[^\\S\\r\\n]{0,3}';
  var DASHED = GAP + '[' + DASH + ']' + GAP;
  // 공백을 나누는 방법이 하나뿐이어야 긴 입력에서 되짚기가 불어나지 않는다
  var SEP = GAP + '(?:[' + DASH + '.·ㆍ・]{1,2}' + GAP + ')?';
  var SUBSCRIBER = '\\d{3,4}' + SEP + '\\d{4}(?!\\d)';
  var AREA = '0(?:2|50\\d?|[3-6][1-5]|[78]0)';
  // 뒤에 내선 번호나 시간이 이어져도 대표번호로 읽는다
  var SERVICE_NUMBER = new RegExp('^\\D*(?:\\+82\\D*)?1[568]\\d\\d[\\s.)）' + DASH + ']{0,5}\\d{4}(?!\\d)');
  // 라벨 없이 구분자만 넓히면 날짜나 목록 번호와 겹친다. 휴대폰이 아닌 지역번호는 괄호나 대시가 있거나
  // 마지막 구분자가 점일 때만 본다. 하이픈, 점, 공백 한 칸으로만 나눈 번호는 PHONE이 먼저 잡는다
  var PHONE_WIDE = new RegExp([
    '(?<!\\d)(?:\\+82' + SEP + ')?(?:' + OPEN + '01[016-9]' + CLOSE + '|01[016-9]' + CLOSE + '?)' + SEP + SUBSCRIBER,
    '(?<!\\d|\\d[.,:/-])' + OPEN + AREA + CLOSE + SEP + SUBSCRIBER,
    '(?<!\\d|\\d[.,:/-])' + AREA + DASHED + '(?!(?:19|20)\\d{6}(?!\\d))\\d{3,4}(?:' + DASHED + '|[. ])?\\d{4}(?!\\d)',
    '(?<!\\d|\\d[.,:/-])' + AREA + '(?:' + CLOSE + GAP + '|[. ])\\d{3,4}(?:' + DASHED + '|\\.)\\d{4}(?!\\d)'
  ].join('|'));

  function sticky(source) {
    return new RegExp(source, 'y');
  }
  var PHONE_LABEL = new RegExp('(?:' + LABELS.phone + ')(?:' + LABEL_END + '|' + NUMBER_MARK + '(?=' + BRACKET + '|\\+))', 'g');
  // 번호 뒤에 대시로 바로 이어진 숫자는 내선이거나 잘못 읽은 자리라 함께 바꾼다
  var EXTRA = '(?:[' + DASH + ']\\d+){0,3}';
  var INTERNATIONAL = sticky(OPEN + '?\\+82' + CLOSE + '?' + SEP + '(?:(?:' + OPEN + '0' + CLOSE + '|0)' + SEP + ')?' + OPEN + '?(?:50\\d|\\d{1,2})' + CLOSE + '?' + SEP + SUBSCRIBER + EXTRA);
  var NATIONAL = sticky(OPEN + '?0(?:50\\d|\\d{1,2})' + CLOSE + '?' + SEP + SUBSCRIBER + EXTRA);
  // 이어 쓴 일곱, 여덟 자리는 날짜와 구분할 수 없어서 날짜여도 바꾼다. 단위가 붙은 가격과 수량만 둔다.
  // 띄어 쓴 단위는 "987-6543 건 문의"처럼 번호 뒤에 오는 말일 수 있어서 이어 쓴 숫자에서만 단위로 본다
  var LOCAL_TAIL = '\\d{4}(?!\\d|' + WON_WITH_PARTICLE + '|(?:' + COUNT_UNITS + ')(?![가-힣]))' + EXTRA;
  var LOCAL = sticky(BRACKET + '?(?!\\d{7,8}\\s?(?:' + COUNT_UNITS + ')(?![가-힣]))\\d{3,4}' + SEP + LOCAL_TAIL);
  var LOCAL_DASHED = sticky('\\d{3,4}' + DASHED + LOCAL_TAIL);
  // 조사가 붙은 라벨 뒤의 날짜는 "연락처는 2026.12.31까지"처럼 문장일 때가 많다
  var DATE_ONLY = sticky('(?:19|20)\\d\\d([./ -])\\s?(?:0?[1-9]|1[0-2])\\1\\s?(?:0?[1-9]|[12]\\d|3[01])(?![^가-힣A-Za-z\\n]*\\d)');
  // 자릿수가 안 맞아도 0이나 +로 시작하면 번호로 본다. 잘린 번호와 다른 나라 번호가 여기로 온다
  var PHONE_LIKE = sticky(OPEN + '?(?:\\+\\d|0)(?:' + CLOSE + '?' + SEP + OPEN + '?\\d){6,14}\\d*');
  var LABELED_RUN = sticky(VALUE_PATTERNS.phone + '\\d*');
  var JOINER = sticky(CLOSE_BRACKET + '?(?:[\\s,/|;&·ㆍ]|및|또는|' + NOTE + '){0,30}');
  var WORDS = sticky('[^\\d\\n+]{0,20}');
  var BIRTH_PARTS = new RegExp('^(\\d{4})([\\s.·ㆍ・/년' + DASH + ']+)(\\d{1,2})([\\s.·ㆍ・/월' + DASH + ']+)(\\d{1,2})(일?)$');
  var RRN = /(?<!\d)\d{6}[- ]?[1-8]\d{6}(?!\d)/g;
  var CARD = /(?<!\d)(?:\d{4}[- ]){3}\d{4}(?!\d)|(?<!\d)\d{16}(?!\d)/g;
  var LONG_CODE = /(?<!\d)\d{4}(?:[- ]?\d{4}){2,}(?!\d)/g;
  var ROAD_ADDRESS = /[가-힣]{2,6}(?:특별시|광역시|특별자치시|특별자치도|도|시)\s[가-힣]{1,6}(?:시|군|구)\s[가-힣0-9]{1,12}(?:로|길)\s?\d{1,4}(?:-\d{1,4})?(?:\s?[0-9가-힣-]{1,12}(?:동|호|층))*/g;
  // 라벨이 없어도 찾는 번호와 주소
  var BARE_PATTERNS = [[RRN, 'rrn'], [CARD, 'card'], [ROAD_ADDRESS, 'address'], [LONG_CODE, 'gift']];

  var DOT = ' {0,3}\\. {0,3}';
  // 날짜나 수량 나열과 겹치지 않게 열 자리부터 본다
  var SPACED_NUMBER = NUMBER_START + '(?=(?:\\d(?:' + DOT + '|[ -])?){10})\\d{2,6}(?:(?:' + DOT + '|[ -])' + NOT_NEXT_GROUP + '\\d{2,7}){1,4}(?!\\d)';
  var SPACED_INLINE = {};
  ['account', 'order', 'biz', 'gift'].forEach(function (kind) {
    SPACED_INLINE[kind] = new RegExp('(?:' + LABELS[kind] + ')' + numberEnd(kind) + '(' + SPACED_NUMBER + ')', 'dg');
  });
  // 계좌번호는 라벨과 번호 사이에 은행 이름이나 예금주를 적는 일이 많다
  var BANK_ACCOUNT = new RegExp('(?:' + LABELS.account + ')' + NUMBER_MARK + '\\s*(?:[:：' + DASH + ']\\s*)?' + OPEN + '?(?:[가-힣A-Za-z]{2,12}(?:\\s*' + NOTE + ')?\\s*(?:[:：/,]\\s*)?){1,2}' + OPEN + '?'
    + NUMBER_START + '(' + VALUE_PATTERNS.account + '(?![\\d-]|\\s?원)|' + SPACED_NUMBER + ')', 'dg');
  // 라벨 하나에 번호를 여럿 적으면 뒤 번호는 라벨과 떨어져 있다. 계좌번호는 은행마다 자릿수가 달라서 아홉 자리부터 보고
  // 나머지는 앞 번호와 숫자와 글자의 배열이 같을 때만 같은 종류로 본다
  var LIST_GAP = '[^\\S\\n]{0,3}';
  var LIST_JOINER = CLOSE + '?(?:' + LIST_GAP + NOTE + ')?' + LIST_GAP;
  var LIST_SEPARATOR = '(?:[.,/|;&+·ㆍ・' + DASH + ']|및|또는|[와과](?=\\s))' + LIST_GAP;
  var LISTED_ACCOUNT = '(?:[가-힣A-Za-z]{2,12}(?:' + LIST_GAP + NOTE + ')?' + LIST_GAP + '(?:[:：]' + LIST_GAP + ')?){0,2}' + OPEN + '?' + NOT_NEXT_GROUP
    + '((?=(?:\\d[ .-]?){9})(?:\\d[\\d-]{7,24}\\d(?!-?\\d)|' + SPACED_NUMBER + '))';
  // 값 정규식의 길이 상한에서 잘린 번호의 나머지
  var REST = { account: sticky('[\\d-]*\\d'), order: sticky('[A-Za-z0-9-]*[A-Za-z0-9]'), biz: sticky('[\\d-]*\\d'), gift: sticky('[A-Za-z0-9-]*[A-Za-z0-9]') };
  // 점은 소수나 버전에도 쓰여서 맞춘 글에서 앞뒤에 숫자가 점으로 바로 붙어 있으면 보지 않는다.
  // 가운뎃점은 띄어 써도 맞춘 글에서 붙은 점이 된다
  var DOTTED_RRN = new RegExp('(?<!\\d|\\d\\.)\\d{6}' + DOT + '[1-8]\\d{6}(?!\\.?\\d)');
  var DOTTED_CARD = new RegExp('(?<!\\d|\\d\\.)(?:\\d{4}' + DOT + '){3}\\d{4}(?!\\.?\\d)');
  // 뒤에 " · 35세"처럼 따로 적은 값이 이어지면 맞춘 글에서는 숫자 묶음이 더 있는 것으로 보인다. 원래 글에서는 같은 구분자로 이어진 묶음과 마침표로 바로 붙은 숫자만 센다
  var SAME_DOT = '( {0,3}[.·ㆍ・] {0,3})';
  var SAME_DOTTED_RRN = new RegExp('(?<!\\d|\\d\\.)\\d{6}' + SAME_DOT + '(?<!\\d\\1\\d{6}\\1)[1-8]\\d{6}(?!\\.?\\d|\\1\\d)', 'g');
  var SAME_DOTTED_CARD = new RegExp('(?<!\\d|\\d\\.)\\d{4}' + SAME_DOT + '(?<!\\d\\1\\d{4}\\1)\\d{4}\\1\\d{4}\\1\\d{4}(?!\\.?\\d|\\1\\d)', 'g');
  var ANY_SEPARATOR = new RegExp([
    '(?<=[A-Za-z0-9])[^\\S\\r\\n]{1,3}[' + DASH + ']' + GAP + '(?=[A-Za-z0-9])' + NOT_NEXT_GROUP,
    '(?<=[A-Za-z0-9])[' + DASH + '][^\\S\\r\\n]{1,3}(?=[A-Za-z0-9])' + NOT_NEXT_GROUP,
    '(?<=\\S)[' + DASH + '](?=\\S)',
    '(?<=\\d)' + GAP + '[·ㆍ・]' + GAP + '(?=\\d)',
    '(?<=\\d)[^\\S\\r\\n]{1,3}(?=\\d)'
  ].join('|'), 'g');

  /** 대시는 하이픈, 가운뎃점은 점, 이어진 공백은 한 칸으로 맞춘 글. at은 맞춘 글의 글자마다 원래 글의 위치를 담는다 */
  function plainSeparators(text) {
    var out = '';
    var at = [];
    var from = 0;
    function copy(to) {
      for (var i = from; i < to; i++) at.push(i);
      out += text.slice(from, to);
    }
    text.replace(ANY_SEPARATOR, function (found, index) {
      copy(index);
      out += /[·ㆍ・]/.test(found) ? '.' : /\S/.test(found) ? '-' : ' ';
      at.push(index);
      from = index + found.length;
      return found;
    });
    copy(text.length);
    return { text: out, at: at };
  }

  /** 구분자를 넓혀서 새로 잡힌 값이 가격이나 연도 범위로도 읽히는지 본다 */
  function looksLikeRange(kind, value) {
    if (kind === 'rrn') return !/^\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])/.test(value);
    if (kind !== 'card' && kind !== 'gift') return false;
    if (/\d{5}/.test(value)) return true;
    if (/^(?:(?:19|20)\d\d\D*)+$/.test(value)) return true;
    return /\d \d/.test(value) && /\s[^\s\d]|[^\s\d]\s/.test(value);
  }

  function hashString(str, seedNum) {
    var h1 = 0xdeadbeef ^ seedNum;
    var h2 = 0x41c6ce57 ^ seedNum;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  }

  function pad(n, width) {
    var s = String(n);
    while (s.length < width) s = '0' + s;
    return s;
  }

  function startsWithSurname(word) {
    if (word.length >= 4 && COMPOUND_SURNAMES.indexOf(word.slice(0, 2)) >= 0) return true;
    return SURNAMES.indexOf(word.charAt(0)) >= 0;
  }

  function plausibleName(word) {
    if (!/^[가-힣]{2,4}$/.test(word)) return false;
    if (NOT_NAMES.indexOf(word.slice(0, 2)) >= 0) return false;
    return startsWithSurname(word);
  }

  function plausibleMaskedName(word) {
    if (word.length > 4) return false;
    if (NOT_NAMES.indexOf(word.slice(0, 2)) >= 0) return false;
    return startsWithSurname(word);
  }

  function createPii(seed) {
    var seedNum = hashString(String(seed), 7) % 2147483647;

    function keyed(kind, value) {
      return hashString(kind + '\u0000' + value, seedNum);
    }
    function tail4(kind, value) {
      return pad(keyed(kind, value) % 10000, 4);
    }
    function digitsOf(text) {
      return text.replace(/\D/g, '');
    }

    /** 가입자 번호 앞에서 남겨도 되는 국가번호, 지역번호, 대표번호의 자릿수. 알아보지 못하면 0이다 */
    function phoneHeadLength(value, digits) {
      var service = SERVICE_NUMBER.test(value);
      if (/^\D*\+82/.test(value)) {
        if (digits.length < 10) return 0;
        if (service) return 6;
        return 2 + /^0?(?:2|50\d|\d\d)/.exec(digits.slice(2))[0].length;
      }
      if (service) return 4;
      if (digits.length < 9) return 0;
      var m = /^(?:02|050\d|0\d\d)/.exec(digits);
      return m ? m[0].length : 0;
    }

    function fakePhoneDigits(value) {
      var digits = digitsOf(value);
      if (!digits) return value;
      var tail = tail4('phone', digits);
      // 우연히 원래 끝자리와 같으면 원문이 그대로 남는다
      if (digits.slice(-4) === tail) tail = pad((Number(tail) + 1) % 10000, 4);
      var head = phoneHeadLength(value, digits);
      // 숫자 묶음의 첫 자리에서만 찾는다. 묶음 중간에서도 찾으면 긴 숫자에서 글자마다 끝까지 다시 훑는다
      var lastStart = value.search(/(?<!\d)\d+\D*$/);
      var seen = 0;
      return value.replace(/\d+/g, function (group, at) {
        var kept = group.slice(0, Math.max(0, head - seen));
        seen += group.length;
        if (at < lastStart) return kept + pad('', group.length - kept.length);
        // 남은 자리가 네 자리보다 적어도 tail은 자르지 않는다. 짧은 조각은 원본보다 길어진다
        return kept + pad(tail, group.length - kept.length);
      });
    }

    /** 번호가 올 자리에 이메일도 온다. 숫자만 바꾸면 아이디와 도메인이 남아서 이메일은 이메일 가명으로 바꾼다 */
    function fakeAroundEmails(value, fakeRest) {
      if (value.indexOf('@') < 0) return fakeRest(value);
      var out = '';
      var from = 0;
      value.replace(EMAIL_OR_LOCAL, function (email, domain, at) {
        if (!domain) return email;
        out += fakeRest(value.slice(from, at)) + (/^user\d{3}@example\.com$/i.test(email) ? email : fakeEmail(email));
        from = at + email.length;
        return email;
      });
      return out + fakeRest(value.slice(from));
    }

    function fakePhone(value) {
      return fakeAroundEmails(value, fakePhoneDigits);
    }

    function fakeEmail(value) {
      var h = keyed('email', value.toLowerCase());
      return 'user' + (100 + (h % 900)) + '@example.com';
    }

    function fakeName(word, suffix) {
      var len = word.length;
      var list = POOL[len] || POOL[3];
      return list[keyed('name', word) % list.length] + (suffix || '');
    }

    function fakeDateParts(value) {
      var h = keyed('date', digitsOf(value));
      return { y: 1975 + (h % 30), m: 1 + (Math.floor(h / 30) % 12), d: 1 + (Math.floor(h / 360) % 28) };
    }

    function fakeBirth(value) {
      var p = fakeDateParts(value);
      var m = BIRTH_PARTS.exec(value);
      if (m) {
        var mm = m[3].length === 2 ? pad(p.m, 2) : String(p.m);
        var dd = m[5].length === 2 ? pad(p.d, 2) : String(p.d);
        return p.y + m[2] + mm + m[4] + dd + m[6];
      }
      if (/^\d{8}$/.test(value)) return p.y + pad(p.m, 2) + pad(p.d, 2);
      if (/^\d{6}$/.test(value)) return pad(p.y % 100, 2) + pad(p.m, 2) + pad(p.d, 2);
      return value.replace(/\d/g, '0');
    }

    function fakeRrn(value) {
      var p = fakeDateParts(value);
      var sep = /\D+/.exec(value);
      return pad(p.y % 100, 2) + pad(p.m, 2) + pad(p.d, 2) + (sep ? sep[0] : '') + '1000000';
    }

    function maskDigits(kind, value, keepLetters) {
      var key = kind + ':' + value.replace(/[^A-Za-z0-9]/g, '');
      var tail = tail4(kind, key);
      var total = 0;
      for (var i = 0; i < value.length; i++) if (/\d/.test(value.charAt(i))) total++;
      var seen = 0;
      var out = '';
      for (var k = 0; k < value.length; k++) {
        var c = value.charAt(k);
        if (/\d/.test(c)) {
          seen++;
          out += total >= 4 && seen > total - 4 ? tail.charAt(seen - (total - 4) - 1) : '0';
        } else if (/[A-Za-z]/.test(c)) {
          out += keepLetters ? c : 'X';
        } else {
          out += c;
        }
      }
      return out;
    }

    function fakeCard(value) {
      return maskDigits('card', value, true);
    }

    function fakeAddress(value) {
      var h = keyed('address', value.replace(/\s+/g, ''));
      return '서울특별시 샘플구 예시로 ' + (10 + (h % 90));
    }

    function fakeDigits(value) {
      return maskDigits('barcode', value, false);
    }

    function validAddressValue(value) {
      return /[가-힣]/.test(value) && /\d/.test(value);
    }

    var REPLACERS = {
      name: function (v) { return fakeName(v); },
      rrn: function (v) { return fakeRrn(v); },
      email: function (v) { return fakeEmail(v); },
      phone: function (v) { return fakePhone(v); },
      card: function (v) { return fakeAroundEmails(v, fakeCard); },
      birth: function (v) { return fakeAroundEmails(v, fakeBirth); },
      address: function (v) { return fakeAddress(v); },
      account: function (v) { return fakeAroundEmails(v, function (rest) { return maskDigits('account', rest, true); }); },
      order: function (v) { return fakeAroundEmails(v, function (rest) { return maskDigits('order', rest, true); }); },
      biz: function (v) { return fakeAroundEmails(v, function (rest) { return maskDigits('biz', rest, true); }); },
      gift: function (v) { return maskDigits('gift', v, false); }
    };

    function matchEnd(re, text, at) {
      re.lastIndex = at;
      var m = re.exec(text);
      return m ? at + m[0].length : -1;
    }

    function phoneLikeEnd(text, at, minDigits) {
      var end = matchEnd(PHONE_LIKE, text, at);
      if (end < 0) return -1;
      var value = text.slice(at, end);
      // 두 자리씩만 끊긴 값은 09.00 – 18.00 같은 시간이나 날짜다
      return /\d{3}/.test(value) && digitsOf(value).length >= minDigits ? end : -1;
    }

    /** 전화 라벨 옆에 이어진 번호들의 구간. 앞 번호에서 멈추면 둘째 번호가 원문으로 남아서 번호마다 따로 찾는다 */
    function labeledPhones(text) {
      var spans = [];
      // 앞 라벨이 이미 지나간 번호의 끝. 라벨마다 같은 번호를 끝까지 다시 따라가면 긴 글에서 느려진다
      var passed = {};
      var label;
      PHONE_LABEL.lastIndex = 0;
      while ((label = PHONE_LABEL.exec(text)) !== null) {
        var from = label.index + label[0].length;
        var pos = from;
        var chain = { end: from };
        for (;;) {
          var first = pos === from;
          var start = first ? from : matchEnd(JOINER, text, pos);
          var listed = !first && /\S/.test(text.slice(pos, start));
          var end = Math.max(matchEnd(INTERNATIONAL, text, start), matchEnd(NATIONAL, text, start));
          if (end < 0) end = phoneLikeEnd(text, start, first ? 7 : 9);
          if (end < 0) end = matchEnd(first || listed ? LOCAL : LOCAL_DASHED, text, start);
          if (end < 0) {
            start = matchEnd(WORDS, text, pos);
            end = matchEnd(INTERNATIONAL, text, start);
          }
          if (end < 0) break;
          spans.push([start, end]);
          if (passed[end]) {
            pos = chain.end = passed[end].end;
            break;
          }
          passed[end] = chain;
          pos = chain.end = end;
        }
        if (pos === from && /[은는]/.test(label[0]) && matchEnd(DATE_ONLY, text, from) > 0) continue;
        var runEnd = matchEnd(LABELED_RUN, text, from);
        var rest = text.slice(pos, Math.max(pos, runEnd));
        if (/\d/.test(rest)) spans.push([pos + rest.search(/\d/), runEnd]);
      }
      return spans;
    }

    /**
     * 겹친 구간을 합친 범위까지 모두 바꾸게 정리한다. 뒤 구간을 버리면 앞 구간 밖으로 나온 부분이 원문으로 남는다.
     * 이메일은 잘리면 아이디나 도메인이 남으므로 앞 구간을 줄인다
     */
    function resolveOverlaps(text, found) {
      found.sort(function (a, b) { return a.start - b.start || (b.end - b.start) - (a.end - a.start); });
      var kept = [];
      found.forEach(function (f) {
        var prev = kept[kept.length - 1];
        if (!prev || f.start >= prev.end) {
          kept.push(f);
        } else if (f.end > prev.end && f.kind === 'email') {
          while (prev && prev.start >= f.start) {
            kept.pop();
            prev = kept[kept.length - 1];
          }
          if (prev && prev.end > f.start) {
            prev.end = f.start;
            prev.replacement = REPLACERS[prev.kind](text.slice(prev.start, prev.end));
          }
          kept.push(f);
        } else if (f.end > prev.end) {
          kept.push({ kind: f.kind, start: prev.end, end: f.end, replacement: REPLACERS[f.kind](text.slice(prev.end, f.end)) });
        }
      });
      return kept;
    }

    /** 라벨 옆에서 찾은 번호에 이어 같은 줄에 적은 번호들의 구간. seen에는 이미 이어 본 자리와 덮은 구간의 시작 자리, 마지막으로 훑은 나머지의 구간을 담는다 */
    function listedAfter(kind, text, from, to, seen) {
      var spans = [];
      // "PIN1PIN1"처럼 라벨과 값이 붙어 이어지면 나머지의 끝이 모두 같다. 라벨마다 끝까지 다시 훑지 않는다
      var run = seen.run;
      var end = -1;
      if (run && run[0] <= to && to < run[1]) end = run[1];
      else if (REST[kind]) end = matchEnd(REST[kind], text, to);
      if (end > to) {
        seen.run = [to, end];
        // 값 안에 라벨이 또 있으면 같은 끝까지 여러 번 늘어난다. 더 앞에서 덮은 구간은 다시 담지 않는다
        if (!(seen['rest' + end] <= to)) {
          seen['rest' + end] = to;
          spans.push([to, end]);
        }
      } else end = to;
      // 앞 번호의 배열로 정규식을 만드니 화면의 번호보다 훨씬 긴 값은 잇지 않는다
      while (!seen[end] && (kind === 'account' || end - from <= 64)) {
        seen[end] = true;
        var next = LISTED_ACCOUNT;
        if (kind !== 'account') {
          var shape = text.slice(from, end).replace(/[^]/g, function (c) {
            return /\d/.test(c) ? '\\d' : /[A-Za-z]/.test(c) ? '[A-Za-z]' : /[가-힣]/.test(c) ? '[가-힣]' : '\\' + c;
          });
          next = OPEN + '?' + (kind === 'birth' ? '' : NOT_NEXT_GROUP) + '(' + shape + '(?![A-Za-z0-9]))';
        }
        // 생년월일은 띄어 쓴 다음 날짜가 가입일 같은 다른 값이라 구분자가 있을 때만 잇는다
        var re = new RegExp(LIST_JOINER + (kind === 'birth' ? LIST_SEPARATOR : '(?:' + LIST_SEPARATOR + ')?') + next, 'dy');
        re.lastIndex = end;
        var found = re.exec(text);
        if (!found) break;
        from = found.indices[1][0];
        end = found.indices[1][1];
        spans.push([from, end]);
      }
      return spans;
    }

    /** 글 한 덩어리에서 개인정보 구간을 찾는다. ctxKind가 있으면 글 전체를 그 종류의 값으로 본다 */
    function detect(text, ctxKind) {
      var found = [];
      function add(kind, start, end, replacement) {
        if (replacement !== text.slice(start, end)) found.push({ kind: kind, start: start, end: end, replacement: replacement });
      }

      if (ctxKind) {
        var lead = text.length - text.replace(/^\s+/, '').length;
        var body = text.trim();
        if (body) {
          if (ctxKind === 'name') {
            var suffix = /님$/.test(body) ? '님' : '';
            var word = suffix ? body.slice(0, -1) : body;
            if (plausibleName(word)) add('name', lead, lead + body.length, fakeName(word, suffix));
          } else if (ctxKind === 'address') {
            if (validAddressValue(body)) add('address', lead, lead + body.length, fakeAddress(body));
          } else if (REPLACERS[ctxKind] && /\d|@/.test(body)) {
            add(ctxKind, lead, lead + body.length, REPLACERS[ctxKind](body));
          }
        }
      }

      var m;
      labeledPhones(text).forEach(function (span) {
        add('phone', span[0], span[1], fakePhone(text.slice(span[0], span[1])));
      });
      Object.keys(LABEL_INLINE).forEach(function (kind) {
        if (kind === 'phone') return;
        var re = new RegExp(LABEL_INLINE[kind].source, 'dg');
        while ((m = re.exec(text)) !== null) {
          var value = m[1];
          var span = m.indices[1];
          if (kind === 'name') {
            var nameSuffix = m[2] || '';
            var nameWord = value;
            if (!nameSuffix && value.length >= 3 && /님$/.test(value)) {
              nameSuffix = '님';
              nameWord = value.slice(0, -1);
            }
            if (plausibleName(nameWord)) add('name', span[0], span[1] + (m[2] ? 1 : 0), fakeName(nameWord, nameSuffix));
            // 이름이 아니면 다음 라벨일 수 있어 그 자리부터 다시 찾는다
            else re.lastIndex = span[0];
          } else if (kind === 'address') {
            if (validAddressValue(value)) add('address', span[0], span[1], fakeAddress(value));
            else re.lastIndex = span[0];
          } else if (kind === 'birth' || kind === 'account' || kind === 'order' || kind === 'biz' || kind === 'gift' || kind === 'email') {
            if (/\d|@/.test(value)) add(kind, span[0], span[1], REPLACERS[kind](value));
          }
          if (m[0].length === 0) re.lastIndex++;
        }
      });
      // 구분자가 다른 대시나 가운뎃점이거나 여러 칸 띄어 쓴 번호는 구분자를 맞춘 글에서 같은 자릿수 조건으로 다시 찾는다
      var plain = plainSeparators(text);
      function eachPlain(pattern, group, visit) {
        var again = new RegExp(pattern.source, 'dg');
        while ((m = again.exec(plain.text)) !== null) {
          var from = plain.at[m.indices[group][0]];
          var to = plain.at[m.indices[group][1] - 1] + 1;
          visit(from, to, text.slice(from, to), m.indices[group]);
          // 사업자번호는 값에 한글이 들어가 뒤에 붙은 라벨까지 값으로 잡을 수 있다
          if (group) again.lastIndex = m.indices[group][0] + 1;
        }
      }
      ['birth', 'account', 'order', 'biz', 'gift'].forEach(function (kind) {
        var seen = {};
        [LABEL_INLINE[kind], SPACED_INLINE[kind], kind === 'account' && BANK_ACCOUNT].forEach(function (pattern) {
          if (!pattern) return;
          eachPlain(pattern, 1, function (from, to, value, at) {
            if (!/\d/.test(value)) return;
            add(kind, from, to, REPLACERS[kind](value));
            listedAfter(kind, plain.text, at[0], at[1], seen).forEach(function (span) {
              var start = plain.at[span[0]];
              var end = plain.at[span[1] - 1] + 1;
              // 계좌번호 뒤에는 전화번호나 카드 번호를 이어 적기도 한다. 1588 같은 대표번호는 그대로 두고 나머지는 뒤에서 제 종류로 찾는다
              if (kind === 'account' && span[0] > at[1] && /^(?:0\d{1,2}[-. ]?\d{3,4}[-. ]?\d{4}|1[568]\d\d[-. ]?\d{4}|(?:\d{4}[- ]){3}\d{4})$/.test(text.slice(start, end))) return;
              add(kind, start, end, REPLACERS[kind](text.slice(start, end)));
            });
          });
        });
      });
      BARE_PATTERNS.concat([[DOTTED_RRN, 'rrn'], [DOTTED_CARD, 'card']]).forEach(function (entry) {
        eachPlain(entry[0], 0, function (from, to, value) {
          if (!looksLikeRange(entry[1], value)) add(entry[1], from, to, REPLACERS[entry[1]](value));
        });
      });

      [[SAME_DOTTED_RRN, 'rrn'], [SAME_DOTTED_CARD, 'card']].forEach(function (entry) {
        text.replace(entry[0], function (value, sep, at) {
          if (!looksLikeRange(entry[1], value)) add(entry[1], at, at + value.length, REPLACERS[entry[1]](value));
          return value;
        });
      });

      var re2 = new RegExp(NIM_NAME.source, 'dg');
      while ((m = re2.exec(text)) !== null) {
        if (plausibleName(m[1])) add('name', m.indices[1][0], m.indices[0][1], fakeName(m[1], '님'));
      }
      var re3 = new RegExp(MASKED_NIM_NAME.source, 'dg');
      while ((m = re3.exec(text)) !== null) {
        if (plausibleMaskedName(m[1])) add('name', m.indices[1][0], m.indices[0][1], fakeName(m[1], '님'));
      }
      EMAIL_OR_LOCAL.lastIndex = 0;
      while ((m = EMAIL_OR_LOCAL.exec(text)) !== null) {
        if (m[1] && !/@example\.com$/i.test(m[0])) add('email', m.index, m.index + m[0].length, fakeEmail(m[0]));
      }
      [[PHONE, 'phone'], [PHONE_WIDE, 'phone']].concat(BARE_PATTERNS).forEach(function (entry) {
        var re3 = new RegExp(entry[0].source, 'g');
        while ((m = re3.exec(text)) !== null) {
          add(entry[1], m.index, m.index + m[0].length, REPLACERS[entry[1]](m[0]));
        }
      });

      return resolveOverlaps(text, found);
    }

    function apply(text, spans) {
      var out = '';
      var pos = 0;
      spans.forEach(function (s) {
        out += text.slice(pos, s.start) + s.replacement;
        pos = s.end;
      });
      return out + text.slice(pos);
    }

    function redactText(text, ctxKind) {
      var spans = detect(text, ctxKind);
      return { text: spans.length ? apply(text, spans) : text, spans: spans };
    }

    function labelKindOf(text) {
      var t = text.trim();
      if (t.length === 0 || t.length > 14) return null;
      var kinds = Object.keys(LABEL_ONLY);
      for (var i = 0; i < kinds.length; i++) if (LABEL_ONLY[kinds[i]].test(t)) return kinds[i];
      return null;
    }

    function kindFromHints(hints) {
      var h = String(hints).toLowerCase();
      if (/email|e-mail|이메일/.test(h)) return 'email';
      if (/tel|phone|mobile|휴대폰|전화|연락처/.test(h)) return 'phone';
      if (/bday|birth|생년|생일/.test(h)) return 'birth';
      if (/street|address|addr|주소|배송지/.test(h)) return 'address';
      if (/cc-number|card|카드/.test(h)) return 'card';
      if (/account|계좌/.test(h)) return 'account';
      if (/order|주문|예약/.test(h)) return 'order';
      if (/business|사업자|법인|통신판매/.test(h)) return 'biz';
      if (/pin|barcode|coupon|gift|바코드|쿠폰|핀|교환|인증번호/.test(h)) return 'gift';
      if (/name|이름|성명|수령|받는|예금주|대표자|대표이사/.test(h)) return 'name';
      return null;
    }

    return {
      detect: detect,
      redactText: redactText,
      labelKindOf: labelKindOf,
      kindFromHints: kindFromHints,
      fakeDigits: fakeDigits,
      hash: function (kind, value) { return keyed(kind, value); }
    };
  }

  return createPii;
})()`;
