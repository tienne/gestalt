import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { writeActiveSession, deleteActiveSession } from '#engine/execute/rule-writer.js';

function makeTempDir(): string {
  const dir = join('/tmp', `gestalt-rule-test-${randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe('rule-writer', () => {
  let cwd: string;

  beforeEach(() => {
    cwd = makeTempDir();
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  describe('writeActiveSession', () => {
    it('creates .gestalt/active-session.json with sessionId and specId', () => {
      writeActiveSession(cwd, 'sess-123', 'spec-456');
      const path = join(cwd, '.gestalt', 'active-session.json');
      expect(existsSync(path)).toBe(true);
      const data = JSON.parse(readFileSync(path, 'utf-8'));
      expect(data.sessionId).toBe('sess-123');
      expect(data.specId).toBe('spec-456');
      expect(data.updatedAt).toBeDefined();
    });
  });

  describe('deleteActiveSession', () => {
    it('removes active-session.json', () => {
      writeActiveSession(cwd, 'sess-123', 'spec-456');
      const path = join(cwd, '.gestalt', 'active-session.json');
      expect(existsSync(path)).toBe(true);
      deleteActiveSession(cwd);
      expect(existsSync(path)).toBe(false);
    });

    it('does nothing if file does not exist', () => {
      expect(() => deleteActiveSession(cwd)).not.toThrow();
    });
  });
});
