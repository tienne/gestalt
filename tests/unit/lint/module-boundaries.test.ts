import { afterAll, describe, it } from 'vitest';
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
// @ts-expect-error 타입 선언이 없는 로컬 ESLint 규칙(JS)이다
import { moduleBoundariesRule } from '../../../eslint-rules/module-boundaries.js';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const SRC = '/repo/src';
const tester = new RuleTester({ languageOptions: { parser: tseslint.parser } });
const options = [{ srcRoot: SRC }];
const at = (file: string) => `${SRC}/${file}`;

tester.run('module-boundaries', moduleBoundariesRule, {
  valid: [
    // 같은 디렉토리, 같은 그룹, 아래층
    { code: "import { a } from './b.js';", filename: at('execute/a.ts'), options },
    { code: "import { a } from '../spec/a.js';", filename: at('execute/a.ts'), options },
    { code: "import { a } from '../core/a.js';", filename: at('conductor/a.ts'), options },
    { code: "import { a } from '../execute/a.js';", filename: at('peer/a.ts'), options },
    { code: "import { a } from '../conductor/a.js';", filename: at('cli/a.ts'), options },
    { code: "import { a } from '../../conductor/a.js';", filename: at('mcp/tools/a.ts'), options },
    // 패키지와 src 밖은 보지 않는다
    { code: "import { z } from 'zod';", filename: at('core/a.ts'), options },
    { code: "import { b } from '../../benchmarks/a.js';", filename: at('mcp/a.ts'), options },
    // src 밖 파일은 검사하지 않는다
    { code: "import { a } from '../src/cli/a.js';", filename: '/repo/scripts/a.ts', options },
  ],
  invalid: [
    {
      code: "import { a } from '../mcp/a.js';",
      filename: at('execute/a.ts'),
      options,
      errors: [{ messageId: 'upward' }],
    },
    {
      code: "export * from '../engine-free/a.js';",
      filename: at('core/a.ts'),
      options,
      errors: [{ messageId: 'unclassified' }],
    },
    {
      code: "import { a } from '../local-pr-web/a.js';",
      filename: at('conductor/a.ts'),
      options,
      errors: [{ messageId: 'sameLayer' }],
    },
    {
      code: "const m = await import('../code-graph/a.js');",
      filename: at('execute/a.ts'),
      options,
      errors: [{ messageId: 'upward' }],
    },
    {
      code: "type T = import('../knowledge-base/a.js').T;",
      filename: at('memory/a.ts'),
      options,
      errors: [{ messageId: 'upward' }],
    },
    {
      code: "export { a } from '../peer/a.js';",
      filename: at('digest/a.ts'),
      options,
      errors: [{ messageId: 'sameLayer' }],
    },
    {
      code: "import { a } from '@/cli/a.js';",
      filename: at('core/a.ts'),
      options,
      errors: [{ messageId: 'upward' }],
    },
    {
      code: "const p = require('../conductor/a.js');",
      filename: at('review/a.ts'),
      options,
      errors: [{ messageId: 'upward' }],
    },
    {
      code: "import { a } from './b.js';",
      filename: at('new-feature/a.ts'),
      options,
      errors: [{ messageId: 'unclassified' }],
    },
  ],
});
