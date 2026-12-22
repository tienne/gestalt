import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GOOD_DOC,
  lensRoot,
  UI_REPORT,
  verdictOf,
} from '../../../packages/viewer/tests/unit/digest/ui-doc-fixture.js';
import type { FormulaSheet } from '../../../packages/viewer/src/lens/ui.js';
import { LENS_SLUG } from '../../../packages/viewer/tests/unit/lens/fixture.js';
import { lensUiCommand, lensUiFormulasCommand } from '../../../src/cli/commands/lens.js';

let root: ReturnType<typeof lensRoot>;
let out: string[];
beforeEach(() => {
  root = lensRoot();
  out = [];
  vi.spyOn(console, 'log').mockImplementation((s: string) => void out.push(s));
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  root.clean();
});

const saved = () => join(root.dir, 'ui', `${UI_REPORT}.s1-1.json`);
async function run(doc: string) {
  const file = join(root.root, 'ui.mdx');
  writeFileSync(file, doc);
  await lensUiCommand(LENS_SLUG, { repoRoot: root.root, section: 's1-1', file });
  return file;
}

describe('gestalt lens ui', () => {
  it('통과한 문서를 붙이고 --remove로 지운다', async () => {
    await run(GOOD_DOC);
    expect(process.exitCode).toBeUndefined();
    expect(existsSync(saved())).toBe(true);
    await lensUiCommand(LENS_SLUG, { repoRoot: root.root, section: 's1-1', remove: true });
    expect(existsSync(saved())).toBe(false);
  });

  it('오류는 파일과 줄 번호로 찍고 1로 끝난다', async () => {
    const file = await run('첫 줄\n\n<Nope />\n');
    expect(out[0]).toMatch(new RegExp(`^error \\S+ ${file}:3:1 `));
    expect(process.exitCode).toBe(1);
    expect(existsSync(saved())).toBe(false);
  });

  it('식 목록을 파일로 내고 그 판정 파일을 받아 결과를 센다', async () => {
    const file = join(root.root, 'ui.mdx');
    const sheetPath = join(root.root, 'formulas.json');
    const check = join(root.root, 'verdict.json');
    writeFileSync(file, GOOD_DOC);
    const opts = { repoRoot: root.root, section: 's1-1', file };
    await lensUiFormulasCommand(LENS_SLUG, { ...opts, out: sheetPath });
    const sheet = JSON.parse(readFileSync(sheetPath, 'utf8')) as FormulaSheet;
    expect(out[0]).toContain(`식 ${sheet.formulas.length}개를 썼어요`);

    writeFileSync(check, verdictOf(sheet, { verdict: 'wrong', reason: '부호가 반대다' }));
    await lensUiCommand(LENS_SLUG, { ...opts, check });
    expect(process.exitCode).toBe(1);
    expect(out.join('\n')).toMatch(/error formula_wrong .*:8:\d+ .*부호가 반대다/);
    expect(existsSync(saved())).toBe(false);

    process.exitCode = undefined;
    writeFileSync(check, verdictOf(sheet));
    await lensUiCommand(LENS_SLUG, { ...opts, check });
    expect(process.exitCode).toBeUndefined();
    expect(out.join('\n')).toContain(`맞음 ${sheet.formulas.length}, 틀림 0`);
    expect(existsSync(saved())).toBe(true);
  });
});
