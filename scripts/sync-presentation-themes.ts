import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  PRESENTATION_THEMES,
  syncPresentationTemplate,
} from '#viewer/visual-system/presentation.js';
import { finishGenerated } from './lib/cli-entry.js';

// 템플릿은 designer가 그대로 복사하는 파일이라 생성 결과를 레포에 커밋한다. --check는 바꾸지 않고 낡은 파일만 알린다
const dir = resolve('plugin/role-agents/presentation-designer/templates');
const changed: { id: string; file: string; content: string }[] = [];
for (const theme of PRESENTATION_THEMES) {
  const file = resolve(dir, `${theme.id}.html`);
  const before = readFileSync(file, 'utf8');
  const after = syncPresentationTemplate(before, theme);
  if (before !== after) changed.push({ id: theme.id, file, content: after });
}
const stale = changed.map((c) => c.id).join(', ');
const fresh = '템플릿 10종이 최신이다';
finishGenerated({
  check: process.argv.includes('--check'),
  outdated: changed.length > 0,
  staleMessage: `낡은 템플릿: ${stale}`,
  freshMessage: fresh,
  write: () => {
    for (const { file, content } of changed) writeFileSync(file, content);
    return changed.length ? `다시 쓴 템플릿: ${stale}` : fresh;
  },
});
