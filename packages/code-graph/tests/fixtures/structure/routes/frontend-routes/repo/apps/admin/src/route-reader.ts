// 라우터 설정이 아니라 라우트를 읽는 쪽의 코드다. 이름에 route가 들어가 sources에 걸리지만
// path 키가 있는 객체를 라우트로 읽으면 안 된다
interface Keys {
  path: string[];
  children: string[];
  element: string[];
}

function pick(options: Record<string, string[]>, key: string): string[] | undefined {
  return options[key];
}

export function routeKeys(options: Record<string, string[]>): Keys {
  return {
    path: pick(options, 'pathKeys') ?? ['path'],
    children: pick(options, 'childrenKeys') ?? ['children'],
    element: pick(options, 'elementKeys') ?? ['element'],
  };
}

export function toNode(path: string | undefined, kids: unknown[]) {
  const children = kids.length > 0 ? kids : [];
  return { path: path ?? null, children, call: path ?? '' };
}
