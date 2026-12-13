import { mkdirSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import {
  CLAUDE_RULE_FILE,
  GROK_RULE_FILE,
  removeAgentsSection,
  upsertAgentsSection,
  type ClientType,
} from '#engine/execute/rule-writer.js';

// ─── Interface ───────────────────────────────────────────────────

export interface IHostAdapter {
  writeActiveContext(content: string): Promise<void>;
  clearActiveContext(): Promise<void>;
}

// ─── Claude Code Adapter ────────────────────────────────────────

export class ClaudeCodeAdapter implements IHostAdapter {
  constructor(private readonly cwd: string) {}

  async writeActiveContext(content: string): Promise<void> {
    const path = join(this.cwd, CLAUDE_RULE_FILE);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf-8');
  }

  async clearActiveContext(): Promise<void> {
    const path = join(this.cwd, CLAUDE_RULE_FILE);
    if (existsSync(path)) unlinkSync(path);
  }
}

// ─── Codex Adapter ──────────────────────────────────────────────

export class CodexAdapter implements IHostAdapter {
  constructor(private readonly cwd: string) {}

  async writeActiveContext(content: string): Promise<void> {
    upsertAgentsSection(this.cwd, content);
  }

  async clearActiveContext(): Promise<void> {
    removeAgentsSection(this.cwd);
  }
}

// ─── Grok Adapter ───────────────────────────────────────────────

export class GrokAdapter implements IHostAdapter {
  constructor(private readonly cwd: string) {}

  async writeActiveContext(content: string): Promise<void> {
    const path = join(this.cwd, GROK_RULE_FILE);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf-8');
  }

  async clearActiveContext(): Promise<void> {
    const path = join(this.cwd, GROK_RULE_FILE);
    if (existsSync(path)) unlinkSync(path);
  }
}

// ─── Both Adapter ───────────────────────────────────────────────

export class BothAdapter implements IHostAdapter {
  private readonly claudeCode: ClaudeCodeAdapter;
  private readonly codex: CodexAdapter;

  constructor(cwd: string) {
    this.claudeCode = new ClaudeCodeAdapter(cwd);
    this.codex = new CodexAdapter(cwd);
  }

  async writeActiveContext(content: string): Promise<void> {
    await this.claudeCode.writeActiveContext(content);
    await this.codex.writeActiveContext(content);
  }

  async clearActiveContext(): Promise<void> {
    await this.claudeCode.clearActiveContext();
    await this.codex.clearActiveContext();
  }
}

// ─── Factory ────────────────────────────────────────────────────

export function createHostAdapter(client: ClientType, cwd?: string): IHostAdapter {
  const resolvedCwd = cwd ?? process.cwd();
  switch (client) {
    case 'codex':
      return new CodexAdapter(resolvedCwd);
    case 'both':
      return new BothAdapter(resolvedCwd);
    case 'grok':
      return new GrokAdapter(resolvedCwd);
    case 'claude-code':
    default:
      return new ClaudeCodeAdapter(resolvedCwd);
  }
}
