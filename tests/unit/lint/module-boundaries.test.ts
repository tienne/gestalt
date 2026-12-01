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
const CORE = '/repo/packages/core/src';
const ENGINE = '/repo/packages/engine/src';
const DS = '/repo/packages/design-system/src';
const pkgOptions = [
  { srcRoot: SRC, packages: { '#core/': CORE, '#design-system/': DS, '#engine/': ENGINE } },
];
const inCore = (file: string) => `${CORE}/${file}`;
const inDs = (file: string) => `${DS}/${file}`;
const inEngine = (file: string) => `${ENGINE}/${file}`;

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
    // 떼어낸 패키지는 접두어로 부르고 패키지 안에서는 상대 경로를 쓴다
    {
      code: "import { a } from '#core/utils/a.js';",
      filename: at('conductor/a.ts'),
      options: pkgOptions,
    },
    {
      code: "import { a } from '../utils/a.js';",
      filename: inCore('core/a.ts'),
      options: pkgOptions,
    },
    // engine은 core를 접두어로 부르고 기능 그룹은 engine을 접두어로 부른다
    {
      code: "import { a } from '#core/utils/a.js';",
      filename: inEngine('execute/a.ts'),
      options: pkgOptions,
    },
    {
      code: "import { a } from '#engine/ship/a.js';",
      filename: at('conductor/a.ts'),
      options: pkgOptions,
    },
    // design-system은 core 위, engine과 기능 그룹 아래다. 안에서는 theme과 visual이 서로 상대 경로로 부른다
    {
      code: "import { a } from '../theme/a.js';",
      filename: inDs('visual/a.ts'),
      options: pkgOptions,
    },
    {
      code: "import { a } from '#core/utils/a.js';",
      filename: inDs('theme/a.ts'),
      options: pkgOptions,
    },
    {
      code: "import { a } from '#design-system/visual/a.js';",
      filename: at('conductor/a.ts'),
      options: pkgOptions,
    },
    {
      code: "import { a } from '#design-system/theme/a.js';",
      filename: inEngine('execute/a.ts'),
      options: pkgOptions,
    },
    { code: "import x = require('./b.js');", filename: at('cli/a.ts'), options },
    { code: 'import x = A.B;', filename: at('cli/a.ts'), options },
  ],
  invalid: [
    {
      code: "import { a } from '../../packages/core/src/utils/a.js';",
      filename: at('cli/a.ts'),
      options: pkgOptions,
      errors: [{ messageId: 'crossPackage' }],
    },
    {
      code: "import { a } from '../../packages/engine/src/execute/a.js';",
      filename: at('cli/a.ts'),
      options: pkgOptions,
      errors: [
        {
          message:
            'src/cli가 다른 패키지 파일(packages/engine/src/execute)을 상대 경로로 import한다. 패키지 밖에서는 #engine/ 접두어로 import한다.',
        },
      ],
    },
    // 패키지는 루트 src를 상대 경로로도 별칭으로도 못 부른다
    {
      code: "import { a } from '../../../../src/cli/a.js';",
      filename: inCore('core/a.ts'),
      options: pkgOptions,
      errors: [{ messageId: 'packageToRoot' }],
    },
    {
      code: "import { a } from '../../../../src/code-graph/a.js';",
      filename: inEngine('execute/a.ts'),
      options: pkgOptions,
      errors: [{ messageId: 'packageToRoot' }],
    },
    {
      code: "import { a } from '@/code-graph/a.js';",
      filename: inEngine('execute/a.ts'),
      options: pkgOptions,
      errors: [{ messageId: 'packageToRoot' }],
    },
    {
      code: "import { a } from '#engine/execute/a.js';",
      filename: inCore('core/a.ts'),
      options: pkgOptions,
      errors: [
        {
          message:
            'core 그룹(packages/core/src/core)이 위층인 engine 그룹(packages/engine/src/execute)을 import한다. 방향은 core ← design-system ← engine ← 기능 그룹 ← apps다. 의존을 뒤집거나 파일을 맞는 그룹으로 옮긴다.',
        },
      ],
    },
    // design-system은 engine이나 기능 그룹을 못 부르고 core는 design-system을 모른다
    {
      code: "import { a } from '#engine/execute/a.js';",
      filename: inDs('visual/a.ts'),
      options: pkgOptions,
      errors: [{ messageId: 'upward' }],
    },
    {
      code: "import { a } from '#design-system/theme/a.js';",
      filename: inCore('core/a.ts'),
      options: pkgOptions,
      errors: [{ messageId: 'upward' }],
    },
    // 패키지 src 바로 아래 파일은 어느 그룹에도 안 든다
    {
      code: "import { a } from './execute/a.js';",
      filename: inEngine('index.ts'),
      options: pkgOptions,
      errors: [{ messageId: 'unclassified' }],
    },
    // 패키지가 가진 그룹의 디렉토리를 루트 src나 다른 패키지에 만들면 그 그룹으로 안 본다
    {
      code: "import { a } from './b.js';",
      filename: at('core/a.ts'),
      options: pkgOptions,
      errors: [{ messageId: 'unclassified' }],
    },
    {
      code: "import { a } from './b.js';",
      filename: inCore('execute/a.ts'),
      options: pkgOptions,
      errors: [{ messageId: 'unclassified' }],
    },
    // 워크스페이스 패키지 이름으로 부르면 접두어를 안내한다
    {
      code: "import { a } from '@gestalt/core/src/utils/a.js';",
      filename: at('cli/a.ts'),
      options: pkgOptions,
      errors: [
        {
          message:
            '워크스페이스 패키지를 이름(@gestalt/core/src/utils/a.js)으로 import한다. 루트 package.json imports가 잇는 #core/ 접두어로 부른다.',
        },
      ],
    },
    {
      code: "const m = await import('@gestalt/engine');",
      filename: inEngine('execute/a.ts'),
      options: pkgOptions,
      errors: [{ messageId: 'workspaceBare' }],
    },
    {
      code: "import x = require('../conductor/a.js');",
      filename: at('peer/a.ts'),
      options,
      errors: [{ messageId: 'sameLayer' }],
    },
    {
      code: "import { a } from './b.js';",
      filename: inCore('new-dir/a.ts'),
      options: pkgOptions,
      errors: [{ messageId: 'unclassified' }],
    },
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
