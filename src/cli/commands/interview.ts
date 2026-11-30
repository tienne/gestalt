import { createInterface } from 'node:readline';
import { loadConfig } from '#core/core/config.js';
import { EventStore } from '#core/events/store.js';
import { createAdapter, createTierAdapter } from '#core/llm/factory.js';
import { InterviewEngine } from '#engine/interview/engine.js';
import { logger } from '#core/core/logger.js';

export function belowThresholdPrompt(threshold: number): string {
  return `\n⚠️  Resolution is below ${threshold}. Complete anyway? (y/N) `;
}

export async function interviewCommand(topic: string): Promise<void> {
  logger.info('cli.interview', { module: 'cli/interview', topic });

  const config = loadConfig();

  if (!config.llm.apiKey) {
    console.error(
      'Error: ANTHROPIC_API_KEY is required for CLI mode. Set it in .env or as environment variable.',
    );
    process.exit(1);
  }

  const llm = createAdapter(config.llm);

  const eventStore = new EventStore(config.dbPath);
  const engine = new InterviewEngine(
    llm,
    eventStore,
    createTierAdapter(config.llm, 'frugal'),
    config.interview,
  );

  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const prompt = (question: string): Promise<string> =>
    new Promise((resolve) => rl.question(question, resolve));

  try {
    console.log(`\n🔍 Starting Gestalt interview for: "${topic}"\n`);

    const startResult = await engine.start(topic);
    if (!startResult.ok) {
      console.error(`Error: ${startResult.error.message}`);
      return;
    }

    const { session, firstQuestion, projectType, detectedFiles } = startResult.value;
    const sessionId = session.sessionId;

    console.log(`Project type: ${projectType}`);
    if (detectedFiles.length > 0) {
      console.log(`Detected: ${detectedFiles.join(', ')}`);
    }
    console.log('');

    let currentQuestion = firstQuestion;

    while (true) {
      console.log(`📋 Q${session.rounds.length}: ${currentQuestion}\n`);
      const response = await prompt('> ');

      if (response.trim().toLowerCase() === 'done') {
        break;
      }

      const respondResult = await engine.respond(sessionId, response);
      if (!respondResult.ok) {
        console.error(`Error: ${respondResult.error.message}`);
        break;
      }

      const { nextQuestion, resolutionScore } = respondResult.value;
      console.log(`\n📊 Resolution: ${(resolutionScore.overall * 100).toFixed(0)}%`);

      if (resolutionScore.isReady) {
        console.log('✅ Requirements are clear enough! Type "done" to finish or continue.\n');
      } else {
        console.log('');
      }

      currentQuestion = nextQuestion;
    }

    let force = false;
    if (engine.getSession(sessionId).resolutionScore?.isReady !== true) {
      const answer = await prompt(belowThresholdPrompt(config.interview.resolutionThreshold));
      if (answer.trim().toLowerCase() !== 'y') {
        console.log(`Interview left in progress. Session ID: ${sessionId}\n`);
        return;
      }
      force = true;
    }

    const completeResult = engine.complete(sessionId, force);
    if (!completeResult.ok) {
      console.error(`Error: ${completeResult.error.message}`);
      return;
    }
    console.log(`\n✅ Interview completed. Session ID: ${sessionId}`);
    console.log('Run `gestalt spec ' + sessionId + '` to generate a spec.\n');
  } finally {
    rl.close();
    eventStore.close();
  }
}
