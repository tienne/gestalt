/**
 * 화면 문서에서 쓸 수 있는 컴포넌트와 prop 목록. 컴파일러, 트리 검증기, 작성 지침이 모두 이 표를 본다.
 * 표에 없는 이름은 컴파일에서 막는다. 그래도 트리에 들어오면 뷰어가 그리지 않는다
 */
export type PropType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'enum'
  | 'fn'
  | 'text'
  | 'data'
  | 'columns'
  | 'options';

/** `data`가 받는 꼴. one은 값 하나, texts는 글 배열, steps는 글이나 {title, body} 배열, rows는 객체 배열 */
export type DataShape = 'one' | 'texts' | 'steps' | 'rows';

export interface PropSpec {
  type: PropType;
  shape?: DataShape;
  values?: readonly (string | number)[];
  required?: boolean;
  /** 화면 배치나 조작 범위라 원문 숫자와 대조하지 않는다 */
  layout?: boolean;
  /** 배치 값이어도 어느 것이 답인지, 어디까지 되는지를 화면에서 말한다. 계산해서 정했으면 식 목록에 싣는다 */
  claims?: boolean;
  /** 화면에 값으로 나가서 출처 표시를 달 prop */
  shown?: boolean;
  help?: string;
}

export interface ComponentSpec {
  props: Record<string, PropSpec>;
  children: 'none' | 'any';
  help: string;
}

const TONES = ['neutral', 'info', 'success', 'warning', 'danger'] as const;

const at = (help?: string): PropSpec => ({ type: 'number', required: true, layout: true, help });
const SHAPE_TONES = ['accent', ...TONES] as const;

export const UI_COMPONENTS: Record<string, ComponentSpec> = {
  Scene: {
    children: 'any',
    help: '직접 그리는 그림. 폭은 640이고 왼쪽 위가 (0, 0)이다. 바로 안에 Dot, Block, Line, Label만 넣는다',
    props: {
      label: {
        type: 'text',
        required: true,
        help: '그림이 보여 주는 것 한 문장. 화면을 읽어 주는 도구가 읽는다',
      },
      height: { type: 'enum', values: [160, 240, 320, 400, 480], layout: true, help: '기본 320' },
    },
  },
  Dot: {
    children: 'none',
    help: '점. 사람, 요청, 작업처럼 셀 수 있는 것 하나',
    props: {
      x: at('가운데'),
      y: at('가운데'),
      r: { type: 'number', layout: true, help: '반지름. 기본 8' },
      tone: { type: 'enum', values: SHAPE_TONES },
      faded: { type: 'boolean', help: '흐리게. 떨어져 나간 것' },
    },
  },
  Block: {
    children: 'none',
    help: '상자. 장소, 단계, 통',
    props: {
      x: at('왼쪽'),
      y: at('위'),
      w: at(),
      h: at(),
      label: { type: 'text', help: '상자 가운데 글' },
      note: { type: 'text', help: 'label 아래 작은 글' },
      tone: { type: 'enum', values: SHAPE_TONES },
      faded: { type: 'boolean' },
    },
  },
  Line: {
    children: 'none',
    help: '선이나 화살표',
    props: {
      x1: at(),
      y1: at(),
      x2: at(),
      y2: at(),
      arrow: { type: 'boolean' },
      dashed: { type: 'boolean' },
      tone: { type: 'enum', values: SHAPE_TONES },
      faded: { type: 'boolean' },
    },
  },
  Label: {
    children: 'any',
    help: '그림 안 글자. 글과 {식}, <Value>만 넣는다',
    props: {
      x: at(),
      y: at('글자 가운데 높이'),
      anchor: {
        type: 'enum',
        values: ['start', 'middle', 'end'],
        help: 'x에 맞출 자리. 기본 middle',
      },
      size: { type: 'enum', values: ['small', 'body', 'large'] },
      tone: { type: 'enum', values: SHAPE_TONES },
      faded: { type: 'boolean' },
    },
  },
  Box: {
    children: 'any',
    help: '자식을 세로나 가로로 놓는 상자',
    props: {
      direction: { type: 'enum', values: ['column', 'row'] },
      gap: { type: 'enum', values: [0, 1, 2, 3, 4], layout: true },
      align: { type: 'enum', values: ['start', 'center', 'end', 'stretch'] },
      frame: { type: 'boolean', help: '테두리를 두른다' },
    },
  },
  Grid: {
    children: 'any',
    help: '자식을 같은 너비 칸으로 놓는다. 좁으면 한 줄로 쌓인다',
    props: {
      columns: { type: 'enum', values: [2, 3, 4], layout: true },
      gap: { type: 'enum', values: [0, 1, 2, 3, 4], layout: true },
    },
  },
  Text: {
    children: 'any',
    help: '글 한 덩이. 안에 {식}을 넣으면 값마다 출처 표시가 붙는다',
    props: {
      tone: { type: 'enum', values: ['default', 'muted', 'strong', ...TONES] },
      size: { type: 'enum', values: ['small', 'body', 'large'] },
    },
  },
  Callout: {
    children: 'any',
    help: '눈에 띄게 할 한두 문장',
    props: { tone: { type: 'enum', values: TONES }, title: { type: 'text' } },
  },
  Assumption: {
    children: 'any',
    help: '원문에 없는데 화면을 그리려고 이어 붙인 흐름이나 규칙 한 문장. 늘 보이는 자리에 둔다. <Details>나 조건 안에는 못 넣는다',
    props: {},
  },
  Details: {
    children: 'any',
    help: '접어 두는 설명',
    props: { summary: { type: 'text', required: true }, open: { type: 'boolean' } },
  },
  Stat: {
    children: 'none',
    help: '크게 보일 값 하나',
    props: {
      label: { type: 'text', required: true },
      value: { type: 'data', shape: 'one', required: true, shown: true },
      unit: { type: 'text' },
      digits: { type: 'number', layout: true, help: '소수 자릿수' },
      note: { type: 'text' },
      tone: { type: 'enum', values: TONES },
    },
  },
  Value: {
    children: 'none',
    help: '글 안에 넣는 값 하나',
    props: {
      value: { type: 'data', shape: 'one', required: true, shown: true },
      unit: { type: 'text' },
      digits: { type: 'number', layout: true },
    },
  },
  Meter: {
    children: 'none',
    help: '전체 가운데 얼마인지 보이는 막대',
    props: {
      label: { type: 'text', required: true },
      value: { type: 'number', required: true, shown: true },
      max: { type: 'number', required: true },
      unit: { type: 'text' },
      digits: { type: 'number', layout: true },
      tone: { type: 'enum', values: TONES },
    },
  },
  Button: {
    children: 'any',
    help: '누르면 onClick이 돈다',
    props: {
      onClick: { type: 'fn', required: true },
      variant: { type: 'enum', values: ['default', 'primary'] },
      disabled: { type: 'boolean' },
    },
  },
  Slider: {
    children: 'none',
    help: '숫자를 끌어서 바꾼다. 값 옆에 가정 표시가 늘 붙는다',
    props: {
      label: { type: 'text', required: true },
      min: { type: 'number', required: true, layout: true, claims: true },
      max: { type: 'number', required: true, layout: true, claims: true },
      step: { type: 'number', layout: true },
      value: { type: 'number', required: true },
      onChange: { type: 'fn', required: true, help: '(value: number) => void' },
      unit: { type: 'text' },
      digits: { type: 'number', layout: true },
    },
  },
  Choice: {
    children: 'none',
    help: '여럿 가운데 하나를 고르는 버튼 묶음',
    props: {
      label: { type: 'text', required: true },
      options: {
        type: 'options',
        required: true,
        help: '문자열 배열이나 {value, label} 배열. 2~8개',
      },
      value: { type: 'string', required: true },
      onChange: { type: 'fn', required: true, help: '(value: string) => void' },
    },
  },
  Switch: {
    children: 'none',
    help: '켜고 끄는 스위치',
    props: {
      label: { type: 'text', required: true },
      checked: { type: 'boolean', required: true },
      onChange: { type: 'fn', required: true, help: '(checked: boolean) => void' },
    },
  },
  List: {
    children: 'none',
    help: '글 목록',
    props: {
      items: { type: 'data', shape: 'texts', required: true, help: '문자열 배열' },
      ordered: { type: 'boolean' },
    },
  },
  Table: {
    children: 'none',
    help: '표. 열마다 출처 표시가 붙는다',
    props: {
      columns: {
        type: 'columns',
        required: true,
        help: '{key, label, unit?, digits?} 배열',
      },
      rows: { type: 'data', shape: 'rows', required: true, shown: true, help: '객체 배열' },
      highlight: { type: 'number', layout: true, claims: true, help: '강조할 행 번호(0부터)' },
      caption: { type: 'text' },
    },
  },
  Chart: {
    children: 'none',
    help: '막대나 선 차트. 계열마다 출처 표시가 붙는다',
    props: {
      type: { type: 'enum', values: ['bar', 'line'], required: true },
      data: {
        type: 'data',
        shape: 'rows',
        required: true,
        shown: true,
        help: '객체 배열. 60개까지',
      },
      x: { type: 'string', required: true, help: '가로축에 쓸 키' },
      y: { type: 'columns', required: true, help: '{key, label, unit?, digits?} 배열. 4개까지' },
      caption: { type: 'text' },
      highlight: { type: 'data', shape: 'one', help: '강조할 x 값' },
    },
  },
  Steps: {
    children: 'none',
    help: '순서가 있는 단계. active 자리까지 지나온 것으로 그린다',
    props: {
      items: {
        type: 'data',
        shape: 'steps',
        required: true,
        help: '문자열이나 {title, body} 배열',
      },
      active: { type: 'number', layout: true, claims: true, help: '지금 단계(0부터)' },
    },
  },
  Diagram: {
    children: 'none',
    help: '리포트 도식. data에는 digest의 diagram과 같은 JSON을 리터럴로 적는다',
    props: { data: { type: 'data', required: true, shown: true } },
  },
};

/** 마크다운과 오류 상자가 쓰는 내부 요소. 모델이 직접 쓰면 모르는 컴포넌트로 막는다 */
export const INTERNAL_COMPONENTS: Record<string, ComponentSpec> = {
  $Heading: { children: 'any', help: '', props: { level: { type: 'number' } } },
  $P: { children: 'any', help: '', props: {} },
  $Ul: { children: 'any', help: '', props: {} },
  $Ol: { children: 'any', help: '', props: {} },
  $Li: { children: 'any', help: '', props: {} },
  $Strong: { children: 'any', help: '', props: {} },
  $Code: { children: 'any', help: '', props: {} },
  $Error: { children: 'none', help: '', props: { message: { type: 'string' } } },
};

export const ALL_COMPONENTS: Record<string, ComponentSpec> = {
  ...UI_COMPONENTS,
  ...INTERNAL_COMPONENTS,
};

/** 문서 안에서 부를 수 있는 실행 시점 함수. 컴파일러가 처리하는 src류는 여기 없다 */
export const RUNTIME_HELPERS = ['useState', 'useMemo', 'fmt', 'round', 'clamp', 'range'] as const;
/** 컴파일러가 값으로 바꿔 넣는 함수 */
export const COMPILE_HELPERS = ['src', 'srcRows', 'assume'] as const;

/** 문서 안에서 볼 수 있는 전역. 나머지는 컴파일에서 막고 Worker에서도 지운다 */
export const ALLOWED_GLOBALS = [
  'Math',
  'Number',
  'String',
  'Boolean',
  'Array',
  'Object',
  'JSON',
  'Map',
  'Set',
  'Infinity',
  'NaN',
  'undefined',
  'isNaN',
  'isFinite',
  'parseInt',
  'parseFloat',
] as const;

export const UI_LIMITS = {
  /** 문서 글자 수 */
  docChars: 20_000,
  /** Worker가 보내는 트리 JSON 글자 수 */
  treeChars: 200_000,
  nodes: 1_500,
  depth: 40,
  textChars: 2_000,
  rows: 200,
  chartPoints: 60,
  chartSeries: 4,
  /** 첫 화면을 기다리는 시간. 바쁜 컴퓨터에서는 Worker를 띄우는 데만 몇 초가 걸린다. 기다리는 동안 정적 화면이 보인다 */
  startMs: 15_000,
  /** 조작 하나를 기다리는 시간 */
  eventMs: 4_000,
} as const;

/** 값의 출처. s 원문, a 가정, c 계산. 여러 개면 붙여 쓴다(`ac`) */
export type Provenance = string;

export const PROVENANCE_LABEL: Record<string, string> = {
  s: '원문 숫자',
  a: '가정값',
  c: '계산값',
  as: '원문과 가정',
  ac: '계산값, 가정 포함',
  cs: '계산값',
  acs: '계산값, 가정 포함',
};
