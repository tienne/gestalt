import { UI_COMPONENTS, UI_LIMITS, type PropSpec } from './components.js';

const TYPE_LABEL: Partial<Record<PropSpec['type'], string>> = {
  fn: '함수',
  text: '글',
  data: '값',
  columns: '열 배열',
  options: '선택지 배열',
};

const propLine = (name: string, s: PropSpec): string => {
  const type = s.values
    ? s.values.map((v) => JSON.stringify(v)).join(' | ')
    : (TYPE_LABEL[s.type] ?? s.type);
  return `  - ${name}${s.required ? '' : '?'}: ${type}${s.help ? `. ${s.help}` : ''}`;
};

/** `gestalt lens ui-guide`가 찍는 작성 지침. 컴포넌트 목록은 명세에서 뽑아 컴파일러와 어긋나지 않는다 */
export function uiDocGuide(): string {
  const components = Object.entries(UI_COMPONENTS)
    .map(([name, c]) =>
      [
        `- <${name}>${c.children === 'any' ? ' (자식 있음)' : ''} ${c.help}`,
        ...Object.entries(c.props).map(([p, s]) => propLine(p, s)),
      ].join('\n'),
    )
    .join('\n');
  return `# 소섹션 화면을 직접 쓰는 법

문서 하나가 소섹션 하나의 화면이다. 마크다운과 JSX, {@body ...}를 섞어 쓴다.

\`\`\`mdx
{@body const [n, setN] = useState(6)}
{@body const seats = src("p12", 4)}

<Scene label="요청이 자리보다 많으면 줄에 남는다" height={240}>
  <Block x={400} y={60} w={200} h={120} tone="accent" />
  <Label x={500} y={40}>처리하는 자리</Label>
  <Label x={150} y={40}>기다리는 줄</Label>
  {range(0, n - 1).map((i) => (
    <Dot key={i} r={12} tone={i < seats ? "accent" : "danger"}
      x={i < seats ? 440 + (i % 4) * 40 : 60 + ((i - seats) % 6) * 36}
      y={i < seats ? 120 : 90 + Math.floor((i - seats) / 6) * 36} />
  ))}
</Scene>
<Slider label="들어온 요청" min={1} max={16} value={n} onChange={setN} unit="개" />
<Text>자리가 차면 <Value value={Math.max(0, n - seats)} unit="개" />는 줄에서 기다린다.</Text>
\`\`\`

## 먼저 정할 것
- 그림이 주인공이다. 문서의 첫 요소는 <Scene>이고 그 앞에 글을 두지 않는다. 글을 다 지워도 그림만으로 뜻이 통해야 한다
- <Details> 밖에 둔 글은 <Assumption>을 빼고 다 합쳐 150자를 넘기지 않는다. 배경 설명과 용어 풀이는 맨 아래 <Details> 하나에 넣는다
- 원문이 말하지 않은 흐름, 규칙, 공식을 이어 그렸으면 그림 바로 아래에 <Assumption>을 하나 두고 무엇을 이어 그렸는지 한두 문장으로 적는다. 접힌 설명에만 적으면 오류다
- 원문에 나온 것(사람, 에이전트, 코드, 줄)을 점과 상자로 그리고 무엇이 어디로 가고 어디에 쌓이는지를 자리로 보여 준다. 숫자판이나 차트로 대신하지 않는다
- 조작하면 그림이 바뀌어야 한다. 같은 key를 단 도형은 새 자리로 미끄러지듯 움직인다. 순서가 있는 이야기는 <Button>으로 한 단계씩 넘긴다
- 독자가 이 소섹션에서 무엇을 헷갈릴지 한 문장으로 정하고 그걸 만져 보며 알게 하는 화면을 쓴다. 조작해도 배울 게 없으면 슬라이더를 넣지 않는다
- 컨트롤은 셋까지, 화면 하나에서 답할 질문은 하나로 둔다. 본문 글머리표를 다시 옮기지 않는다
- 바뀐 값이 뜻하는 바를 {식}이 든 문장으로 같이 보여 준다

## 그림
- 좌표는 도형의 prop 안에 바로 적는다. 거기 적은 숫자는 원문과 대조하지 않는다. {@body}에 따로 빼 둔 좌표는 원문에 없는 숫자로 걸린다
- 글자 폭은 한글 한 자에 15쯤이다. 글자끼리 겹치거나 상자를 벗어나면 오류다. 조작한 뒤의 모습도 검사한다
- 개수가 바뀌는 점은 가장 많을 때도 그림 안에 들어오게 줄을 나눠 놓는다

## 숫자
- 원문 숫자는 src()로만 가져온다. 표 칸은 src("t2.r3.c1")(r0이 머리줄), 문단은 src("p12", 0.35)처럼 숫자를 같이 적는다. 문단 번호는 transcript.json의 i, 표 id는 source.json에 있다. 영상은 자막 문장이 문단이고 표가 없다
- srcRows("t2", { name: "c0", score: "c2" })는 머리줄을 뺀 표를 객체 배열로 바꾼다. 일부 줄만 쓰려면 srcRows("t2", { ... }, 1, 4)처럼 첫 줄과 끝 줄을 더 적는다
- 원문에 없는 숫자는 assume(값, "왜 이 값인지")로 적는다. 슬라이더 값은 늘 가정값으로 표시된다. 되돌리기 버튼에서도 숫자를 바로 쓰지 말고 이름 붙인 값을 넣는다
- 글 안에 숫자를 그냥 적으면 원문과 대조한다. 원문에 없으면 오류다
- 식으로 계산한 값은 계산값으로 표시된다. 원문에 있는 관계는 원문대로 쓰고 없는 공식을 쓰면 <Assumption>에 적는다
- 다 쓴 뒤 다른 에이전트가 식과 조건을 원문과 하나씩 맞춰 본다. 원문에 입력과 결과가 같이 나온 예가 있으면 그 입력을 넣었을 때 같은 값이 나오게 쓴다. 문단 글로 된 숫자에 이름을 붙여 두면(const rate = src("p12", 4)) 그 예로 돌려 볼 수 있다

## 문법
- {@body ...} 하나에 선언 하나를 적는다. 함수는 화살표 함수로 {@body const f = (x) => { ... }}처럼 쓴다
- useState, useMemo, fmt(값, 자릿수), round, clamp, range(처음, 끝, 간격)와 Math, 배열 메서드를 쓴다. 훅은 {@body}의 맨 바깥에서만 부른다
- 조건은 {on ? <A /> : <B />}, 반복은 {rows.map((r) => <Text key={r.name}>...</Text>)}로 쓴다. 되풀이하는 요소에는 key를 단다
- HTML 태그, style, className, import, fetch, 타이머, 비동기 함수는 못 쓴다
- 문서는 ${UI_LIMITS.docChars.toLocaleString('en-US')}자까지다

## 컴포넌트
${components}

## Diagram의 data
변하지 않는 그림에만 쓴다. 변수 없이 JSON 리터럴로 적고 노드는 {"label": "글"}이다.
- {"kind": "flow", "steps": [노드 2~8개]} 순서가 있는 단계
- {"kind": "cycle", "steps": [노드 3~8개]} 되풀이되는 순환
- {"kind": "compare", "columns": [{"title": "글", "items": [노드 1~6개]}]} 2~4개 나란히 견주기
- {"kind": "beforeAfter", "before": {"items": [노드]}, "after": {"items": [노드]}} 바뀌기 전과 후
- {"kind": "timeline", "events": [{"when": "글", "label": "글"}]} 시간 순서 2~10개
- {"kind": "causal", "inputs": [노드], "center": 노드, "outputs": [노드]} 원인과 결과
- {"kind": "tree", "root": {"label": "글", "children": [노드]}} 갈래
- {"kind": "swimlane", "lanes": ["글"], "steps": [{"label": "글", "lane": 0}]} 누가 무엇을 하는지. lane은 lanes의 자리 번호
`;
}
