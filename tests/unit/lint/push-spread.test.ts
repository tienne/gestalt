import { join } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../../..');
const RULE = 'no-restricted-syntax';
const COVERED = [
  'packages/core/src/utils/secret-mask.ts',
  'packages/engine/src/execute/command-trust/rejections.ts',
  'packages/engine/src/execute/command-trust/sources.ts',
  'packages/engine/src/execute/command-trust/sources/entry.ts',
];
const NOT_COVERED = [
  'packages/engine/src/execute/command-trust/sources/gestalt-json.ts',
  'packages/engine/src/execute/structural-commands.ts',
  'packages/core/src/core/config.ts',
  'packages/core/tests/unit/utils/secret-mask.test.ts',
];

// 레포의 eslint.config.js를 그대로 읽어 적용 범위까지 확인한다
const eslint = new ESLint({ cwd: ROOT });

async function pushSpreadLines(code: string, filePath: string): Promise<number[]> {
  const [result] = await eslint.lintText(code, { filePath: join(ROOT, filePath) });
  return result!.messages.filter((m) => m.ruleId === RULE && m.severity === 2).map((m) => m.line);
}

describe('긴 배열을 push(...)로 펼치지 않는 규칙', { timeout: 30_000 }, () => {
  it.each(COVERED)('%s에서 펼친 push를 막는다', async (file) => {
    const code = [
      'out.push(...items);',
      'this.out.push(first, ...items);',
      'out?.push(...make(text));',
    ].join('\n');
    expect(await pushSpreadLines(code, file)).toEqual([1, 2, 3]);
  });

  it('하나씩 넣거나 push가 아닌 펼치기는 막지 않는다', async () => {
    const code = [
      'for (const item of items) out.push(item);',
      'out.push([...items]);',
      'out.push({ ...item });',
      'const all = [...out, ...items];',
      'run(...items);',
    ].join('\n');
    expect(await pushSpreadLines(code, COVERED[0]!)).toEqual([]);
  });

  it.each(NOT_COVERED)('%s에는 걸지 않는다', async (file) => {
    expect(await pushSpreadLines('out.push(...items);', file)).toEqual([]);
  });
});
