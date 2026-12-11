import {
  countIdentifiers,
  IDENTIFIER_LIMIT,
  IDENTIFIER_PARAGRAPH_LIMIT,
  isFileListOnly,
  lintOnboarding,
  onboardingErrors,
  splitSentences,
} from '#viewer/onboarding/lint.js';
import { renderOnboardingHtml } from '#viewer/onboarding/render.js';
import { onboardingSchema, type OnboardingInput } from '#viewer/onboarding/schema.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { minimalOnboarding } from './minimal.js';

/** 예시와 이유 단계에 그림이 없으면 경고가 나서, 기본 IR에는 그림을 달아 둔다. 다른 테스트가 공용 IR의 위젯 개수를 세므로 공용 파일은 안 고친다 */
const withStageFigures = (ir: OnboardingInput) => {
  const [, example, why] = ir.features[0]!.stages;
  example!.visual = {
    catalogId: 'stepper',
    data: {
      title: '처리 순서',
      items: [
        { id: 'a', label: '입력' },
        { id: 'b', label: '출력' },
      ],
    },
  };
  why!.visual = {
    catalogId: 'compare-columns',
    data: {
      columns: [
        { title: '고른 방식', items: [{ label: '단순하다' }] },
        { title: '버린 방식', items: [{ label: '설정이 많다' }] },
      ],
    },
  };
};

const lint = (mut: (ir: OnboardingInput) => void = () => {}) => {
  const ir = minimalOnboarding();
  withStageFigures(ir);
  mut(ir);
  return lintOnboarding(onboardingSchema.parse(ir));
};
const codes = (mut?: (ir: OnboardingInput) => void) => lint(mut).map((i) => i.code);
const at = (mut: (ir: OnboardingInput) => void, code: string) =>
  lint(mut).filter((i) => i.code === code);

describe('lintOnboarding', () => {
  it('가장 작은 IR은 아무것도 안 걸린다', () => {
    expect(lint()).toEqual([]);
  });

  it('확인했다면서 근거가 없으면 막는다', () => {
    const [issue] = at((ir) => {
      ir.questions.what.evidence = [];
    }, 'VERIFIED_WITHOUT_EVIDENCE');
    expect(issue).toMatchObject({ severity: 'error', path: 'questions.what.verified' });
  });

  it('확인 안 한 설명은 경고로 알린다', () => {
    const [issue] = at((ir) => {
      ir.features[0]!.stages[1]!.verified = false;
    }, 'EXPLANATION_UNVERIFIED');
    expect(issue).toMatchObject({ severity: 'warning', path: 'features.0.stages.1.verified' });
  });

  it('없는 근거 id를 가리키면 막는다', () => {
    expect(
      at((ir) => {
        ir.questions.why.evidence = ['nope'];
      }, 'EVIDENCE_REF_UNKNOWN')[0]?.path,
    ).toBe('questions.why.evidence.0');
  });

  it('고정 질문 셋은 그림이 있어야 하고 시작 장면은 표가 대신한다', () => {
    const issues = at((ir) => {
      delete ir.questions.principle.visual;
    }, 'QUESTION_VISUAL_MISSING');
    expect(issues.map((i) => i.path)).toEqual(['questions.principle.visual']);
  });

  it('기능의 흐름 단계는 그림이 있어야 한다', () => {
    expect(
      at((ir) => {
        delete ir.features[0]!.stages[0]!.visual;
      }, 'FEATURE_FLOW_VISUAL_MISSING')[0]?.path,
    ).toBe('features.0.stages.0.visual');
  });

  it('기능 네 단계가 빠지거나 순서가 바뀌면 막는다', () => {
    expect(
      codes((ir) => {
        ir.features[0]!.stages.pop();
      }),
    ).toContain('FEATURE_STAGE_MISSING');
    expect(
      codes((ir) => {
        const s = ir.features[0]!.stages;
        [s[1], s[2]] = [s[2]!, s[1]!];
      }),
    ).toContain('FEATURE_STAGE_ORDER');
    expect(
      codes((ir) => {
        ir.features[0]!.stages.push({ ...ir.features[0]!.stages[3]! });
      }),
    ).toContain('FEATURE_STAGE_ORDER');
  });

  it('카탈로그에 없는 id와 온보딩이 안 그리는 id를 가른다', () => {
    expect(
      codes((ir) => {
        ir.questions.what.visual = { catalogId: 'pie-3d', data: {} };
      }),
    ).toContain('VISUAL_CATALOG_UNKNOWN');
    expect(
      codes((ir) => {
        ir.questions.what.visual = { catalogId: 'heatmap', data: {} };
      }),
    ).toContain('VISUAL_UNSUPPORTED');
  });

  it('그림 데이터 모양이 틀리면 경로를 달아 막는다', () => {
    const [issue] = at((ir) => {
      ir.questions.what.visual = { catalogId: 'flow', data: { steps: [{ label: '하나' }] } };
    }, 'VISUAL_DATA_INVALID');
    expect(issue?.path).toBe('questions.what.visual.data.steps');
  });

  it('명령에 쉬운 말이 없거나 이름과 같으면 막는다', () => {
    expect(
      codes((ir) => {
        delete ir.commands![0]!.plain;
      }),
    ).toContain('COMMAND_PLAIN_MISSING');
    expect(
      codes((ir) => {
        ir.commands![0]!.plain = 'sample  build';
      }),
    ).toContain('COMMAND_PLAIN_MISSING');
  });

  it('없는 명령을 가리키면 막는다', () => {
    expect(
      codes((ir) => {
        ir.features[0]!.commands = ['sample deploy'];
      }),
    ).toContain('COMMAND_REF_UNKNOWN');
  });

  it.each([
    '/home/someone/repo/src/a.ts',
    '~/repo/a.ts',
    'C:\\repo\\a.ts',
    '../other/a.ts',
    'src/../../a.ts',
    'file:///etc/passwd',
    '$HOME/a.ts',
    '%USERPROFILE%\\a.ts',
    '  /etc/hosts',
  ])('근거 위치 %s는 레포 밖이라 막는다', (location) => {
    expect(
      codes((ir) => {
        ir.evidence![0]!.location = location;
      }),
    ).toContain('EVIDENCE_PATH_OUTSIDE');
  });

  it('커밋과 PR 근거는 경로 검사를 안 받는다', () => {
    expect(
      codes((ir) => {
        ir.evidence!.push({ id: 'pr1', kind: 'pr', location: 'https://example.com/pull/1' });
      }),
    ).not.toContain('EVIDENCE_PATH_OUTSIDE');
  });

  it('커밋과 PR 근거가 절대 경로처럼 보이면 경고만 한다', () => {
    const [issue] = at((ir) => {
      ir.evidence!.push({ id: 'c1', kind: 'commit', location: '/home/someone/repo' });
    }, 'EVIDENCE_PATH_OUTSIDE');
    expect(issue).toMatchObject({ severity: 'warning', path: 'evidence.1.location' });
  });

  it('시작 장면의 자리가 레포 밖이면 막는다', () => {
    expect(
      codes((ir) => {
        ir.questions.start.entries[0]!.place = '/etc/hosts';
      }),
    ).toContain('EVIDENCE_PATH_OUTSIDE');
  });

  it('개발자 말과 비개발자 말이 같으면 경고한다', () => {
    const [issue] = at((ir) => {
      ir.questions.what.head = { developer: '같은 말', nontech: '같은  말' };
    }, 'COPY_SAME');
    expect(issue).toMatchObject({ severity: 'warning', path: 'questions.what.head' });
  });

  it('파일만 늘어놓은 설명은 경고한다', () => {
    const [issue] = at((ir) => {
      ir.questions.why.body.developer = 'src/a.ts, src/b.ts, package.json';
    }, 'FILE_LIST_ONLY');
    expect(issue).toMatchObject({ severity: 'warning', path: 'questions.why.body.developer' });
    expect(isFileListOnly('src/a.ts가 요청을 받아 b.ts로 넘긴다')).toBe(false);
  });

  it('시퀀스 반복 구간이 겹치면 렌즈와 같은 코드로 막는다', () => {
    const [issue] = at((ir) => {
      ir.questions.principle.visual = {
        catalogId: 'sequence',
        data: {
          title: '요청 흐름',
          actors: [
            { id: 'u', label: '사용자' },
            { id: 's', label: '서버' },
          ],
          messages: [
            { id: 'm1', from: 'u', to: 's', label: '요청' },
            { id: 'm2', from: 's', to: 'u', label: '응답', reply: true },
            { id: 'm3', from: 'u', to: 's', label: '다시 요청' },
          ],
          loops: [
            { from: 'm1', to: 'm2', label: '실패하면' },
            { from: 'm2', to: 'm3', label: '세 번까지' },
          ],
        },
      };
    }, 'SEQUENCE_LOOP_OVERLAP');
    expect(issue?.path).toBe('questions.principle.visual.data.loops.1');
  });

  it('스테퍼 곁가지가 없는 카드를 가리키거나 거꾸로 가면 막는다', () => {
    const stepper = (sides: Array<{ id: string; label: string; from: string; to: string }>) =>
      codes((ir) => {
        ir.features[0]!.stages[0]!.visual = {
          catalogId: 'stepper',
          data: {
            title: '순서',
            items: [
              { id: 'a', label: '하나' },
              { id: 'b', label: '둘' },
              { id: 'c', label: '셋' },
            ],
            sides,
          },
        };
      });
    expect(stepper([{ id: 's', label: '곁', from: 'a', to: 'z' }])).toContain(
      'STEPPER_SIDE_UNKNOWN',
    );
    expect(stepper([{ id: 's', label: '곁', from: 'c', to: 'a' }])).toContain('STEPPER_SIDE_ORDER');
    expect(stepper([{ id: 's', label: '곁', from: 'a', to: 'c' }])).toEqual([]);
  });

  it('그림 단계가 없는 요소를 가리키면 렌즈의 단계 검사로 막는다', () => {
    expect(
      codes((ir) => {
        ir.features[0]!.stages[0]!.visual = {
          catalogId: 'stepper',
          data: {
            title: '순서',
            items: [
              { id: 'a', label: '하나' },
              { id: 'b', label: '둘' },
            ],
            steps: [
              { label: '처음', show: ['a'] },
              { label: '다음', show: ['zz'] },
            ],
          },
        };
      }),
    ).toContain('STEP_REF_UNKNOWN');
  });

  it('관계 그래프의 끊긴 연결과 없는 묶음을 막는다', () => {
    const c = codes((ir) => {
      ir.questions.what.visual = {
        catalogId: 'node-graph',
        data: {
          groups: ['안'],
          nodes: [
            { id: 'a', label: 'A', group: 0, x: 10, y: 10 },
            { id: 'b', label: 'B', group: 3, x: 100, y: 10 },
          ],
          edges: [{ from: 'a', to: 'c' }],
        },
      };
    });
    expect(c).toEqual(
      expect.arrayContaining(['NODE_GRAPH_EDGE_UNKNOWN', 'NODE_GRAPH_GROUP_UNKNOWN']),
    );
  });

  it('관계 그래프가 없는 단계나 없는 점을 가리키면 막는다', () => {
    const c = codes((ir) => {
      ir.questions.what.visual = {
        catalogId: 'node-graph',
        data: {
          groups: ['안'],
          nodes: [
            { id: 'a', label: 'A', group: 0, x: 10, y: 10, at: 2 },
            { id: 'b', label: 'B', group: 0, x: 100, y: 10 },
          ],
          edges: [{ from: 'a', to: 'b', at: 1 }],
          focus: ['z'],
        },
      };
    });
    expect(c.filter((x) => x === 'NODE_GRAPH_STEP_UNKNOWN')).toHaveLength(2);
    expect(c).toContain('NODE_GRAPH_FOCUS_UNKNOWN');
  });

  it('막대 그래프가 없는 막대를 강조하면 막는다', () => {
    expect(
      codes((ir) => {
        ir.questions.what.visual = {
          catalogId: 'bar-horizontal',
          data: { unit: '초', max: 10, items: [{ label: '빌드', value: 4 }], focus: ['테스트'] },
        };
      }),
    ).toContain('BAR_FOCUS_UNKNOWN');
  });

  it('수치 카드의 출처 경고는 설명에 근거가 없을 때만 낸다', () => {
    const stat = { catalogId: 'stat-card', data: { value: '0', label: '의존성' } };
    expect(codes((ir) => (ir.questions.why.visual = stat))).not.toContain('DIAGRAM_STAT_NO_CITE');
    expect(
      codes((ir) => {
        ir.questions.why.visual = stat;
        ir.questions.why.evidence = [];
        ir.questions.why.verified = false;
      }),
    ).toContain('DIAGRAM_STAT_NO_CITE');
  });

  it('error만 고르는 도우미는 경고를 뺀다', () => {
    const issues = lint((ir) => {
      ir.questions.what.verified = false;
      ir.questions.why.evidence = ['nope'];
    });
    expect(onboardingErrors(issues).map((i) => i.code)).toEqual(['EVIDENCE_REF_UNKNOWN']);
  });
});

describe('식별자 나열 경고', () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => `\`name${i}\``).join(', ');
  const body = (text: string) => (ir: OnboardingInput) => {
    ir.questions.principle.body.developer = text;
  };

  it('한 문장에 4개면 안 걸리고 5개면 걸린다', () => {
    const sentencePaths = (fn: (ir: OnboardingInput) => void) =>
      at(fn, 'IDENTIFIER_LIST')
        .map((i) => i.path)
        .filter((p) => p.includes('.sentences.'));
    expect(sentencePaths(body(`${names(4)}가 있다.`))).toEqual([]);
    const [issue] = at(body(`${names(5)}가 있다.`), 'IDENTIFIER_LIST');
    expect(issue).toMatchObject({
      severity: 'warning',
      path: 'questions.principle.body.developer.sentences.0',
    });
  });

  it('문장이 나뉘면 각 문장을 따로 세고 걸린 문장 번호를 path에 싣는다', () => {
    const text = `${names(3)}가 있다. 그리고 ${names(3)}도 있다. 끝으로 ${names(5)}가 몰려 있다!`;
    expect(at(body(text), 'IDENTIFIER_LIST').map((i) => i.path)).toEqual([
      'questions.principle.body.developer.sentences.2',
    ]);
  });

  it('백틱 안의 마침표로 문장이 잘리지 않는다', () => {
    const text = '`a.ts`, `b.ts`, `c.ts`, `d.ts`, `e.ts`가 있다.';
    expect(splitSentences(text)).toEqual([text]);
    expect(codes(body(text))).toContain('IDENTIFIER_LIST');
    expect(splitSentences('`a. b`는 이렇다. 다음이다?\n그다음이다')).toEqual([
      '`a. b`는 이렇다.',
      '다음이다?',
      '그다음이다',
    ]);
  });

  it('백틱 밖의 파일 경로도 센다', () => {
    const paths = 'src/a.ts, src/b.ts, docs/c.md, constants.ts, lib/d.json';
    expect(countIdentifiers(`${paths}가 있다`)).toBe(5);
    expect(codes(body(`${paths}가 있다.`))).toContain('IDENTIFIER_LIST');
    expect(countIdentifiers('입력/출력과 and/or, Node.js, v1.2 같은 말')).toBe(0);
    expect(countIdentifiers('`a`와 src/b.ts와 c.md')).toBe(3);
  });

  it('비개발자 말과 head도 검사하고 path에 쪽을 싣는다', () => {
    const [issue] = at((ir) => {
      ir.features[0]!.stages[2]!.head.nontech = `${names(5)}가 있다`;
    }, 'IDENTIFIER_LIST');
    expect(issue?.path).toBe('features.0.stages.2.head.nontech.sentences.0');
  });

  it('시작 표와 요약은 세지 않는다', () => {
    expect(
      codes((ir) => {
        ir.questions.start.entries[0]!.task.developer = `${names(6)}를 본다`;
        ir.features[0]!.summary.developer = `${names(6)}를 묶는다`;
      }),
    ).not.toContain('IDENTIFIER_LIST');
  });

  it('경고라 render를 막지 않는다', () => {
    const ir = minimalOnboarding();
    withStageFigures(ir);
    body(`${names(6)}가 있다.`)(ir);
    const parsed = onboardingSchema.parse(ir);
    const issues = lintOnboarding(parsed);
    expect(issues.map((i) => i.code)).toContain('IDENTIFIER_LIST');
    expect(onboardingErrors(issues)).toEqual([]);
    expect(() => renderOnboardingHtml(parsed)).not.toThrow();
  });
});

describe('칸 전체의 식별자 경고', () => {
  const tick = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => `\`name${from + i}\``).join(', ');
  const body = (text: string) => (ir: OnboardingInput) => {
    ir.questions.principle.body.developer = text;
  };
  const paragraph = 'questions.principle.body.developer';

  it('기준값 바로 아래면 안 걸리고 기준값이면 걸린다', () => {
    const below = IDENTIFIER_PARAGRAPH_LIMIT - 1;
    expect(at(body(`${tick(below)}가 있다.`), 'IDENTIFIER_LIST')).toEqual([]);
    const [issue] = at(
      body(`${tick(below)}가 있다. 그리고 ${tick(1, below)}도 있다.`),
      'IDENTIFIER_LIST',
    );
    expect(issue).toMatchObject({ severity: 'warning', path: paragraph });
    expect(issue?.message).toContain(`${IDENTIFIER_PARAGRAPH_LIMIT}개`);
  });

  it('문장 하나하나는 적어도 칸 전체로 모이면 걸린다', () => {
    const text = Array.from(
      { length: IDENTIFIER_PARAGRAPH_LIMIT },
      (_, i) => `${tick(1, i)}가 있다.`,
    ).join(' ');
    expect(splitSentences(text)).toHaveLength(IDENTIFIER_PARAGRAPH_LIMIT);
    expect(at(body(text), 'IDENTIFIER_LIST').map((i) => i.path)).toEqual([paragraph]);
  });

  it('같은 칸에서 문장 경고가 났으면 문단 경고는 내지 않는다', () => {
    const text = `${tick(IDENTIFIER_LIMIT)}가 있다. 그리고 ${tick(2, IDENTIFIER_LIMIT)}도 있다.`;
    expect(at(body(text), 'IDENTIFIER_LIST').map((i) => i.path)).toEqual([
      `${paragraph}.sentences.0`,
    ]);
  });

  it('개발자 말과 쉬운 말, head와 body를 따로 센다', () => {
    const half = tick(IDENTIFIER_PARAGRAPH_LIMIT - 1);
    expect(
      at((ir) => {
        const x = ir.questions.principle;
        x.head.developer = `${half}가 있다`;
        x.body.developer = `${half}가 있다`;
        x.body.nontech = `${half}가 있다`;
      }, 'IDENTIFIER_LIST'),
    ).toEqual([]);
    expect(
      at((ir) => {
        ir.features[0]!.stages[2]!.head.nontech = `${tick(IDENTIFIER_PARAGRAPH_LIMIT)}가 있다`;
      }, 'IDENTIFIER_LIST').map((i) => i.path),
    ).toEqual(['features.0.stages.2.head.nontech']);
  });
});

describe('예시와 이유 단계의 그림 경고', () => {
  const stage = (kind: 'example' | 'why') => (ir: OnboardingInput) =>
    ir.features[0]!.stages.find((s) => s.kind === kind)!;

  it('예시 단계에 그림이 없으면 경고한다', () => {
    const [issue] = at((ir) => {
      delete stage('example')(ir).visual;
    }, 'FEATURE_VISUAL_MISSING');
    expect(issue).toMatchObject({ severity: 'warning', path: 'features.0.stages.1.visual' });
  });

  it('예시 단계 그림이 stepper가 아니면 경고한다', () => {
    const [issue] = at((ir) => {
      stage('example')(ir).visual = {
        catalogId: 'flow',
        data: { steps: [{ label: '입력' }, { label: '출력' }] },
      };
    }, 'FEATURE_VISUAL_MISSING');
    expect(issue).toMatchObject({
      severity: 'warning',
      path: 'features.0.stages.1.visual.catalogId',
    });
  });

  it('이유 단계는 그림이 없을 때만 경고하고 어떤 그림이든 받는다', () => {
    expect(
      at((ir) => {
        delete stage('why')(ir).visual;
      }, 'FEATURE_VISUAL_MISSING')[0]?.path,
    ).toBe('features.0.stages.2.visual');
    expect(
      codes((ir) => {
        stage('why')(ir).visual = {
          catalogId: 'source-cite',
          data: { text: '문서에 적힌 이유', cites: [{ label: 'README' }] },
        };
      }),
    ).not.toContain('FEATURE_VISUAL_MISSING');
  });

  it('흐름과 더 보기 단계는 이 경고 대상이 아니다', () => {
    expect(
      codes((ir) => {
        delete ir.features[0]!.stages[3]!.visual;
      }),
    ).not.toContain('FEATURE_VISUAL_MISSING');
  });
});

describe('실제 온보딩 샘플', () => {
  const sample = () =>
    onboardingSchema.parse(
      JSON.parse(
        readFileSync(
          join(import.meta.dirname, '../../fixtures/onboarding/gestalt-sample.json'),
          'utf8',
        ),
      ),
    );

  it('오류 없이 render되고 그림 없는 예시, 이유 단계마다 경고가 난다', () => {
    const issues = lintOnboarding(sample());
    expect(onboardingErrors(issues)).toEqual([]);
    expect(issues.filter((i) => i.code === 'FEATURE_VISUAL_MISSING')).toHaveLength(10);
    expect(() => renderOnboardingHtml(sample())).not.toThrow();
  });

  it('샘플의 경로를 한 문장에 몰아 쓰면 IDENTIFIER_LIST가 난다', () => {
    const ir = sample();
    const paths = [
      'docs/01-interview.md',
      'docs/local-pr.md',
      'execute/dag-validator.ts',
      'interview/resolution.ts',
      'constants.ts',
    ];
    ir.features[0]!.stages[3]!.body.developer = `${paths.join(', ')}가 있어요.`;
    const found = lintOnboarding(ir).filter((i) => i.code === 'IDENTIFIER_LIST');
    expect(found.map((i) => i.path)).toContain('features.0.stages.3.body.developer.sentences.0');
    expect(found.map((i) => i.path)).not.toContain('features.0.stages.3.body.developer');
  });

  it('샘플은 한 문장에 3개를 넘지 않지만 칸 전체로 세면 식별자 경고가 난다', () => {
    const found = lintOnboarding(sample()).filter((i) => i.code === 'IDENTIFIER_LIST');
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.every((i) => !i.path.includes('.sentences.'))).toBe(true);
    expect(found.map((i) => i.path)).toEqual([
      'features.1.stages.3.head.developer',
      'features.1.stages.3.body.developer',
    ]);
  });
});
