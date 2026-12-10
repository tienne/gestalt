import { afterAll, describe, it } from 'vitest';
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
// @ts-expect-error 타입 선언이 없는 로컬 ESLint 규칙(JS)이다
import { stateMachineRule } from '../../../eslint-rules/state-machine.js';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parser: tseslint.parser } });
const direct = (key: string) => ({ messageId: 'direct', data: { key } });

tester.run('state-machine', stateMachineRule, {
  valid: [
    // 전이 함수가 돌려준 값으로 바꾼다
    'order.status = transition(order.status, event);',
    'this.state = next;',
    // 비교와 읽기
    "if (order.status === 'done') finish();",
    'const s = order.status;',
    // 객체 리터럴 안의 상태 칸은 결과 객체와 못 가려서 보지 않는다
    "const order = { id, status: 'pending' };",
    "const next = { ...order, status: 'done' };",
    // 상태 칸이 아닌 이름
    "order.statusText = 'done';",
    "order.label = 'done';",
    // 변수에 담는 건 대입 대상이 멤버가 아니다
    "let status = 'idle';",
    "order.status += 'x';",
  ],
  invalid: [
    { code: "order.status = 'done';", errors: [direct('status')] },
    { code: "this.state = 'running';", errors: [direct('state')] },
    { code: "session.phase = 'evaluate';", errors: [direct('phase')] },
    { code: "order['status'] = 'done';", errors: [direct('status')] },
    { code: 'order.status = `done`;', errors: [direct('status')] },
    { code: "order.status = ok ? 'done' : 'failed';", errors: [direct('status')] },
    { code: "order.status = 'done' as const;", errors: [direct('status')] },
  ],
});
