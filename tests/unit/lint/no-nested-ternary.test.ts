import { afterAll, describe, it } from 'vitest';
import { RuleTester } from 'eslint';
import { builtinRules } from 'eslint/use-at-your-own-risk';
import tseslint from 'typescript-eslint';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

// eslint.config.js가 위생 규칙으로 거는 내장 규칙을 같은 파서로 확인한다
const rule = builtinRules.get('no-nested-ternary')!;
const tester = new RuleTester({ languageOptions: { parser: tseslint.parser } });
const nested = { messageId: 'noNestedTernary' };

tester.run('no-nested-ternary', rule, {
  valid: [
    "const a = ok ? 'yes' : 'no';",
    "const a = ok ? 'yes' : fallback();",
    "function pick(n: number) { if (n > 1) return 'many'; return n === 1 ? 'one' : 'none'; }",
  ],
  invalid: [
    { code: "const a = n > 1 ? 'many' : n === 1 ? 'one' : 'none';", errors: [nested] },
    { code: "const a = ok ? (fast ? 'a' : 'b') : 'c';", errors: [nested] },
    { code: 'f(x ? y ? 1 : 2 : 3);', errors: [nested] },
  ],
});
