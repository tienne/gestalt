import { z } from 'zod';
import { noteInputSchema, noteToolShape } from './schemas.js';
import { BASE_MODES } from './shared/actions.js';

declare const server: {
  tool(...args: unknown[]): void;
  registerTool(...args: unknown[]): void;
};

const SEARCH_TOOL = 'search';
const baseShape = { repoRoot: z.string().optional() };

export function register(): void {
  const guardedTool = (...args: unknown[]) => server.tool(...args);

  guardedTool(
    'notes',
    `Notes. Actions: ${noteInputSchema.shape.action.options.join(', ')}`,
    noteToolShape,
    async () => {},
  );

  server.tool(
    SEARCH_TOOL,
    'Search things',
    {
      ...baseShape,
      query: z.string(),
      mode: z.enum([...BASE_MODES, 'deep']).optional(),
      action: noteToolShape.action,
    },
    async () => {},
  );

  server.registerTool(
    'status',
    { description: 'Show status', inputSchema: { verbose: z.boolean().optional() } },
    async () => {},
  );

  // 같은 이름을 다시 등록하면 첫 것만 남는다
  server.tool('notes', 'duplicate', { other: z.string() }, async () => {});
}

export function notATool(name: string, value: number): number {
  return name.length + value;
}
