// 상태 머신 강제. 상태 칸(status, state, phase)을 그 자리에서 정한 문자열로 바꾸지 않고
// 전이 표를 거친 값으로만 바꾼다.
//
// 위반으로 보는 것: 상태 칸에 문자열 리터럴(템플릿 리터럴, 리터럴끼리 고르는 삼항 포함)을 바로 써서 상태를 바꾸는 코드.
//   - 대입: `order.status = 'done'`, `this.state = cond ? 'a' : 'b'`, `order['status'] = 'done'`
// 받는 것:
//   - 전이 함수가 돌려준 값처럼 리터럴이 아닌 값을 쓰는 대입 (`order.status = next(order.status, event)`)
//   - 객체 리터럴 안의 상태 칸 (`{ id, status: 'pending' }`, `{ ...prev, status: 'done' }`).
//     MCP 응답 같은 결과 객체와 상태 갱신을 문법으로 못 가려서 대입만 본다
//   - 비교와 읽기 (`order.status === 'done'`)
// 전이 표 하나를 두고 거기서 돌려준 값으로만 바꾸면 허용되지 않은 전이가 코드 곳곳에 흩어지지 않는다.
// 기존 위반은 scripts/lint-hygiene-allowlist.json이 파일별 개수와 이유로 받는다. 주석으로 끄는 길은 두지 않는다.

export const STATE_KEYS = ['status', 'state', 'phase'];

function keyName(node, computed) {
  if (!computed && node.type === 'Identifier') return node.name;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  return undefined;
}

/** 문자열 리터럴이거나 문자열 리터럴끼리만 고르는 식인지 본다 */
function isLiteralState(node) {
  if (!node) return false;
  if (node.type === 'Literal') return typeof node.value === 'string';
  if (node.type === 'TemplateLiteral') return node.expressions.length === 0;
  if (node.type === 'ConditionalExpression')
    return isLiteralState(node.consequent) && isLiteralState(node.alternate);
  if (node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression')
    return isLiteralState(node.expression);
  return false;
}

export const stateMachineRule = {
  meta: {
    type: 'suggestion',
    docs: { description: '상태 칸을 문자열 리터럴로 바로 바꾸지 않고 전이 표를 거친다' },
    schema: [],
    messages: {
      direct:
        '{{key}}를 문자열로 바로 바꾸지 않는다. 지금 상태와 사건을 받아 다음 상태를 돌려주는 전이 함수를 거친 값으로 바꾼다',
    },
  },
  create(context) {
    return {
      AssignmentExpression(node) {
        if (node.operator !== '=' || node.left.type !== 'MemberExpression') return;
        const key = keyName(node.left.property, node.left.computed);
        if (!key || !STATE_KEYS.includes(key)) return;
        if (!isLiteralState(node.right)) return;
        context.report({ node, messageId: 'direct', data: { key } });
      },
    };
  },
};
