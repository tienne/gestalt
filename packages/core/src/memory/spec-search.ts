import type { SpecHistoryEntry } from '../core/types.js';
import { hasHangul, KO_STOPWORDS, koreanEojeols, stripSuffix } from '../utils/ko-text.js';

// 짧은 주제는 주제 단어가 얼마나 들어 있는지(coverage)로, 긴 주제는 두 문장이 서로 얼마나
// 닮았는지(similarity)로 갈린다. 긴 주제는 관련 스펙도 coverage가 낮고 짧은 주제는 similarity가 낮아서
// 둘 중 하나만 넘으면 된다
const MIN_COVERAGE = 0.35;
const MIN_SIMILARITY = 0.18;
// 1등보다 한참 덜 닮은 스펙은 흔한 단어만 겹친 경우가 많다
const MIN_RATIO_TO_BEST = 0.5;
// 단어 하나만 겹친 스펙은 대개 다른 이야기다. 주제가 한 단어일 때만 하나로 충분하다
const MIN_SHARED_WORDS = 2;
// 띄어쓰기 없는 긴 한글에서는 낱말을 뽑는 정규식 비용이 길이의 제곱으로 는다. 주제와 goal은 앞부분만
// 비교한다. 실제 goal은 길어야 수백 자다
const MAX_COMPARED_CHARS = 2000;

// want, add, make, new는 "I want to add ..."처럼 부탁하는 말에 붙는다
const EN_STOPWORDS = new Set(
  (
    'a add all an and any are as at be but by can could do for from had has have how i if in into is ' +
    'it its make my new no not of on or our should so that the this to up want was we were what when ' +
    'where which why will with would you your'
  ).split(' '),
);

const ONE_SYLLABLE_STOPWORDS = '이 그 저 새 각 및 등 중 때 후 전 내 위 몇 건 개 번 두 세'.split(
  ' ',
);
// "코드 리뷰"에서 "코드"를 빼면 "리뷰" 하나만 남아 상품 리뷰까지 걸린다
const STOPWORDS = new Set(
  [...KO_STOPWORDS, ...ONE_SYLLABLE_STOPWORDS].filter((w) => w !== '코드' && w !== '파일'),
);
const LOOSE_STOPWORDS = new Set([...STOPWORDS].filter((w) => w.length === 1));

const HANGUL_BASE = 0xac00;
const FINALS = 28;
const FINAL_NIEUN = 4;
const FINAL_SSANGSIOT = 20;

/**
 * "넣는다", "만들었다"처럼 "ㄴ다"나 "ㅆ다"로 끝나는 서술어. 주제를 가리키는 말이 아니라서 뺀다.
 * 받침을 다 보면 "람다" 같은 명사까지 빠진다
 */
function isPredicate(eojeol: string): boolean {
  if (eojeol.length < 2 || !eojeol.endsWith('다')) return false;
  const final = (eojeol.charCodeAt(eojeol.length - 2) - HANGUL_BASE) % FINALS;
  return final === FINAL_NIEUN || final === FINAL_SSANGSIOT;
}

/** "만들고 싶어", "필요해"처럼 부탁하는 말의 줄기 */
const REQUEST_STEM =
  /^(만들|만드|만든|싶|필요$|필요[하한해할]|하고$|하고싶|하려|[있했됐]으면|좋겠)/;
const REQUEST_ENDING = /(줘요?|줄래요?|주세요)$/;
// "로그인 구현해줘"의 "구현". 불용어로 두면 "구현 계획"과 "성능 개선"이 한 단어만 남아 무관한 스펙까지 걸린다
const REQUESTED_WORK =
  /(?<=\S\s+)(?:구현(?=해|하고|하려|한다|하기|\s*$)|개선(?=해|하고|하려|한다|하기))[가-힣]*/g;

function koreanWords(text: string, stopwords: ReadonlySet<string>): string[] {
  const nouns = text
    // "예약한다"와 "예약해줘"는 어절째 빼면 "예약"까지 사라진다
    .replace(/(?<=[가-힣]{2})(한다|된다|했다|해\s*(?:줘요?|줄래요?|주세요))(?![가-힣])/g, '')
    // "붙여 주세요"의 "붙여". "내"와 "애"로 끝나는 말은 "안내" 같은 명사가 많아 낱말로 적는다
    .replace(
      /(?:[가-힣]*[어여아려쳐워춰꿔겨켜눠]|(?<![가-힣])(?:보내|없애))\s+(?=줘|줄래|주세요)/g,
      '',
    );
  return koreanEojeols(nouns, stopwords)
    .filter(
      ({ stem, surface }) =>
        !isPredicate(surface) && !REQUEST_ENDING.test(surface) && !REQUEST_STEM.test(stem),
    )
    .map(({ stem }) => (/^.[을를에]$/.test(stem) ? stem[0]! : stem))
    .filter((word) => !stopwords.has(word));
}

/** 단수와 복수가 같은 꼴이 되게 줄인다. 사전에 있는 낱말로 남지는 않는다("caches"와 "cache"는 "cach") */
function englishStem(word: string): string {
  let stem = word;
  while (stem.length > 3) {
    const next = stem
      .replace(/([^s])s$/, '$1')
      .replace(/ie$/, 'y')
      .replace(/(s|x|ch|sh)e$/, '$1');
    if (next === stem) break;
    stem = next;
  }
  return stem;
}

function englishWords(text: string): string[] {
  const singular = text.replace(/\b([A-Z]{2,})s\b/g, '$1').toLowerCase();
  return [...singular.matchAll(/[a-z][a-z0-9]+/g)]
    .filter(([word]) => !EN_STOPWORDS.has(word))
    .map(([word]) => englishStem(word));
}

function searchWords(text: string, stopwords: ReadonlySet<string>): string[] {
  return [...new Set([...koreanWords(text, stopwords), ...englishWords(text)])];
}

// "인"과 "함"은 "로그"와 "로그인", "보관"과 "보관함"이 섞여서 넣지 않는다
const WORD_TAILS = '들 할 한 해 했 된 될 됐 됨 시 중'.split(' ');

// stripSuffix가 "앱으로"에서 "로"만 떼어 "앱으"로 남기므로 "으"도 받는다
const PARTICLES = new Set(
  '의 은 는 이 가 도 만 과 와 로 으 으로 에서 까지 부터 이나 마다 들'.split(' '),
);
/** 한 글자 말에 조사가 붙은 것처럼 보이는 명사 */
const NOT_PARTICLED = new Set(
  '회의 문의 동의 주의 정의 차이 길이 종이 평가 단가 원가 주가 시도 별도 연도 속도 지도 초과'.split(
    ' ',
  ),
);

/**
 * 한글은 조사가 겹치거나("인터뷰에서도") 붙여 쓴 말("결제단계")이 있어 앞이나 뒤가 같으면 같은 말로 본다.
 * 한 글자만 더 붙은 말은 "로그"와 "로그인"처럼 다른 낱말이 많아 조사와 WORD_TAILS일 때만 받는다. 그래서
 * "결제"로 "결제창"은 못 찾는다. 한 글자 말은 "앱의"처럼 조사만 붙은 꼴을 받는다.
 * 영문에 앞뒤 일치 기준을 쓰면 "port"와 "report"가 섞여서 똑같을 때만 맞춘다
 */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (!hasHangul(a) || !hasHangul(b)) return false;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (short.length < 2) {
    return long.startsWith(short) && PARTICLES.has(long.slice(1)) && !NOT_PARTICLED.has(long);
  }
  if (long.length - short.length < 2) {
    return stripSuffix(long) === short || WORD_TAILS.some((tail) => long === short + tail);
  }
  return long.startsWith(short) || long.endsWith(short);
}

const sum = (values: number[]) => values.reduce((acc, v) => acc + v, 0);
const squareSum = (values: number[]) => values.reduce((acc, v) => acc + v ** 2, 0);

function matchSpecs(topic: string, specs: SpecHistoryEntry[], topK: number): SpecHistoryEntry[] {
  // "기능 정리"처럼 흔한 말로만 된 주제는 다 빼면 찾을 말이 없다
  const stopwords = searchWords(topic, STOPWORDS).length > 0 ? STOPWORDS : LOOSE_STOPWORDS;
  const topicWords = searchWords(topic, stopwords);
  if (topicWords.length === 0 || specs.length === 0) return [];

  const docs = specs.map((spec) => ({
    spec,
    words: searchWords(String(spec.goal ?? '').slice(0, MAX_COMPARED_CHARS), stopwords),
  }));
  const rarity = (containing: number) => Math.log(1 + (docs.length + 1) / (containing + 1));
  const topicWeights = topicWords.map((t) =>
    rarity(docs.filter((d) => d.words.some((w) => sameWord(t, w))).length),
  );
  // docCounts는 문장 길이를 맞추는 데만 쓴다. 스펙 단어끼리는 완전히 같은 말만 세서 비용이 스펙 수의
  // 제곱으로 늘지 않게 한다
  const docCounts = new Map<string, number>();
  for (const { words } of docs) {
    for (const w of words) docCounts.set(w, (docCounts.get(w) ?? 0) + 1);
  }

  const topicSum = sum(topicWeights);
  const topicSquareSum = squareSum(topicWeights);
  const matches = docs
    .map(({ spec, words }) => {
      const shared = topicWeights.filter((_, i) => words.some((w) => sameWord(topicWords[i]!, w)));
      const docSquareSum = squareSum(words.map((w) => rarity(docCounts.get(w)!)));
      return {
        spec,
        sharedCount: shared.length,
        coverage: sum(shared) / topicSum,
        similarity: squareSum(shared) / Math.sqrt(topicSquareSum * docSquareSum),
      };
    })
    .filter(
      (m) =>
        m.sharedCount >= Math.min(MIN_SHARED_WORDS, topicWords.length) &&
        (m.coverage >= MIN_COVERAGE || m.similarity >= MIN_SIMILARITY),
    )
    .sort((a, b) => b.similarity - a.similarity);

  const best = matches[0]?.similarity ?? 0;
  return matches
    .filter((m) => m.similarity >= best * MIN_RATIO_TO_BEST)
    .slice(0, topK)
    .map((m) => m.spec);
}

/**
 * 주제와 단어가 겹치는 스펙을 비슷한 순서로 돌려준다. 모델 없이 글자만 비교한다.
 * 드문 단어일수록 무겁게 치고 기준에 못 미치면 빈 배열을 돌려준다.
 */
export function searchSpecs(
  topic: string,
  specs: SpecHistoryEntry[],
  topK: number,
): SpecHistoryEntry[] {
  const comparedTopic = topic.slice(0, MAX_COMPARED_CHARS);
  // goal도 "~ 구현"으로 끝나는 일이 많아 그 말까지 겹친 스펙을 먼저 찾는다
  const found = matchSpecs(comparedTopic, specs, topK);
  if (found.length > 0) return found;

  const topicWithoutRequest = comparedTopic.replace(REQUESTED_WORK, '');
  // 부탁 낱말을 빼고 남는 말이 없으면 다시 찾지 않는다
  const canRetry =
    topicWithoutRequest !== comparedTopic && searchWords(topicWithoutRequest, STOPWORDS).length > 0;
  return canRetry ? matchSpecs(topicWithoutRequest, specs, topK) : found;
}
