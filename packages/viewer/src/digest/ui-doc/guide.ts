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
  return `# 소섹션 화면을 직접 쓰는 법 (실험)

문서 하나가 소섹션 하나의 화면이다. 마크다운과 JSX, {@body ...}를 섞어 쓴다.

\`\`\`mdx
글자 수를 늘리면 비용이 **비례해서** 는다.

{@body const [n, setN] = useState(8)}
{@body const unit = src("t2.r3.c1")}
{@body const months = assume(12, "1년 쓴다고 본다")}

<Box gap={2}>
  <Slider label="하루 요청" min={1} max={64} value={n} onChange={setN} unit="건" />
  <Stat label="1년 비용" value={n * unit * months} unit="달러" />
</Box>
\`\`\`

## 먼저 정할 것
- 독자가 이 소섹션에서 무엇을 헷갈릴지 한 문장으로 정하고 그걸 만져 보며 알게 하는 화면을 쓴다. 조작해도 배울 게 없으면 슬라이더를 넣지 않는다
- 컨트롤은 셋까지, 화면 하나에서 답할 질문은 하나로 둔다. 본문 글머리표를 다시 옮기지 않는다
- 바뀐 값이 뜻하는 바를 {식}이 든 문장으로 같이 보여 준다

## 숫자
- 원문 숫자는 src()로만 가져온다. 표 칸은 src("t2.r3.c1")(r0이 머리줄), 문단은 src("p12", 0.35)처럼 숫자를 같이 적는다. 문단 번호는 transcript.json의 i, 표 id는 source.json에 있다
- srcRows("t2", { name: "c0", score: "c2" })는 머리줄을 뺀 표를 객체 배열로 바꾼다. 일부 줄만 쓰려면 srcRows("t2", { ... }, 1, 4)처럼 첫 줄과 끝 줄을 더 적는다
- 원문에 없는 숫자는 assume(값, "왜 이 값인지")로 적는다. 슬라이더 값은 늘 가정값으로 표시된다
- 글 안에 숫자를 그냥 적으면 원문과 대조한다. 원문에 없으면 오류다
- 식으로 계산한 값은 계산값으로 표시된다. 원문에 없는 공식을 쓰면 그 공식이 가정이라고 화면에 적는다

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
