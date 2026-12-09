import { detect, splitSentences } from '#engine/humanize/detectors.js';
import type { TourDescriptions } from './tour.js';

export type TourCopyWarningCode = 'COPY_NOT_HAEYO' | 'COPY_AI_TELL';

export interface TourCopyWarning {
  code: TourCopyWarningCode;
  message: string;
}

const HANGUL = /[가-힣]/;
/** 다-체(한다, 이다)와 합니다체 끝. 따옴표나 괄호, 마침표 같은 끝 문장부호는 떼고 본다 */
const PLAIN_ENDING = /(?:다|니다)$/;
const TRAILING = /[\s.!?…"'”’)\]]+$/;

function fields(desc: TourDescriptions): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (desc.overview) out.push(['개요', desc.overview]);
  for (const [path, text] of Object.entries(desc.stops ?? {}).sort())
    out.push([`파일 설명 ${path}`, text]);
  for (const [id, text] of Object.entries(desc.sketch ?? {}).sort())
    out.push([`상자 설명 ${id}`, text]);
  for (const sc of desc.scenarios ?? []) {
    if (sc.question) out.push([`시나리오 ${sc.title} 질문`, sc.question]);
    sc.steps.forEach((st, i) => out.push([`시나리오 ${sc.title} 단계 ${i + 1}`, st.label]));
  }
  return out;
}

/**
 * 세션 모델이 쓴 투어 글에서 해요체가 아닌 문장과 AI 말투를 찾는다. 글은 고치지 않고 경고만 돌려준다.
 * 한글이 없는 글(영어 사용자)은 보지 않는다
 */
export function lintTourCopy(desc: TourDescriptions): TourCopyWarning[] {
  const warnings: TourCopyWarning[] = [];
  for (const [where, text] of fields(desc)) {
    if (!HANGUL.test(text)) continue;
    for (const sentence of splitSentences(text)) {
      const body = sentence.replace(TRAILING, '');
      if (HANGUL.test(body) && PLAIN_ENDING.test(body))
        warnings.push({
          code: 'COPY_NOT_HAEYO',
          message: `${where}: 해요체가 아니다: ${sentence}`,
        });
      for (const hit of detect(sentence))
        warnings.push({
          code: 'COPY_AI_TELL',
          message: `${where}: AI 말투 ${hit.ruleId}: ${sentence}`,
        });
    }
  }
  return warnings;
}
