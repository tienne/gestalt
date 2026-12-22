import { commandLines, entriesFromLine, type TrustedEntry } from './entry.js';

/** 셸 스크립트 본문의 명령과 스크립트를 부르는 꼴 */
export function entriesFromShellScript(text: string, file: string): TrustedEntry[] {
  const base = { source: 'repo-code' as const, location: 'shell-script' as const, file };
  const out: TrustedEntry[] = [];
  for (const path of [file, `./${file}`]) {
    for (const runner of [[], ['bash'], ['sh']]) {
      out.push({ ...base, trailingWords: 'none', tokens: [...runner, path] });
    }
  }
  for (const line of commandLines(text)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    entriesFromLine(trimmed, base, out);
  }
  return out;
}
