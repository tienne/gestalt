import { loadConfig } from '#core/core/config.js';
import { EventStore } from '#core/events/store.js';
import { createAdapter, createTierAdapter } from '#core/llm/factory.js';
import { InterviewEngine } from '#engine/interview/engine.js';
import { SpecGenerator } from '#engine/spec/generator.js';
import { rememberSpec } from '#engine/spec/finalize.js';
import { logger } from '#core/core/logger.js';
import { errorMessage } from '#core/core/errors.js';

export async function specCommand(sessionId: string, options: { force?: boolean }): Promise<void> {
  logger.info('cli.spec', { module: 'cli/spec', sessionId, force: options.force ?? false });

  const config = loadConfig();

  if (!config.llm.apiKey) {
    console.error(
      'Error: ANTHROPIC_API_KEY is required for CLI mode. Set it in .env or as environment variable.',
    );
    process.exit(1);
  }

  const eventStore = new EventStore(config.dbPath);
  const llm = createAdapter(config.llm);
  const engine = new InterviewEngine(
    llm,
    eventStore,
    createTierAdapter(config.llm, 'frugal'),
    config.interview,
  );
  const generator = new SpecGenerator(llm, eventStore, config.interview);

  try {
    const session = engine.getSession(sessionId);
    console.log(`\n📋 Generating spec for session: ${session.topic}\n`);

    const result = await generator.generate(session, options.force ?? false);

    if (!result.ok) {
      console.error(`Error: ${result.error.message}`);
      return;
    }

    const { spec, warnings } = result.value;
    rememberSpec(spec, session);
    console.log(JSON.stringify(spec, null, 2));
    for (const warning of warnings) console.error(`⚠️  ${warning}`);
    console.log('\n✅ Spec generated successfully.\n');
  } catch (e) {
    console.error(`Error: ${errorMessage(e)}`);
  } finally {
    eventStore.close();
  }
}
