declare const server: { tool(...args: unknown[]): void };
server.tool('from-test', 'tests are excluded', {});
