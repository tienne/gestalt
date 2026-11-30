#!/usr/bin/env tsx
/**
 * 룰북과 그걸 인용하는 에이전트 문서가 갈라지지 않았는지 검사한다.
 *
 * `ai-tell-quick-rules.md`가 기준인데, 에이전트 14곳이 룰 ID와 금지 어휘를 손으로 옮겨 적는다.
 * 거기서 ID를 지우거나 심각도를 바꿔도 그 사본들은 그대로 남아 아무도 모른 채 어긋난다.
 * 여기서 막는다.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  citedRuleIds,
  isRulebookPath,
  parseRuleBook,
  s1Ids,
  QUICK_RULES_PATH,
} from '#engine/humanize/index.js';
import {
  countByRule,
  proseLines,
  splitLines,
  DETECTABLE_RULE_IDS,
  TABLE_SCANNED_RULE_IDS,
} from '#engine/humanize/detectors.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const PLUGIN = join(ROOT, 'plugin');
const DOCS = join(ROOT, 'docs');
const SRC = join(ROOT, 'src');
const PACKAGES = join(ROOT, 'packages');
const SCRIPTS = join(ROOT, 'scripts');
const TESTS = join(ROOT, 'tests');
/** 레포 루트에 흩어져 있는 산문 문서 */
const ROOT_DOCS = ['README.md', 'README.ko.md', 'CLAUDE.md', 'CHANGELOG.md'];
const rel = (path: string) => path.slice(ROOT.length + 1);
const BASELINE_PATH = join(__dirname, 'humanize-baseline.json');

/** 룰 ID 나열은 목록이지 산문이 아니다 */
const RULE_ID_CHAIN = /^[A-J]-\d{1,2}(?:·[A-J]-\d{1,2})+$/;

/**
 * 룰 문서가 스스로 금지한 표현을 본문에 쓰면 산출물로 샌다.
 * 예시로 인용할 때는 백틱이나 따옴표로 감싼다 — 아래 bareProse가 그건 걷어낸다.
 */
const SELF_CONTAMINATION = ['결론적으로', '요약하자면', '정리하자면', '본질적으로', '핵심적으로'];

/**
 * B-3 대상 음차. 굳어진 음차 화이트리스트에 없는데 자꾸 들어오는 말들이다.
 * 명령어나 제품 기능 이름으로 쓸 때는 백틱으로 감싼다 (`orchestration gate-create`).
 */
const LOANWORDS: Record<string, string> = {
  SSOT: '기준 문서 / 기준값',
  SoT: '기준 문서 / 기준값',
  게이트: '승인 단계 / 검사',
  레이어: '계층 / 묶음 / 단계 / 역할',
};

/** 대체어가 여러 개인 건 자리마다 다르기 때문이다 — 하나 정해 일괄 치환하지 말 것 */
const LOANWORD_HINT = 'style-guide.md §「음차를 옮길 때 — 한 단어로 정하지 않는다」';

/**
 * 이 레포에서 만들어 쓰다가 굳어버린 비유. F-10 계열인데 문서 레지스터에서는 S2라
 * 어투 검사(residual-s1)에 안 걸려서 따로 본다.
 *
 * 테스트를 자물쇠에 빗댄 "잠그다"가 그 예다. 리뷰에서 네 번 반복된 결함을 정리하며
 * 쓰기 시작했는데, 팀에서 쓰는 말도 아니고 사람이 그 자리에서 고를 단어도 아니었다.
 * 관용구를 코드나 규칙에 씌운 "못 박다"도 F-10이 보는 같은 부류라 함께 본다.
 *
 * 명사형 "잠금"이 빠지는 건 문자 클래스에 "금"이 없어서다. 뒤의 선읽기가 막는 건
 * "잠긴파일"처럼 붙여 쓴 꼴뿐이고 띄어 쓴 "잠긴 파일"은 그대로 걸린다.
 * 두 정규식은 detectors.ts 의 F-10 탐지기와 같은 자리를 보되 따로 적혀 있다 —
 * 이쪽 정규식은 문서 레지스터 S2를 잡으므로 대상 파일 목록이 다르다.
 */
const COINED_TERMS: Array<{ pattern: RegExp; term: string; replacement: string }> = [
  {
    // 능동형과 피동형을 함께 본다. 명사형 `잠금`은 문자 클래스가 막는다
    pattern: /잠[그근갔글가긴겨겼기](?![가-힣]*파일)/,
    term: '잠그다(테스트·기준을 자물쇠에 빗댄 자리)',
    replacement: '관련 테스트가 있다 / 기준으로 둔다',
  },
  {
    // 부정 부사가 앞에 붙은 `잘못 박아넣었다`는 뺀다. 사람들이 협의한 자리도 함께
    // 걸리므로 걸린 자리는 사람이 룰북 F-10 축으로 다시 본다
    pattern: /(?<!잘)못\s?박/,
    term: '못 박다(타입·규칙을 관용구로 씌운 자리)',
    replacement: '선언한다 / 정한다 / 고정한다',
  },
];

export interface RuleRefIssue {
  level: 'error' | 'warn';
  file: string;
  message: string;
}

function markdownFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => join(entry.parentPath, entry.name));
}

/**
 * 예시로 인용한 금지어까지 잡으면 못 쓴다 — 따옴표와 괄호 안은 인용으로 본다.
 * 어느 줄이 산문인지는 proseLines가 정한다. 여기서 따로 세면 detect 경로와 갈라진다.
 */
function bareProse(markdown: string): { line: string; number: number }[] {
  return proseLines(markdown).map(({ text, number }) => ({
    line: text
      .replace(/`[^`\n]*`/g, ' ')
      .replace(/"[^"\n]*"|“[^”\n]*”|'[^'\n]*'/g, ' ')
      .replace(/\([^)\n]*\)/g, ' '),
    number,
  }));
}

/**
 * 테스트 제목을 산문으로 돌려준다.
 *
 * 테스트 파일에서 사람이 읽는 서술은 대부분 it과 describe의 문자열이지 주석이 아니다.
 * 주석만 보면 tests를 검사 대상에 넣어도 실제로 걸리는 게 별로 없다.
 */
function testTitles(source: string): { line: string; number: number }[] {
  const out: { line: string; number: number }[] = [];
  const re = /\b(?:it|test|describe)(?:\.\w+)?\(\s*(['"`])([\s\S]*?)\1/g;

  source.split('\n').forEach((raw, index) => {
    for (const match of raw.matchAll(re)) {
      const title = match[2]!;
      if (/[가-힣]/.test(title)) out.push({ line: title, number: index + 1 });
    }
  });

  return out;
}

/** 이 파일의 산문 줄. 소스는 주석, 테스트는 주석과 제목, 나머지는 마크다운 본문이다 */
function proseLinesOf(file: string, content: string): { line: string; number: number }[] {
  if (!file.endsWith('.ts')) return bareProse(content);
  const comments = commentProse(content);
  return file.includes(`${sep}tests${sep}`) || file.endsWith('.test.ts')
    ? [...comments, ...testTitles(content)]
    : comments;
}

/** 따옴표와 백틱 안은 인용이라 판정 대상이 아니다 */
export function stripQuoted(line: string): string {
  return line.replace(/`[^`\n]*`/g, ' ').replace(/"[^"\n]*"|“[^”\n]*”|'[^'\n]*'/g, ' ');
}

/**
 * 코드펜스 안의 `Agent {` 블록 중 `field:` 줄이 없는 블록의 시작 줄 번호(1부터)를 돌려준다.
 * 블록은 그 줄과 같거나 얕은 들여쓰기의 `}` 줄이나 펜스 끝에서 닫힌다고 본다.
 */
function agentBlocksWithoutField(markdown: string, field: string): number[] {
  const lines = markdown.split('\n');
  const missing: number[] = [];
  let fence: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];

    if (fence === null) {
      if (marker) fence = marker;
      continue;
    }
    if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
      fence = null;
      continue;
    }

    const open = /^(\s*)Agent\s*\{\s*$/.exec(line);
    if (!open) continue;

    const indent = open[1]!.length;
    let hasField = false;
    for (let j = i + 1; j < lines.length; j++) {
      const inner = lines[j]!;
      if (/^\s*(`{3,}|~{3,})/.test(inner)) break;
      const close = /^(\s*)\}\s*$/.exec(inner);
      if (close && close[1]!.length <= indent) break;
      if (new RegExp(`^\\s*${field}\\s*:`).test(inner)) {
        hasField = true;
        break;
      }
    }
    if (!hasField) missing.push(i + 1);
  }

  return missing;
}

export const agentBlocksWithoutModel = (markdown: string): number[] =>
  agentBlocksWithoutField(markdown, 'model');

export const agentBlocksWithoutEffort = (markdown: string): number[] =>
  agentBlocksWithoutField(markdown, 'effort');

/**
 * "화이트리스트" 가 적힌 줄에서 가장 긴 가운뎃점 나열을 정착어 목록으로 읽는다.
 * 꼬리의 "… 등 정착어는 그대로 둔다" 는 잘라낸다.
 */
function whitelistTerms(markdown: string): string[] {
  const terms: string[] = [];
  for (const line of markdown.split('\n')) {
    if (!line.includes('화이트리스트')) continue;
    const runs = line.match(/[가-힣][가-힣 ]*(?:·[가-힣][가-힣 ]*)+/g) ?? [];
    const longest = runs.sort((a, b) => b.length - a.length)[0];
    if (!longest) continue;
    for (const raw of longest.split('·')) {
      // 한글 뒤 \b 는 성립하지 않는다. 후행 부정 탐색으로 "등"의 끝을 잡는다
      const term = raw.split(/\s+등(?![가-힣])/)[0]!.trim();
      if (term) terms.push(term);
    }
  }
  return terms;
}

/**
 * 마크다운 제목에서 GitHub 앵커 슬러그를 만든다.
 * 소문자로 내리고 문장부호를 지운 뒤 공백 하나를 하이픈 하나로 바꾼다 —
 * 줄표 앞뒤 공백이 하이픈 두 개로 남는 것까지 GitHub와 같게 둔다.
 */
function anchorSlug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-');
}

/** 코드 펜스 안의 #는 제목이 아니다 */
function headings(markdown: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    else if (!fenced) {
      const match = /^#{1,6}\s+(.+?)\s*$/.exec(line);
      if (match) out.push(match[1]!);
    }
  }
  return out;
}

const slugCache = new Map<string, Set<string>>();

function slugsOf(file: string): Set<string> {
  let slugs = slugCache.get(file);
  if (!slugs) {
    slugs = new Set(headings(readFileSync(file, 'utf-8')).map(anchorSlug));
    slugCache.set(file, slugs);
  }
  return slugs;
}

/**
 * 참조가 가리킨 마크다운 파일의 실제 경로.
 *
 * 마크다운끼리는 상대경로로 걸리지만 소스 주석은 파일명만 적는다. 그래서 이름으로도
 * 찾는데, AGENT.md나 SKILL.md처럼 같은 이름이 여러 벌 있는 건 어느 쪽인지 알 수 없어
 * 못 찾은 것으로 둔다.
 */
function resolveDoc(from: string, target: string): string | null {
  const relative = resolve(dirname(from), target);
  if (existsSync(relative)) return relative;

  const named = [...markdownFiles(PLUGIN), ...markdownFiles(DOCS)].filter((path) =>
    path.endsWith(`${sep}${target}`),
  );
  return named.length === 1 ? named[0]! : null;
}

export function verifyRuleRefs(): RuleRefIssue[] {
  const issues: RuleRefIssue[] = [];
  const book = parseRuleBook(QUICK_RULES_PATH);

  if (book.rules.size === 0) {
    issues.push({
      level: 'error',
      file: rel(QUICK_RULES_PATH),
      message: '룰을 하나도 못 읽었습니다. 표 형식이 바뀌었는지 확인하세요.',
    });
    return issues;
  }

  const known = new Set(book.rules.keys());

  // 1. 에이전트 문서가 인용한 ID가 룰북에 실제로 있는가
  for (const file of markdownFiles(PLUGIN)) {
    if (file === QUICK_RULES_PATH) continue;
    const cited = citedRuleIds(readFileSync(file, 'utf-8'));
    const unknown = cited.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      issues.push({
        level: 'error',
        file: rel(file),
        message: `룰북에 없는 ID 인용: ${unknown.sort().join(', ')}`,
      });
    }
  }

  // 2. 자체검증 목록이 룰북 표와 맞는가
  const checklist = [...book.selfCheckS1, ...book.selfCheckChatS1];
  const strayInChecklist = checklist.filter((id) => !known.has(id));
  if (strayInChecklist.length > 0) {
    issues.push({
      level: 'error',
      file: rel(QUICK_RULES_PATH),
      message: `자체검증 5번이 없는 ID를 열거: ${strayInChecklist.sort().join(', ')}`,
    });
  }

  // 3. S1인데 자체검증 목록에서 빠진 룰 — S2로 흘러 강제되지 않는 자리다
  const declaredS1 = new Set([...s1Ids(book, 'doc'), ...s1Ids(book, 'chat')]);
  const listed = new Set(checklist);
  const detectable = new Set(DETECTABLE_RULE_IDS);
  const missing = [...declaredS1].filter((id) => !listed.has(id)).sort();

  for (const id of missing) {
    issues.push({
      level: detectable.has(id) ? 'error' : 'warn',
      file: rel(QUICK_RULES_PATH),
      message: `${id}은 S1인데 자체검증 5번 목록에 없습니다`,
    });
  }

  // 3b. 반대로 자체검증이 대화 S1이라 부르는데 표는 S2로 둔 룰 — 표를 고쳐야 강제된다
  for (const id of book.selfCheckChatS1) {
    const rule = book.rules.get(id);
    if (rule && rule.chatSeverity !== 'S1') {
      issues.push({
        level: 'error',
        file: rel(QUICK_RULES_PATH),
        message: `${id}은 자체검증이 대화 S1로 부르는데 표 심각도는 ${rule.chatSeverity}입니다`,
      });
    }
  }

  // 3c. 에이전트 문서가 "S1 패턴은 ~다"라고 재진술한 목록이 룰북과 맞는가.
  //     심각도를 내려도 이 사본들은 안 따라와서 낡은 목록이 그대로 강제된다.
  const declaredAnyS1 = new Set([...s1Ids(book, 'doc'), ...s1Ids(book, 'chat')]);
  for (const file of markdownFiles(PLUGIN)) {
    if (file === QUICK_RULES_PATH) continue;
    readFileSync(file, 'utf-8')
      .split('\n')
      .forEach((line, index) => {
        if (!line.includes('S1')) return;
        const stale = citedRuleIds(line).filter((id) => known.has(id) && !declaredAnyS1.has(id));
        if (stale.length > 0) {
          issues.push({
            level: 'error',
            file: `${rel(file)}:${index + 1}`,
            message: `S1 목록에 S1이 아닌 ID: ${stale.sort().join(', ')}`,
          });
        }
      });
  }

  // 3d. 음차 화이트리스트가 에이전트 문서에 두 벌 더 복사돼 있다.
  //     사본이 룰북에 없는 말을 정착어라고 우기면 그 말만 교정에서 빠져나간다.
  const allowed = new Set(whitelistTerms(readFileSync(QUICK_RULES_PATH, 'utf-8')));
  for (const file of markdownFiles(PLUGIN)) {
    if (file === QUICK_RULES_PATH) continue;
    const stray = whitelistTerms(readFileSync(file, 'utf-8')).filter((t) => !allowed.has(t));
    if (stray.length > 0) {
      issues.push({
        level: 'error',
        file: rel(file),
        message: `룰북 화이트리스트에 없는 정착어 주장: ${stray.sort().join(', ')}`,
      });
    }
  }

  // 4. 룰 문서가 자기가 금지한 표현을 본문에 쓰고 있는가
  for (const file of markdownFiles(join(PLUGIN, 'role-agents'))) {
    for (const { line, number } of bareProse(readFileSync(file, 'utf-8'))) {
      for (const banned of SELF_CONTAMINATION) {
        if (line.includes(banned)) {
          issues.push({
            level: 'error',
            file: `${rel(file)}:${number}`,
            message: `금지 표현을 본문에 사용: ${banned}`,
          });
        }
      }
    }
  }

  // 5. 화이트리스트에 없는 음차 (B-3) — 에이전트와 스킬 문서 전체가 대상
  for (const file of markdownFiles(PLUGIN)) {
    for (const { line, number } of bareProse(readFileSync(file, 'utf-8'))) {
      for (const [word, replacement] of Object.entries(LOANWORDS)) {
        if (line.includes(word)) {
          issues.push({
            level: 'error',
            file: `${rel(file)}:${number}`,
            message: `B-3 음차: ${word} → ${replacement} (${LOANWORD_HINT})`,
          });
        }
      }
    }
  }

  // 6. 에이전트가 읽는 문서에 S1 어투 패턴이 늘어나지 않았는가.
  //    문서가 AI-tell을 담고 있으면 에이전트가 그걸 배워 산출물로 내보낸다.
  //    남은 건 대부분 탐지기가 못 가리는 오탐이라 0건이 아니라 베이스라인을 기준으로 둔다.
  const baseline = readBaseline();
  for (const [file, count] of countS1ByFile()) {
    const allowed = baseline[file] ?? 0;
    if (count > allowed) {
      issues.push({
        level: 'error',
        file,
        message: `S1 어투 패턴 ${count}건 (허용 ${allowed}건). 고치거나 pnpm humanize:baseline 으로 기준을 낮춘다`,
      });
    }
  }

  // 7. 이 레포에서 만들어 쓴 비유가 산문에 남아 있는가.
  //    어투 검사가 S2로 흘려보내는 자리라 여기서 따로 본다.
  for (const file of proseTargets()) {
    const content = readFileSync(file, 'utf-8');
    for (const { line, number } of proseLinesOf(file, content)) {
      // 인용은 예외다. 룰을 설명하려면 그 말을 적어야 한다 — bareProse와 같은 기준
      const prose = stripQuoted(line);
      for (const { pattern, term, replacement } of COINED_TERMS) {
        if (pattern.test(prose)) {
          issues.push({
            level: 'error',
            file: `${rel(file)}:${number}`,
            message: `만들어 쓴 비유: ${term} → ${replacement}`,
          });
        }
      }
    }
  }

  // 8. 문서 안의 절을 가리킨 참조가 실제 제목과 맞는가.
  //    표기가 제각각이면 검사할 수 없어서 제목을 고쳐도 참조만 조용히 낡는다.
  //    style-guide.md 의 "다른 문서의 절을 가리킬 때"가 정한 두 가지 꼴만 통과시킨다.
  for (const file of proseTargets()) {
    const isMarkdown = file.endsWith('.md');

    readFileSync(file, 'utf-8')
      .split('\n')
      .forEach((raw, index) => {
        // 예시로 적은 표기까지 잡으면 규칙 문서 자신이 걸린다 — 백틱 안은 인용으로 본다
        const line = raw.replace(/`[^`\n]*`/g, ' ');
        const at = `${rel(file)}:${index + 1}`;

        // 8a. 마크다운끼리는 앵커 링크로 건다
        if (isMarkdown && line.includes('§')) {
          issues.push({
            level: 'error',
            file: at,
            message: '마크다운에서는 § 대신 앵커 링크를 쓴다 — `[제목](파일.md#슬러그)`',
          });
        }

        // 8b. 앵커 링크가 가리킨 제목이 그 문서에 있는가
        for (const [, target, slug] of line.matchAll(/\]\(([^)\s#]*\.md)?#([^)\s]+)\)/g)) {
          const doc = target ? resolveDoc(file, target) : file;
          if (!doc) {
            issues.push({ level: 'error', file: at, message: `없는 문서 참조: ${target}` });
          } else if (!slugsOf(doc).has(slug!)) {
            issues.push({
              level: 'error',
              file: at,
              message: `${target ?? '이 문서'}에 없는 앵커: #${slug}`,
            });
          }
        }

        // 8c. 소스 주석의 §「제목」이 제목 전문과 맞는가
        for (const [, target, title] of line.matchAll(/([\w.-]+\.md)\s*§\s*「([^」]+)」/g)) {
          const doc = resolveDoc(file, target!);
          if (!doc) {
            issues.push({ level: 'error', file: at, message: `없는 문서 참조: ${target}` });
          } else if (!slugsOf(doc).has(anchorSlug(title!))) {
            issues.push({
              level: 'error',
              file: at,
              message: `${target}에 없는 제목: 「${title}」 (제목 전문을 그대로 옮긴다)`,
            });
          }
        }

        // 8d. 낫표 없이 쓴 § — 제목이 어디서 끝나는지 알 수 없어 검사가 비켜간다
        if (!isMarkdown && /\.md\s*§\s*(?!「)/.test(line)) {
          issues.push({
            level: 'error',
            file: at,
            message: '§ 뒤 제목은 낫표로 감싼다 — `파일.md §「제목 전문」`',
          });
        }
      });
  }

  // 9. 스킬이 서브에이전트를 띄우는 Agent 블록에 model과 effort가 빠졌는가.
  //    model을 비우면 세션 모델을 그대로 물려받아 tier 설계가 무력해진다.
  //    effort를 비우면 세션 effort를 물려받아 작업별 세트가 풀린다.
  for (const file of markdownFiles(join(PLUGIN, 'skills'))) {
    if (!file.endsWith(`${sep}SKILL.md`)) continue;
    const text = readFileSync(file, 'utf-8');
    for (const number of agentBlocksWithoutModel(text)) {
      issues.push({
        level: 'error',
        file: `${rel(file)}:${number}`,
        message:
          'Agent 블록에 model이 없다 — 생략하면 세션 모델을 상속한다. plugin/skills/_shared/agent-model.md 절차로 채운다',
      });
    }
    for (const number of agentBlocksWithoutEffort(text)) {
      issues.push({
        level: 'error',
        file: `${rel(file)}:${number}`,
        message:
          'Agent 블록에 effort가 없다 — 생략하면 세션 effort를 상속한다. plugin/skills/_shared/agent-model.md 표에서 고른다',
      });
    }
  }

  return issues;
}

/**
 * S1 검사 대상. 사람이 읽을 한국어 산문이 있는 자리는 전부 넣는다.
 *
 * 에이전트 문서만 훑던 때는 docs와 README, 소스 주석에 같은 패턴이 쌓여도 아무도
 * 몰랐다. writing-reviewer를 도입한 브랜치가 정작 그 세 자리에 C-11을 일곱 개
 * 남긴 게 이 범위 차이 때문이라, 검사도 사람이 읽는 자리까지 따라간다.
 *
 * scripts와 tests도 넣는다. 검사기 자신이 검사 밖에 있으면 같은 일이 또 난다 —
 * 실제로 이 파일의 주석에 '잠근다'가 남아 있는 걸 사람이 눈으로 찾았다.
 */
export function proseTargets(): string[] {
  const rootDocs = ROOT_DOCS.map((name) => join(ROOT, name)).filter((path) => existsSync(path));
  return [
    ...markdownFiles(PLUGIN),
    ...markdownFiles(DOCS),
    ...rootDocs,
    ...sourceFiles(SRC),
    ...packageSourceDirs().flatMap(sourceFiles),
    ...sourceFiles(SCRIPTS),
    ...sourceFiles(TESTS),
  ];
}

/** 떼어낸 워크스페이스 패키지의 src와 tests. 루트 src, tests와 똑같이 검사한다 */
function packageSourceDirs(): string[] {
  if (!existsSync(PACKAGES)) return [];
  return readdirSync(PACKAGES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => ['src', 'tests'].map((dir) => join(PACKAGES, entry.name, dir)))
    .filter((dir) => existsSync(dir));
}

function sourceFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => join(entry.parentPath, entry.name));
}

/**
 * 소스 파일에서 주석만 뽑아 산문처럼 돌려준다.
 *
 * 코드 본문은 대상이 아니다. 문자열 리터럴 안의 한글도 빼는데, 프롬프트 템플릿이
 * 대부분이라 어투 룰로 재면 오탐만 는다. 사람이 읽는 설명은 주석에 있다.
 *
 * 줄을 통째로 차지하는 주석과 코드 뒤에 붙는 줄끝 주석을 모두 본다. 이 레포에는
 * `filePath: string; // .gestalt-kb 경로` 같은 줄끝 주석이 흔하다.
 *
 * 백틱 문자열 안은 건너뛴다. 템플릿 리터럴에 들어간 예시 코드의 `//`를 주석으로
 * 세면 문자열 데이터를 산문으로 오인해 검사하게 된다.
 */
export function commentProse(source: string): { line: string; number: number }[] {
  const out: { line: string; number: number }[] = [];
  let inBlock = false;
  let inTemplate = false;

  source.split('\n').forEach((raw, index) => {
    const trimmed = raw.trim();
    let text: string | null = null;

    if (inBlock) {
      text = trimmed.replace(/^\*+\s?/, '').replace(/\*\/.*$/, '');
      if (trimmed.includes('*/')) inBlock = false;
    } else if (inTemplate) {
      // 템플릿이 이 줄에서 닫히면 그 뒤는 다시 코드다. 닫힌 자리 이후만 본다
      if (countBackticks(raw) % 2 === 1) {
        inTemplate = false;
        text = trailingComment(raw.slice(raw.lastIndexOf('`') + 1));
      }
    } else if (trimmed.startsWith('/*')) {
      text = trimmed.replace(/^\/\*+\s?/, '').replace(/\*\/.*$/, '');
      if (!trimmed.includes('*/')) inBlock = true;
    } else if (trimmed.startsWith('//')) {
      text = trimmed.replace(/^\/\/+\s?/, '');
    } else {
      text = trailingComment(raw);
      if (countBackticks(raw) % 2 === 1) inTemplate = true;
    }

    if (text && /[가-힣]/.test(text)) out.push({ line: text, number: index + 1 });
  });

  return out;
}

/**
 * 템플릿 경계를 세는 백틱 수.
 *
 * 따옴표와 정규식 안의 백틱은 빼고 센다. `/<!--|-->|```/g` 같은 정규식 리터럴에
 * 백틱이 홀수 개 들어가면 그 줄부터 파일 끝까지 템플릿 안으로 오인해서, 아래 주석이
 * 통째로 검사에서 빠진다. 실제로 summarizer.ts에서 그 일이 났다.
 */
export function countBackticks(line: string): number {
  return (maskLiterals(line, { keepBackticks: true }).match(/(?<!\\)`/g) ?? []).length;
}

/**
 * 문자열과 정규식 리터럴을 같은 길이의 공백으로 덮는다.
 *
 * 자리를 그대로 비워둬야 원본에서 잘라낼 위치가 안 어긋난다. 이스케이프된 따옴표를
 * 짝으로 세면 엉뚱한 구간이 노출되므로 백슬래시 다음 글자는 건너뛴다.
 * 정규식 리터럴을 안 덮으면 `/https:\/\//` 안의 슬래시가 주석 시작으로 읽힌다.
 */
function maskLiterals(raw: string, options: { keepBackticks?: boolean } = {}): string {
  const out = raw.split('');
  let quote: string | null = null;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;

    if (quote) {
      if (ch === '\\') {
        out[i] = ' ';
        if (i + 1 < raw.length) out[++i] = ' ';
        continue;
      }
      out[i] = ' ';
      if (ch === quote) quote = null;
      continue;
    }

    // 템플릿 경계를 셀 때는 백틱을 남긴다. 그걸 세러 온 것이라서다
    if (ch === '`' && options.keepBackticks) continue;

    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      out[i] = ' ';
      continue;
    }

    // 정규식 리터럴. 나눗셈과 헷갈리지 않게 앞이 =·(·,·: 인 자리만 본다
    if (ch === '/' && raw[i + 1] !== '/' && raw[i + 1] !== '*') {
      const before = raw.slice(0, i).trimEnd();
      if (/[=(,:[!&|?+]$/.test(before) || before === '') {
        let j = i + 1;
        while (j < raw.length && raw[j] !== '/') {
          if (raw[j] === '\\') j++;
          j++;
        }
        if (j < raw.length) {
          for (let k = i; k <= j; k++) out[k] = ' ';
          i = j;
        }
      }
    }
  }

  return out.join('');
}

/**
 * 코드 뒤에 붙는 `// ...` 와 `/* ... *\/` 를 뽑는다.
 *
 * 문자열과 정규식 리터럴은 maskLiterals가 먼저 덮는다. URL의 `//`나 정규식 안의
 * 슬래시를 주석 시작으로 읽지 않으려는 것이다.
 */
function trailingComment(raw: string): string | null {
  const masked = maskLiterals(raw);

  const lineAt = masked.indexOf('//');
  if (lineAt !== -1) {
    return (
      raw
        .slice(lineAt)
        .replace(/^\/\/+\s?/, '')
        .trim() || null
    );
  }

  const block = /\/\*([\s\S]*?)\*\//.exec(masked);
  if (block) {
    const from = block.index + 2;
    return raw.slice(from, from + block[1]!.length).trim() || null;
  }

  return null;
}

/** 파일별 S1 건수. 룰 예외(용어 목록, 룰 ID 나열)는 세지 않는다 */
export function countS1ByFile(): Map<string, number> {
  const book = parseRuleBook();
  const targets = s1Ids(book, 'doc');
  const tableTargets = targets.filter((id) => TABLE_SCANNED_RULE_IDS.includes(id));
  const counts = new Map<string, number>();

  for (const file of proseTargets()) {
    const content = readFileSync(file, 'utf-8');
    let total = 0;

    // 표 셀도 어휘 룰로 센다. 사고가 난 자리가 표 셀이었는데 여기가 표를 안 보면
    // 코멘트만 표까지 검사받고 레포 자신은 표에 같은 말이 남아도 0건으로 센다.
    //
    // 산문은 줄마다 세는데 표는 통째로 넘긴다. 산문 쪽이 줄 단위인 건 걸린 자리의 줄
    // 번호를 알아야 해서이고, 표는 셀을 이어 붙여야 어휘가 온전히 남는다. 어휘 룰만
    // 거는 자리라 여러 줄에 걸친 판정이 없어 이어 붙여도 셈이 안 어긋난다
    if (file.endsWith('.md') && !isRulebookPath(file) && tableTargets.length > 0) {
      const cells = splitLines(content)
        .table.map(({ text }) => text)
        .join('\n');
      for (const n of countByRule(cells, tableTargets).values()) total += n;
    }

    for (const { line } of proseLinesOf(file, content)) {
      // 굳어진 음차 화이트리스트는 C-12 예외다
      if (line.includes('화이트리스트')) continue;
      const prose = line.replace(/[가-힣A-Za-z0-9-]+(?:·[가-힣A-Za-z0-9-]+)+/g, (chain) =>
        RULE_ID_CHAIN.test(chain) ? ' ' : chain,
      );
      for (const n of countByRule(prose, targets).values()) total += n;
    }
    if (total > 0) counts.set(rel(file), total);
  }

  return counts;
}

function readBaseline(): Record<string, number> {
  try {
    return JSON.parse(readFileSync(BASELINE_PATH, 'utf-8')) as Record<string, number>;
  } catch {
    return {};
  }
}

const __filename = fileURLToPath(import.meta.url);
const isDirectRun = process.argv[1] !== undefined && resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  const issues = verifyRuleRefs();
  const errors = issues.filter((i) => i.level === 'error');

  for (const issue of issues) {
    const tag = issue.level === 'error' ? 'ERROR' : 'WARN ';
    console.error(`${tag} ${issue.file} — ${issue.message}`);
  }

  if (errors.length > 0) {
    console.error(`\n룰 참조 정합 실패: ${errors.length}개`);
    process.exit(1);
  }
  console.log(`룰 참조 정합 통과 (경고 ${issues.length}개)`);
}
