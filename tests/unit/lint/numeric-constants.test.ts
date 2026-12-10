import { afterAll, describe, it } from 'vitest';
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
// @ts-expect-error 타입 선언이 없는 로컬 ESLint 규칙(JS)이다
import { numericConstantsRule } from '../../../eslint-rules/numeric-constants.js';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parser: tseslint.parser } });
const named = (value: string) => ({ messageId: 'named', data: { value } });

tester.run('numeric-constants', numericConstantsRule, {
  valid: [
    // 999 이하는 보지 않는다
    'const half = items.length / 2;',
    'setTimeout(run, 999);',
    'const x = -500;',
    // 대문자 스네이크 const의 초기값 안은 깊이와 상관없이 받는다
    'const TIMEOUT_MS = 30_000;',
    'const DAY_MS = 24 * 60 * 60 * 1000;',
    'const LIMITS = { body: 64000, header: [8192, 16384] } as const;',
    'const PORT = Number(process.env.PORT ?? 7891);',
    'function f() { const MAX_BYTES = 1048576; return MAX_BYTES; }',
    'enum Code { NotFound = 4040 }',
    'class A { static readonly MAX_ROWS = 5000; }',
    'type Port = 8080;',
    // 문자열과 bigint는 숫자 리터럴이 아니다
    "const label = '5000';",
  ],
  invalid: [
    { code: 'setTimeout(run, 30000);', errors: [named('30000')] },
    { code: 'const timeout = 30000;', errors: [named('30000')] },
    { code: 'let TIMEOUT_MS = 30000;', errors: [named('30000')] },
    { code: 'const x = -1000;', errors: [named('1000')] },
    { code: 'run({ timeoutMs: 10_000 });', errors: [named('10_000')] },
    { code: 'function f(port = 7891) { return port; }', errors: [named('7891')] },
    { code: 'if (n > 65535) throw new Error();', errors: [named('65535')] },
    // 상수 초기값이어도 함수 안은 함수 동작이라 받지 않는다
    { code: 'const COMPUTE = () => 5000;', errors: [named('5000')] },
    { code: 'class A { static MAX_ROWS = 5000; }', errors: [named('5000')] },
    { code: 'class A { readonly maxRows = 5000; }', errors: [named('5000')] },
  ],
});
