// 숫자 상수 강제. 크기가 큰 숫자(시간, 크기, 한도 같은 값)를 코드 중간에 그대로 쓰지 않고 이름 붙은 상수로 뺀다.
//
// 위반으로 보는 것: 절댓값이 MIN_VALUE(1000) 이상인 숫자 리터럴이 아래 자리 밖에 있을 때.
// 받는 자리:
//   - 이름이 대문자 스네이크(TIMEOUT_MS, MAX_BYTES)인 const 선언의 초기값 안. 깊이는 안 따진다.
//     `const TIMEOUT_MS = 30 * 1000`, `const LIMITS = { body: 64_000 }`, `const N = Number(env ?? 5000)` 모두 받는다
//   - enum 멤버의 값
//   - 이름이 대문자 스네이크인 static readonly 클래스 필드의 값
//   - 타입 자리(`type Port = 8080`)
// 999 이하는 인덱스, 퍼센트, 작은 배수가 대부분이라 이름을 붙여도 읽기가 나아지지 않아서 보지 않는다.
// 기존 위반은 scripts/lint-hygiene-allowlist.json이 파일별 개수와 이유로 받는다. 주석으로 끄는 길은 두지 않는다.

export const MIN_VALUE = 1000;
const CONSTANT_NAME = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

/** 리터럴이 이름 붙은 상수의 값 자리에 있는지 위로 올라가며 본다 */
function isNamedConstantValue(node) {
  for (let cur = node, parent = node.parent; parent; cur = parent, parent = parent.parent) {
    if (parent.type === 'TSLiteralType' || parent.type === 'TSEnumMember') return true;
    if (parent.type === 'VariableDeclarator' && parent.init === cur) {
      const decl = parent.parent;
      return (
        decl?.type === 'VariableDeclaration' &&
        decl.kind === 'const' &&
        parent.id.type === 'Identifier' &&
        CONSTANT_NAME.test(parent.id.name)
      );
    }
    if (parent.type === 'PropertyDefinition' && parent.value === cur) {
      return (
        parent.static &&
        parent.readonly === true &&
        parent.key.type === 'Identifier' &&
        CONSTANT_NAME.test(parent.key.name)
      );
    }
    // 함수 경계를 넘으면 그 안의 숫자는 함수 동작이라 상수 값으로 보지 않는다
    if (
      parent.type === 'ArrowFunctionExpression' ||
      parent.type === 'FunctionExpression' ||
      parent.type === 'FunctionDeclaration'
    ) {
      return false;
    }
  }
  return false;
}

export const numericConstantsRule = {
  meta: {
    type: 'suggestion',
    docs: { description: '큰 숫자 리터럴을 이름 붙은 상수로 뺀다' },
    schema: [],
    messages: {
      named:
        '숫자 {{value}}를 그대로 쓰지 않는다. 대문자 스네이크 이름의 const로 빼서 무슨 값인지 이름으로 남긴다',
    },
  },
  create(context) {
    return {
      Literal(node) {
        if (typeof node.value !== 'number') return;
        if (Math.abs(node.value) < MIN_VALUE) return;
        if (isNamedConstantValue(node)) return;
        context.report({ node, messageId: 'named', data: { value: node.raw } });
      },
    };
  },
};
