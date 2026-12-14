import { describe, it, expect } from 'vitest';
import * as core from '#core/llm/llm-json.js';
import { readLlmJson, readLlmJsonObject } from '#engine/interview/llm-json.js';

describe('engine llm-json 재export', () => {
  it('core 함수를 그대로 내보낸다', () => {
    expect(readLlmJson).toBe(core.readLlmJson);
    expect(readLlmJsonObject).toBe(core.readLlmJsonObject);
  });
});
