import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 괄호 밖의 쉼표로만 나눈다. :is(.a,.b) 안의 쉼표는 선택자 구분이 아니다 */
function splitTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/**
 * 규칙 앞의 TS 문법(백틱, 따옴표, 세미콜론)과 주석을 잘라 선택자만 남긴다.
 * 속성 선택자의 따옴표([aria-pressed="true"])에서 자르지 않도록 대괄호 안은 건너뛴다
 */
function selectorText(head: string): string {
  const masked = head.replace(/\[[^\]]*\]/g, (m) => '_'.repeat(m.length));
  const cut = Math.max(
    ...['`', "'", '"', ';', '*/'].map((t) => {
      const i = masked.lastIndexOf(t);
      return i < 0 ? 0 : i + t.length;
    }),
  );
  return head.slice(cut);
}

/** :is(.a,.b) 하나를 풀어 .a와 .b 선택자 두 개로 만든다 */
function expandIs(sel: string): string[] {
  const m = /:is\(([^()]*)\)/.exec(sel);
  if (!m) return [sel];
  return splitTopLevel(m[1]!).flatMap((opt) =>
    expandIs(sel.slice(0, m.index) + opt + sel.slice(m.index + m[0].length)),
  );
}

/**
 * CSS가 든 TS 소스에서 선언 하나라도 match에 걸리는 규칙의 선택자를 쉼표 단위로 모은다.
 * 템플릿 보간(${...})은 지워 CSS 중괄호만 남기고 사용자 정의 속성(--x) 선언은 보지 않는다
 */
export function matchingSelectors(text: string, match: (decl: string) => boolean): string[] {
  const css = text.replace(/\$\{[^{}]*\}/g, '');
  const out: string[] = [];
  for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    const decls = m[2]!.split(';').filter((d) => !d.trim().startsWith('--'));
    if (decls.some(match)) out.push(...splitTopLevel(selectorText(m[1]!)).flatMap(expandIs));
  }
  return out;
}

/** dir 아래 .ts 파일을 돌며 [상대 경로, 내용]을 낸다 */
export function* tsSources(dir: string, only?: RegExp): Generator<[string, string]> {
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || !e.name.endsWith('.ts') || (only && !only.test(e.name))) continue;
    const file = join(e.parentPath, e.name);
    yield [file.slice(dir.length + 1), readFileSync(file, 'utf8')];
  }
}
