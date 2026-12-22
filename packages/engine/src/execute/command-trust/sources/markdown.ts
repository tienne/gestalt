import { commandLines, entriesFromLine, type TrustedEntry } from './entry.js';

const SHELL_FENCE_LANGS = new Set(['sh', 'bash', 'shell', 'zsh']);
/** 프롬프트가 붙은 줄만 명령으로 보는 블록 */
const PROMPT_FENCE_LANGS = new Set(['console', 'shell-session', 'sh-session', 'terminal']);

/** 마크다운의 셸 코드 블록에 든 명령 */
export function entriesFromMarkdown(text: string, file: string): TrustedEntry[] {
  const out: TrustedEntry[] = [];
  const base = { source: 'repo-code' as const, location: 'docs' as const, file };
  let fence: string | null = null;
  let lang = '';
  let block: string[] = [];
  let indent = 0;

  const flush = (): void => {
    const promptOnly = PROMPT_FENCE_LANGS.has(lang);
    if (!promptOnly && !SHELL_FENCE_LANGS.has(lang)) return;
    for (const raw of commandLines(block.join('\n'))) {
      const line = raw.trim();
      const prompt = /^[$%]\s+/.exec(line);
      if (promptOnly && !prompt) continue;
      entriesFromLine(prompt ? line.slice(prompt[0].length) : line, base, out);
    }
  };

  for (const line of text.split(/\r?\n/)) {
    const m = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)(.*)$/.exec(line);
    if (fence === null) {
      // 백틱 펜스를 여는 줄에는 백틱이 더 올 수 없다. 있으면 문장 안의 인라인 코드다
      if (m && !(m[2]!.startsWith('`') && m[4]!.includes('`'))) {
        indent = m[1]!.length;
        fence = m[2]!;
        lang = m[3]!.toLowerCase();
        block = [];
      }
      continue;
    }
    if (m && m[2]!.startsWith(fence[0]!) && m[2]!.length >= fence.length && m[3] === '') {
      flush();
      fence = null;
      continue;
    }
    // 목록 아래 들여 쓴 블록은 펜스만큼 당겨야 heredoc을 닫는 줄이 맞는다
    block.push(line.slice(Math.min(indent, line.search(/\S|$/))));
  }
  return out;
}
