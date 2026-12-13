import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ClientType } from '#engine/execute/rule-writer.js';
import { architectureDiagramCandidates } from '../../mcp/tools/architecture-passthrough.js';
import { errorMessage } from '#core/core/errors.js';

const CONFIG_FILENAME = 'gestalt.json';

const SETUP_CANDIDATES = 5;

/** 설정을 마친 뒤 그려 볼 만한 구조 그림을 알린다. 실패해도 설정은 끝난 것이라 경고만 남긴다 */
export async function printDiagramCandidates(repoRoot: string): Promise<void> {
  try {
    const result = await architectureDiagramCandidates(repoRoot, { limit: SETUP_CANDIDATES });
    if (result.candidates.length === 0) return;
    console.log(`\n최근 커밋 ${result.scannedCommits}개에서 구조가 많이 바뀐 추출기 (그림 후보):`);
    for (const c of result.candidates) {
      const latest = c.commits[0];
      const evidence = latest ? ` — 최근 ${latest.sha.slice(0, 7)} ${latest.subject}` : '';
      console.log(
        `  ${c.id} (${c.family}) 구조 변경 ${c.changeCount}개, 커밋 ${c.commitCount}개, 파일 ${c.fileCount}개${evidence}`,
      );
    }
    if (result.releaseCommitsSkipped.length > 0) {
      console.log(`  릴리스 커밋 ${result.releaseCommitsSkipped.length}개는 근거에서 뺐습니다`);
    }
    console.log('  그리려면: gestalt structure render <추출기> 또는 Blick에서 open_projection');
  } catch (e) {
    console.warn(`그림 후보를 고르지 못했습니다: ${errorMessage(e)}`);
  }
}

export async function setupCommand(options: { client?: ClientType } = {}): Promise<void> {
  const filePath = resolve(CONFIG_FILENAME);

  if (existsSync(filePath)) {
    console.log('이미 설정이 존재합니다: ' + filePath);
    await printDiagramCandidates(process.cwd());
    return;
  }

  const config = {
    $schema: './node_modules/@tienne/gestalt/schemas/gestalt.schema.json',
    ...(options.client ? { client: options.client } : {}),
    notifications: false,
    interview: {
      resolutionThreshold: 0.8,
      maxRounds: 10,
    },
  };

  writeFileSync(filePath, JSON.stringify(config, null, 2) + '\n', 'utf-8');
  console.log('gestalt.json 생성 완료: ' + filePath);
  await printDiagramCandidates(process.cwd());
}
