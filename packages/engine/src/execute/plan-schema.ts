import { z } from 'zod';

const classifiedACs = z.array(
  z.object({
    acIndex: z.number(),
    acText: z.string(),
    classification: z.enum(['figure', 'ground']),
    priority: z.enum(['critical', 'high', 'medium', 'low']),
    reasoning: z.string(),
  }),
);

const dependencyEvidence = z.object({
  taskId: z.string().describe('The dependsOn entry this evidence is for'),
  uses: z
    .array(z.string())
    .describe(
      "What this task uses from that task's output: paths from its files, symbols as path#Name",
    ),
  reason: z.string().describe('Why this task cannot start before that task is done'),
});

const atomicTask = z.object({
  taskId: z.string(),
  title: z.string(),
  description: z.string(),
  sourceAC: z.array(z.number()),
  isImplicit: z.boolean(),
  estimatedComplexity: z.enum(['low', 'medium', 'high']),
  dependsOn: z.array(z.string()),
  files: z
    .array(z.string())
    .optional()
    .describe('Files this task creates or changes, relative to the repo root. [] if none'),
  dependencyEvidence: z
    .array(dependencyEvidence)
    .optional()
    .describe('One entry per dependsOn item'),
  model: z.enum(['haiku', 'sonnet', 'opus']).optional(),
});

const taskGroups = z.array(
  z.object({
    groupId: z.string(),
    name: z.string(),
    domain: z.string(),
    taskIds: z.array(z.string()),
    reasoning: z.string(),
  }),
);

const dagValidation = z.object({
  isValid: z.boolean(),
  hasCycles: z.boolean(),
  cycleDetails: z.array(z.string()).optional(),
  hasConflicts: z.boolean(),
  conflictDetails: z.array(z.string()).optional(),
  topologicalOrder: z.array(z.string()),
  criticalPath: z.array(z.string()),
});

const plannedStructure = z
  .object({
    modules: z
      .array(z.string())
      .optional()
      .describe('Modules (workspace packages) this plan creates. Omit to skip the check'),
    publicApi: z
      .array(z.string())
      .optional()
      .describe('Public API names this plan adds or renames. Omit to skip the check'),
    dependencies: z
      .array(z.object({ from: z.string(), to: z.string() }))
      .optional()
      .describe('New dependencies this plan adds: from depends on to. Omit to skip the check'),
  })
  .describe(
    'Structure the plan intends to build. Evaluate compares it with the extracted structure diff and fails on mismatches',
  );

export const planningStepSchema = z.object({
  principle: z.enum(['figure_ground', 'closure', 'proximity', 'continuity']),
  classifiedACs: classifiedACs.optional(),
  atomicTasks: z.array(atomicTask.omit({ model: true })).optional(),
  taskGroups: taskGroups.optional(),
  dagValidation: dagValidation.optional(),
  plannedStructure: plannedStructure.optional(),
});

export const executionPlanSchema = z.object({
  planId: z.string().uuid(),
  specId: z.string().min(1),
  classifiedACs,
  atomicTasks: z.array(atomicTask),
  taskGroups,
  dagValidation,
  parallelGroups: z.array(z.array(z.string())).default([]),
  plannedStructure: plannedStructure.optional(),
  createdAt: z.string(),
});
