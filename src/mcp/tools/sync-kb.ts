import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { log } from '#core/core/log.js';
import { errorMessage } from '#core/core/errors.js';
import { formatError } from './tool-failure.js';

export interface SyncKbInput {
  sourcePath?: string;
  targetPath: string;
}

export async function handleSyncKb(input: SyncKbInput, cwd: string): Promise<string> {
  const sourcePath = input.sourcePath ?? path.join(cwd, '.gestalt-kb');
  const { targetPath } = input;

  log(`sync-kb: sourcePath=${sourcePath}, targetPath=${targetPath}`);

  try {
    await fs.cp(sourcePath, targetPath, { recursive: true, force: true });
    log(`sync-kb: done`);

    return JSON.stringify(
      {
        sourcePath,
        targetPath,
        success: true,
      },
      null,
      2,
    );
  } catch (e) {
    const message = errorMessage(e);
    log(`sync-kb error: ${message}`);
    return formatError(message, { extra: { sourcePath, targetPath } });
  }
}
