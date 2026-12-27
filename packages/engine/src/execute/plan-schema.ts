import { z } from 'zod';
import { fillPlanAcIds } from '#core/core/ac-refs.js';

const classifiedAC = z.object({
  acIndex: z.number(),
  acId: z.string().optional(),
  acText: z.string(),
  classification: z.enum(['figure', 'ground']),
  priority: z.enum(['critical', 'high', 'medium', 'low']),
  reasoning: z.string(),
});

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
  sourceACIds: z.array(z.string()).optional(),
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

// 순번과 id가 둘 다 없거나 서로 다른 AC를 가리키는지는 현재 스펙을 아는 planStep이 본다
const classifiedACInput = classifiedAC.extend({
  acIndex: z
    .number()
    .optional()
    .describe('AC index in the current spec. Give acIndex, acId, or both'),
  acId: z
    .string()
    .optional()
    .describe('AC id such as AC-1. Rejected when it points to a different AC than acIndex'),
});

const atomicTaskInput = atomicTask.omit({ model: true }).extend({
  sourceAC: z
    .array(z.number())
    .optional()
    .describe('AC indices in the current spec. Give sourceAC, sourceACIds, or both'),
  sourceACIds: z
    .array(z.string())
    .optional()
    .describe('AC ids this task implements. Rejected when it differs from sourceAC'),
});

export const planningStepSchema = z.object({
  principle: z.enum(['figure_ground', 'closure', 'proximity', 'continuity']),
  classifiedACs: z.array(classifiedACInput).optional(),
  atomicTasks: z.array(atomicTaskInput).optional(),
  taskGroups: taskGroups.optional(),
  dagValidation: dagValidation.optional(),
  plannedStructure: plannedStructure.optional(),
});

/** plan_submit이 받는 네 단계 결과. 칸 모양은 단계별 제출과 같다 */
export const planSubmitSchema = planningStepSchema.omit({ principle: true }).required({
  classifiedACs: true,
  atomicTasks: true,
  taskGroups: true,
  dagValidation: true,
});

/** 저장된 계획. acId를 저장하기 전의 계획도 읽고 빠진 id를 채워 돌려준다 */
export const executionPlanSchema = z
  .object({
    planId: z.string().uuid(),
    specId: z.string().min(1),
    classifiedACs: z.array(classifiedAC),
    atomicTasks: z.array(atomicTask),
    taskGroups,
    dagValidation,
    parallelGroups: z.array(z.array(z.string())).default([]),
    plannedStructure: plannedStructure.optional(),
    createdAt: z.string(),
  })
  .transform(fillPlanAcIds);
