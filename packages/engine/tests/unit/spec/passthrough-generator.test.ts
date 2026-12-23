import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PassthroughSpecGenerator } from '#engine/spec/passthrough-generator.js';
import { specSchema } from '#engine/spec/schema.js';
import { EventStore } from '#core/events/store.js';
import { EventType } from '#core/events/types.js';
import { isOk, isErr } from '#core/core/result.js';
import { existsSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { InterviewSession } from '#core/core/types.js';
import { GestaltPrinciple } from '#core/core/types.js';

function makeSession(overrides: Partial<InterviewSession> = {}): InterviewSession {
  return {
    sessionId: randomUUID(),
    topic: 'Test project',
    status: 'completed',
    projectType: 'greenfield',
    rounds: [
      {
        roundNumber: 1,
        question: 'What is the goal?',
        userResponse: 'Build a payment system',
        gestaltFocus: GestaltPrinciple.CLOSURE,
        timestamp: new Date().toISOString(),
      },
      {
        roundNumber: 2,
        question: 'What constraints exist?',
        userResponse: 'Must support credit cards and PayPal',
        gestaltFocus: GestaltPrinciple.PROXIMITY,
        timestamp: new Date().toISOString(),
      },
    ],
    resolutionScore: {
      overall: 0.85,
      dimensions: [],
      isReady: true,
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

/**
 * 생성기는 draft를 직접 만들기 때문에 옛 ambiguityScore를 넣을 길이 없다.
 * safeParse 입력만 옛 꼴로 바꿔서, 돌려주는 값이 검증 결과(transform 적용)인지 확인한다.
 */
function feedLegacyMetadata(): void {
  const original = specSchema.safeParse.bind(specSchema);
  vi.spyOn(specSchema, 'safeParse').mockImplementation((input: unknown) => {
    const spec = input as { metadata: Record<string, unknown> };
    const { resolutionScore: _drop, ...rest } = spec.metadata;
    return original({ ...spec, metadata: { ...rest, ambiguityScore: 0.25 } });
  });
}

const validExternalSpec = {
  goal: 'Build a payment processing system',
  constraints: ['Must support credit cards', 'PCI-DSS compliant'],
  acceptanceCriteria: ['Process payments within 3 seconds'],
  ontologySchema: {
    entities: [
      { name: 'Payment', description: 'A payment transaction', attributes: ['amount', 'currency'] },
    ],
    relations: [{ from: 'Payment', to: 'User', type: 'belongs_to' }],
  },
  gestaltAnalysis: [{ principle: 'closure', finding: 'Missing refund flow', confidence: 0.8 }],
};

describe('PassthroughSpecGenerator', () => {
  let store: EventStore;
  let generator: PassthroughSpecGenerator;
  let dbPath: string;

  beforeEach(() => {
    dbPath = `.gestalt-test/pt-spec-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    generator = new PassthroughSpecGenerator(store);
  });

  afterEach(() => {
    store.close();
    try {
      if (existsSync(dbPath)) rmSync(dbPath);
      if (existsSync(dbPath + '-wal')) rmSync(dbPath + '-wal');
      if (existsSync(dbPath + '-shm')) rmSync(dbPath + '-shm');
    } catch {
      /* ignore */
    }
  });

  it('buildSpecContext returns prompt and round data', () => {
    const session = makeSession();
    const context = generator.buildSpecContext(session);

    expect(context.systemPrompt).toContain('Gestalt');
    expect(context.specPrompt).toContain('Test project');
    expect(context.allRounds).toHaveLength(2);
    expect(context.allRounds[0]!.question).toBe('What is the goal?');
    expect(context.allRounds[0]!.response).toBe('Build a payment system');
  });

  it('validateAndStore with valid spec passes Zod and stores event', () => {
    const session = makeSession();
    const result = generator.validateAndStore(session, validExternalSpec);

    expect(isOk(result)).toBe(true);
    if (result.ok) {
      expect(result.value.spec.goal).toBe('Build a payment processing system');
      expect(result.value.spec.version).toBe('1.0.0');
      expect(result.value.spec.metadata.interviewSessionId).toBe(session.sessionId);
      expect(result.value.spec.constraints).toHaveLength(2);
    }
  });

  it('validateAndStore는 문자열과 레코드 AC를 id가 붙은 레코드로 저장한다', () => {
    const session = makeSession();
    const result = generator.validateAndStore(session, {
      ...validExternalSpec,
      acceptanceCriteria: ['A', { criterion: 'B', verifyBy: 'command', check: 'pnpm build' }],
    });

    const expected = [
      { id: 'AC-1', criterion: 'A', verifyBy: 'manual' },
      {
        id: 'AC-2',
        criterion: 'B',
        verifyBy: 'command',
        check: { run: 'pnpm build', judge: 'exit-code' },
      },
    ];
    expect(result.ok && result.value.spec.acceptanceCriteria).toEqual(expected);
  });

  it('validateAndStore with invalid spec returns Zod error', () => {
    const session = makeSession();
    const invalidSpec = {
      goal: '', // empty goal should fail
      constraints: [],
      acceptanceCriteria: [],
      ontologySchema: { entities: [], relations: [] },
      gestaltAnalysis: [],
    };

    const result = generator.validateAndStore(session, invalidSpec);
    expect(isErr(result)).toBe(true);
  });

  it('validateAndStore rejects an entity that omits description and attributes', () => {
    const spec = {
      ...validExternalSpec,
      ontologySchema: { ...validExternalSpec.ontologySchema, entities: [{ name: 'Payment' }] },
    };

    const result = generator.validateAndStore(makeSession(), spec);

    expect(isErr(result)).toBe(true);
  });

  it('validateAndStore with low resolution and force=false returns ResolutionThresholdError', () => {
    const session = makeSession({
      resolutionScore: { overall: 0.5, dimensions: [], isReady: false },
    });

    const result = generator.validateAndStore(session, validExternalSpec, false);
    expect(isErr(result)).toBe(true);
    if (!result.ok) {
      expect(result.error.message).toContain('임계값');
    }
  });

  it('validateAndStore with low resolution and force=true succeeds', () => {
    const session = makeSession({
      resolutionScore: { overall: 0.5, dimensions: [], isReady: false },
    });

    const result = generator.validateAndStore(session, validExternalSpec, true);
    expect(isOk(result)).toBe(true);
  });

  it('validateAndStore with incomplete session returns error', () => {
    const session = makeSession({
      status: 'in_progress',
      resolutionScore: { overall: 0.85, dimensions: [], isReady: true },
    });

    const result = generator.validateAndStore(session, validExternalSpec);
    expect(isErr(result)).toBe(true);
    if (!result.ok) {
      expect(result.error.message).toContain('must be completed');
    }
  });

  it('validateAndStore with low resolution and force=true emits SPEC_FORCE_OVERRIDE audit event with correct payload', () => {
    const session = makeSession({
      resolutionScore: { overall: 0.5, dimensions: [], isReady: false },
    });

    const result = generator.validateAndStore(session, validExternalSpec, true);
    expect(isOk(result)).toBe(true);

    const overrideEvents = store.getByType(EventType.SPEC_FORCE_OVERRIDE);
    expect(overrideEvents).toHaveLength(1);

    const payload = overrideEvents[0]!.payload as {
      sessionId: string;
      specId: string;
      resolutionScore: number;
      threshold: number;
      timestamp: string;
    };
    expect(payload.sessionId).toBe(session.sessionId);
    expect(payload.resolutionScore).toBe(0.5);
    expect(payload.threshold).toBe(0.8);
    expect(typeof payload.timestamp).toBe('string');

    if (result.ok) {
      expect(payload.specId).toBe(result.value.spec.metadata.specId);
    }
  });

  it('validateAndStore with force=true but threshold already met does NOT emit SPEC_FORCE_OVERRIDE', () => {
    const session = makeSession({
      resolutionScore: { overall: 0.9, dimensions: [], isReady: true },
    });

    const result = generator.validateAndStore(session, validExternalSpec, true);
    expect(isOk(result)).toBe(true);

    const overrideEvents = store.getByType(EventType.SPEC_FORCE_OVERRIDE);
    expect(overrideEvents).toHaveLength(0);
  });
});

describe('PassthroughSpecGenerator.validateAndStoreFromText', () => {
  let store: EventStore;
  let generator: PassthroughSpecGenerator;
  let dbPath: string;

  beforeEach(() => {
    dbPath = `.gestalt-test/pt-spec-text-${randomUUID()}.db`;
    store = new EventStore(dbPath);
    generator = new PassthroughSpecGenerator(store);
  });

  afterEach(() => {
    store.close();
    try {
      if (existsSync(dbPath)) rmSync(dbPath);
      if (existsSync(dbPath + '-wal')) rmSync(dbPath + '-wal');
      if (existsSync(dbPath + '-shm')) rmSync(dbPath + '-shm');
    } catch {
      /* ignore */
    }
  });

  it('stores spec with metadata.resolutionScore = null, not hardcoded 1', () => {
    const result = generator.validateAndStoreFromText(validExternalSpec);

    expect(isOk(result)).toBe(true);
    if (result.ok) {
      expect(result.value.spec.metadata.resolutionScore).toBeNull();
      expect(result.value.spec.metadata.resolutionScore).not.toBe(1);
    }
  });

  it('rejects an entity that omits description and attributes', () => {
    const spec = {
      ...validExternalSpec,
      ontologySchema: { ...validExternalSpec.ontologySchema, entities: [{ name: 'Payment' }] },
    };

    const result = generator.validateAndStoreFromText(spec);

    expect(isErr(result)).toBe(true);
  });

  describe('검증 결과 반환', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('validateAndStore는 옛 ambiguityScore를 resolutionScore로 바꿔 돌려준다', () => {
      feedLegacyMetadata();

      const result = generator.validateAndStore(makeSession(), validExternalSpec);

      expect(isOk(result)).toBe(true);
      if (!result.ok) return;
      expect(result.value.spec.metadata.resolutionScore).toBeCloseTo(0.75);
      expect(result.value.spec.metadata).not.toHaveProperty('ambiguityScore');
    });

    it('validateAndStoreFromText도 옛 ambiguityScore를 resolutionScore로 바꿔 돌려준다', () => {
      feedLegacyMetadata();

      const result = generator.validateAndStoreFromText(validExternalSpec);

      expect(isOk(result)).toBe(true);
      if (!result.ok) return;
      expect(result.value.spec.metadata.resolutionScore).toBeCloseTo(0.75);
      expect(result.value.spec.metadata).not.toHaveProperty('ambiguityScore');
    });
  });
});
