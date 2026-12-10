import { z } from 'zod';
import { NOTE_ACTIONS } from '#shared/actions.js';

function guardObject<T>(schema: T): T {
  return schema;
}

export const noteInputSchema = guardObject(
  z.object({
    action: z.enum(NOTE_ACTIONS).describe('what to do'),
    title: z.string().min(1).optional(),
    tags: z.array(z.string()).default([]),
    limit: z.number().int().nullish(),
  }),
);

export const noteToolShape = noteInputSchema.shape;
