import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const nx = JSON.parse(readFileSync(join(ROOT, 'nx.json'), 'utf8')) as {
  namedInputs: Record<string, unknown[]>;
  targetDefaults: Record<string, { cache?: boolean; inputs?: unknown[] }>;
};
const doc = readFileSync(join(ROOT, 'docs/nx.md'), 'utf8');

/** 헤더 첫 칸이 firstHeader인 표의 본문 행을 칸 배열로 돌려준다 */
function tableRows(firstHeader: string): string[][] {
  const lines = doc.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`| ${firstHeader} |`));
  if (start === -1) return [];
  const rows: string[][] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    rows.push(
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
  }
  return rows;
}

function backticked(cell: string): string[] {
  return [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]!);
}

// docs/nx.md의 표 두 개는 nx.json을 옮겨 적은 것이라 한쪽만 고치면 갈린다
describe('docs/nx.md의 입력 표', () => {
  const names = Object.keys(nx.namedInputs);

  it('이름 표가 nx.json의 namedInputs와 같은 이름을 적는다', () => {
    const documented = tableRows('이름').map((row) => backticked(row[0]!)[0]);
    expect([...documented].sort()).toEqual([...names].sort());
  });

  it('타깃 표가 nx.json의 targetDefaults와 같은 타깃, 캐시 여부, 입력 이름을 적는다', () => {
    const rows = tableRows('타깃');
    expect(rows.map((row) => row[0]).sort()).toEqual(Object.keys(nx.targetDefaults).sort());

    for (const row of rows) {
      const target = row[0]!;
      const defaults = nx.targetDefaults[target];
      const namedInDoc = backticked(row[2]!).filter((token) => names.includes(token));
      const namedInConfig = (defaults?.inputs ?? []).filter(
        (input): input is string => typeof input === 'string' && names.includes(input),
      );

      expect(row[1], target).toBe(defaults?.cache === true ? '켬' : '끔');
      expect([...namedInDoc].sort(), target).toEqual([...namedInConfig].sort());
    }
  });
});
