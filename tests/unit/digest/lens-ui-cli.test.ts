import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GOOD_DOC,
  lensRoot,
  UI_REPORT,
} from '../../../packages/viewer/tests/unit/digest/ui-doc-fixture.js';
import { LENS_SLUG } from '../../../packages/viewer/tests/unit/lens/fixture.js';
import { lensUiCommand } from '../../../src/cli/commands/lens.js';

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
});
