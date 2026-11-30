import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseAgentMd } from '#engine/agent/parser.js';

const FIXTURE_PATH = fileURLToPath(
  new URL('../../fixtures/agents/mock-agent/AGENT.md', import.meta.url),
);

describe('parseAgentMd', () => {
  it('parses valid AGENT.md', () => {
    const content = readFileSync(FIXTURE_PATH, 'utf-8');
    const agent = parseAgentMd(content, FIXTURE_PATH);

    expect(agent.frontmatter.name).toBe('mock-agent');
    expect(agent.frontmatter.tier).toBe('standard');
    expect(agent.frontmatter.pipeline).toBe('interview');
    expect(agent.frontmatter.description).toBe('A mock agent for testing');
    expect(agent.frontmatter.model).toBeUndefined();
    expect(agent.frontmatter.escalateTo).toBeUndefined();
    expect(agent.systemPrompt).toContain('mock agent for testing');
    expect(agent.filePath).toBe(FIXTURE_PATH);
  });

  it('parses AGENT.md with optional fields', () => {
    const content = `---
name: custom-agent
tier: frontier
pipeline: evaluate
model: claude-opus-4-20250514
escalateTo: similarity-crystallizer
description: "Custom agent"
---

Custom system prompt.`;
    const agent = parseAgentMd(content, 'test.md');

    expect(agent.frontmatter.model).toBe('claude-opus-4-20250514');
    expect(agent.frontmatter.escalateTo).toBe('similarity-crystallizer');
    expect(agent.frontmatter.tier).toBe('frontier');
    expect(agent.frontmatter.pipeline).toBe('evaluate');
  });

  it('throws on missing required fields', () => {
    const content = `---
name: incomplete
---
No tier or pipeline`;
    expect(() => parseAgentMd(content, 'test.md')).toThrow();
  });

  it('throws on invalid tier value', () => {
    const content = `---
name: bad-tier
tier: ultra
pipeline: interview
description: "Bad tier"
---
Prompt`;
    expect(() => parseAgentMd(content, 'test.md')).toThrow();
  });

  it('throws on invalid pipeline value', () => {
    const content = `---
name: bad-pipeline
tier: standard
pipeline: deploy
description: "Bad pipeline"
---
Prompt`;
    expect(() => parseAgentMd(content, 'test.md')).toThrow();
  });

  it('parses pipeline: persona without throwing', () => {
    const content = `---
name: medicine-seller
tier: standard
pipeline: persona
domain: ["sales", "hype"]
description: "Hype salesman persona"
---

Persona system prompt.`;

    const agent = parseAgentMd(content, 'test.md');

    expect(agent.frontmatter.pipeline).toBe('persona');
    expect(agent.frontmatter.name).toBe('medicine-seller');
    expect(agent.frontmatter.domain).toEqual(['sales', 'hype']);
  });

  it('parses pipeline: review without throwing', () => {
    const content = `---
name: frontend-reviewer
tier: standard
pipeline: review
role: true
domain: ["frontend", "react"]
description: "Frontend reviewer"
---

Review system prompt.`;

    const agent = parseAgentMd(content, 'test.md');

    expect(agent.frontmatter.pipeline).toBe('review');
    expect(agent.frontmatter.role).toBe(true);
    expect(agent.frontmatter.domain).toEqual(['frontend', 'react']);
  });
});
