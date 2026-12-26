import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  deleteActiveSession,
  formatRuleContent,
  writeActiveSession,
} from '#engine/execute/rule-writer.js';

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

  describe('formatRuleContent', () => {
    const spec = { goal: '로그인 화면을 만든다', constraints: ['TypeScript'] };
    const task = { taskId: 'task-0', title: '화면 추가' };

    it('규칙 파일에 스펙 줄 지시가 들어가고 세션 번호는 없다', () => {
      const specId = randomUUID();
      const content = formatRuleContent({ ...spec, specId }, task);

      expect(content.split('\n')).toContain(`Gestalt-Spec: ${specId}`);
      expect(content).toContain('end of every commit message');
      expect(content).not.toMatch(/session[-_ ]?id|Gestalt-Session|Co-Authored-By/i);
    });

    it('스펙 번호가 없거나 UUID 꼴이 아니면 커밋 지시를 뺀다', () => {
      for (const specId of [undefined, '', 'spec-1']) {
        const content = formatRuleContent({ ...spec, specId }, task);
        expect(content).toBe(formatRuleContent(spec, task));
        expect(content).not.toContain('Gestalt-Spec');
      }
    });
  });
});
