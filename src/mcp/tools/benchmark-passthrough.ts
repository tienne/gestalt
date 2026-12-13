import {
  PassthroughBenchmarkRunner,
  getBenchmarkRunner,
  registerBenchmarkRunner,
  removeBenchmarkRunner,
} from '../../../benchmarks/runners/passthrough-benchmark-runner.js';
import { authSystemScenario } from '../../../benchmarks/scenarios/auth-system.scenario.js';
import { dashboardScenario } from '../../../benchmarks/scenarios/dashboard.scenario.js';
import { apiGatewayScenario } from '../../../benchmarks/scenarios/api-gateway.scenario.js';
import type { BenchmarkScenario } from '../../../benchmarks/types.js';
import type { BenchmarkInput } from '../schemas.js';
import { errorMessage } from '#core/core/errors.js';
import { formatError } from './tool-failure.js';

const SCENARIOS: Record<string, BenchmarkScenario> = {
  'auth-system': authSystemScenario,
  dashboard: dashboardScenario,
  'api-gateway': apiGatewayScenario,
};

export async function handleBenchmarkPassthrough(input: BenchmarkInput): Promise<string> {
  try {
    switch (input.action) {
      case 'start':
        return handleStart(input);
      case 'respond':
        return await handleRespond(input);
      case 'status':
        return handleStatus(input);
      default:
        return formatError(`Unknown action: ${input.action}`, { compact: true });
    }
  } catch (e) {
    return formatError(errorMessage(e), { compact: true });
  }
}

function handleStart(input: BenchmarkInput): string {
  const scenarioName = input.scenario;
  if (!scenarioName) {
    return formatError('scenario is required for start action', {
      compact: true,
      extra: { availableScenarios: Object.keys(SCENARIOS) },
    });
  }

  const scenario = SCENARIOS[scenarioName];
  if (!scenario) {
    return formatError(`Unknown scenario: ${scenarioName}`, {
      compact: true,
      extra: { availableScenarios: Object.keys(SCENARIOS) },
    });
  }

  const runner = new PassthroughBenchmarkRunner(scenario);
  registerBenchmarkRunner(runner);

  const firstStep = runner.start();

  return JSON.stringify(
    {
      status: 'started',
      ...firstStep,
    },
    null,
    2,
  );
}

async function handleRespond(input: BenchmarkInput): Promise<string> {
  const sessionId = input.benchmarkSessionId;
  if (!sessionId) {
    return formatError('benchmarkSessionId is required for respond action', { compact: true });
  }

  const response = input.response;
  if (!response) {
    return formatError('response is required for respond action', { compact: true });
  }

  const runner = getBenchmarkRunner(sessionId);
  if (!runner) {
    return formatError(`No active benchmark session: ${sessionId}`, { compact: true });
  }

  const result = await runner.advance({
    response,
    usage: input.usage,
  });

  if (result.step === 'complete') {
    removeBenchmarkRunner(sessionId);
    return JSON.stringify(
      {
        status: 'complete',
        ...result,
      },
      null,
      2,
    );
  }

  return JSON.stringify(
    {
      status: 'in_progress',
      ...result,
    },
    null,
    2,
  );
}

function handleStatus(input: BenchmarkInput): string {
  if (input.benchmarkSessionId) {
    const runner = getBenchmarkRunner(input.benchmarkSessionId);
    if (!runner) {
      return formatError(`No active benchmark session: ${input.benchmarkSessionId}`, {
        compact: true,
      });
    }
    return JSON.stringify({
      benchmarkSessionId: runner.benchmarkSessionId,
      scenario: runner.scenario.name,
      status: 'in_progress',
    });
  }

  return JSON.stringify({
    availableScenarios: Object.keys(SCENARIOS),
  });
}
