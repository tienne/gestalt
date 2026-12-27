import type { SpecHistoryEntry } from '../core/types.js';
import { hasHangul, koreanEojeols } from '../utils/ko-text.js';

// 짧은 주제는 주제 단어가 얼마나 들어 있는지(coverage)로, 긴 주제는 두 문장이 서로 얼마나
// 닮았는지(similarity)로 갈린다. 긴 주제는 관련 스펙도 coverage가 낮고 짧은 주제는 similarity가 낮아서
// 둘 중 하나만 넘으면 된다
const MIN_COVERAGE = 0.35;
const MIN_SIMILARITY = 0.18;
// 1등보다 한참 덜 닮은 스펙은 흔한 단어만 겹친 경우가 많다
const MIN_RATIO_TO_BEST = 0.5;
// 단어 하나만 겹친 스펙은 대개 다른 이야기다. 주제가 한 단어일 때만 하나로 충분하다
const MIN_SHARED_WORDS = 2;

const EN_STOPWORDS = new Set(
  (
    'a all an and any are as at be but by can could do for from had has have how i if in into is it ' +
    'its my no not of on or our should so that the this to up was we were what when where which why ' +
    'will with would you your'
  ).split(' '),
);

const HANGUL_BASE = 0xac00;
const FINALS = 28;

/** "넣는다", "만든다"처럼 받침 뒤에 "다"가 붙은 서술어. 주제를 가리키는 말이 아니라서 뺀다 */
function isPredicate(eojeol: string): boolean {
  if (eojeol.length < 2 || !eojeol.endsWith('다')) return false;
  return (eojeol.charCodeAt(eojeol.length - 2) - HANGUL_BASE) % FINALS !== 0;
}

function searchWords(text: string): string[] {
  const words = new Set<string>();
  for (const { stem, surface } of koreanEojeols(text)) {
    if (stem.length >= 2 && !isPredicate(surface)) words.add(stem);
  }
  for (const [word] of text.toLowerCase().matchAll(/[a-z][a-z0-9]+/g)) {
    if (EN_STOPWORDS.has(word)) continue;
    words.add(/[^s]s$/.test(word) && word.length > 3 ? word.slice(0, -1) : word);
  }
  return [...words];
}

/**
 * 한글은 조사가 겹치거나("인터뷰에서도") 붙여 쓴 말("결제단계")이 있어 앞이나 뒤가 같으면 같은 말로 본다.
 * 영문에 같은 기준을 쓰면 "port"와 "report"가 섞여서 똑같을 때만 맞춘다
 */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (!hasHangul(a) || !hasHangul(b)) return false;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return long.startsWith(short) || long.endsWith(short);
}

const sum = (values: number[]) => values.reduce((acc, v) => acc + v, 0);
const squareSum = (values: number[]) => values.reduce((acc, v) => acc + v ** 2, 0);

/**
 * 주제와 단어가 겹치는 스펙을 비슷한 순서로 돌려준다. 모델 없이 글자만 비교한다.
 * 드문 단어일수록 무겁게 치고 기준에 못 미치면 빈 배열을 돌려준다.
 */
export function searchSpecs(
  topic: string,
  specs: SpecHistoryEntry[],
  topK: number,
): SpecHistoryEntry[] {
  const topicWords = searchWords(topic);
  if (topicWords.length === 0 || specs.length === 0) return [];

  const docs = specs.map((spec) => ({ spec, words: searchWords(String(spec.goal ?? '')) }));
  const rarity = (containing: number) => Math.log(1 + (docs.length + 1) / (containing + 1));
  const topicWeights = topicWords.map((t) =>
    rarity(docs.filter((d) => d.words.some((w) => sameWord(t, w))).length),
  );
  // 스펙 쪽 단어는 문장 길이를 맞추는 데만 쓴다. 완전히 같은 말끼리만 세야 스펙이 늘어도 느려지지 않는다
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
