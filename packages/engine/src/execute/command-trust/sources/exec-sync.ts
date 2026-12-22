import { entriesFromLine, type TrustedEntry } from './entry.js';

// 문자열 뒤에 +로 더 붙이면 무엇이 돌지 몰라 인자가 거기서 끝날 때만 줍는다
const EXEC_SYNC_CALL = /\bexecSync\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1(?=\s*[,)])/g;

/** 소스의 `execSync('...')` 문자열. 보간(`${}`)이 든 템플릿 문자열은 무엇이 돌지 몰라 건너뛴다 */
export function entriesFromExecSync(text: string, file: string): TrustedEntry[] {
  const base = { source: 'repo-code' as const, location: 'exec-sync' as const, file };
  const out: TrustedEntry[] = [];
  for (const m of text.matchAll(EXEC_SYNC_CALL)) {
    const quote = m[1]!;
    const body = m[2]!;
    if (quote === '`' && body.includes('${')) continue;
    if (body.includes('\n')) continue;
    entriesFromLine(body.replace(/\\(['"`])/g, '$1'), base, out);
  }
  return out;
}
