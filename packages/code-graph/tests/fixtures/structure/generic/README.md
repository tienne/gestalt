# 범용 묶음 fixture

추출기 하나에 디렉토리 하나다. `repo/`를 읽은 결과를 `expected.json`과 비교하고 `options.json`은 추출기 옵션을 그대로 적는다. 기대 JSON을 다시 뽑을 때는 `packages/code-graph`에서 아래를 돌린다.

```bash
UPDATE_STRUCTURE_FIXTURES=1 pnpm exec vitest run --project unit tests/unit/structure/families/generic.test.ts
```

repository-map과 code-statistics는 레포 전체를 세서 옵션에 `enabled: true`를 줘야 돈다. scip-file-references는 미리 만든 색인(`index`)을 읽어 색인기 없이 돈다. command-output은 미리 뽑아 둘 출력이 없어서 fixture 레포 안 스크립트를 node로 직접 돌린다. frontend-components는 `tests/unit/structure/extractors/frontend.test.ts`로 다시 뽑는다.

| 디렉토리               | 담은 경우                                                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `repository-map`       | 중첩 폴더, 루트 파일, 줄 수 세기(`lines`)                                                                                               |
| `code-statistics`      | 줄 주석과 블록 주석, 코드 끝 주석, Python docstring, 마크다운 글, 테스트 파일 분류, 기본 제외(`vendor/`), `languages`로 확장자 더하기   |
| `renderer-scenarios`   | 추출 결과 하나짜리 시나리오, before와 after 쌍, 다른 문서에서 같은 fixture를 상대 경로로 가리키기, 기본 렌더러 밖 이름                  |
| `scip-file-references` | 두 파일에서 같은 기호를 여러 번 참조, 의존성 기호의 버전 떼기, local 기호 건너뛰기. 색인을 다시 만들 때 쓰는 스크립트는 아래에 있다     |
| `command-output`       | 명령 둘, 라벨 있는 것과 없는 것, CRLF와 끝 빈 줄 정리                                                                                   |
| `frontend-components`  | 함수, 화살표, forwardRef, memo, 클래스, 이름 없는 default, lazy, re-export, 네임스페이스 import, 워크스페이스 패키지, 앱 baseUrl import |

## SCIP 색인 다시 만들기

`scip-file-references/repo/index.scip`은 scip.proto 필드 번호대로 바이트를 직접 쓴 파일이다. 색인기 출력이 아니라서 소스 파일을 고쳐도 같이 바뀌지 않는다. 기호나 참조를 바꾸려면 아래 스크립트의 `index` 배열을 고쳐 다시 쓴다.

```js
// node make-scip.mjs packages/code-graph/tests/fixtures/structure/generic/scip-file-references/repo/index.scip
import { writeFileSync } from 'node:fs';
const varint = (n) => {
  const out = [];
  while (n >= 0x80) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 0x80);
  }
  out.push(n);
  return out;
};
const len = (field, bytes) => [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes];
const str = (field, s) => len(field, [...Buffer.from(s, 'utf-8')]);
const num = (field, n) => [...varint(field * 8), ...varint(n)];
const sym = (file, name) => `scip-typescript npm fixture 1.0.0 src/\`${file}\`/${name}().`;
const occ = (symbol, def, line) =>
  len(2, [
    ...len(1, [...varint(line), ...varint(0), ...varint(1)]),
    ...str(2, symbol),
    ...(def ? num(3, 1) : []),
  ]);
const doc = (path, occs) => len(2, [...str(4, 'TypeScript'), ...str(1, path), ...occs.flat()]);
const fmt = sym('util.ts', 'format');
const pad = sym('util.ts', 'pad');
const handler = sym('api.ts', 'handler');
const dep = 'scip-typescript npm typescript 5.4.2 lib/`lib.es5.d.ts`/String#';
const index = [
  ...len(1, str(2, 'file:///repo/')),
  ...doc('src/util.ts', [
    occ(fmt, true, 0),
    occ(pad, true, 4),
    occ(dep, false, 1),
    occ('local 0', true, 1),
  ]),
  ...doc('src/api.ts', [
    occ(fmt, false, 0),
    occ(pad, false, 0),
    occ(handler, true, 2),
    occ(pad, false, 3),
    occ(fmt, false, 3),
  ]),
  ...doc('src/main.ts', [
    occ(handler, false, 0),
    occ(fmt, false, 1),
    occ(handler, false, 3),
    occ(fmt, false, 3),
  ]),
];
writeFileSync(process.argv[2], Buffer.from(index));
```
