import {
  countIdentifiers,
  IDENTIFIER_LIMIT,
  IDENTIFIER_PARAGRAPH_LIMIT,
  isFileListOnly,
  lintOnboarding,
  onboardingErrors,
  parseVisual,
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

  it('입체 장면도 관계 그래프와 같은 기준으로 끊긴 연결과 없는 묶음을 막는다', () => {
    const c = codes((ir) => {
      ir.questions.what.visual = {
        catalogId: 'iso-scene',
        data: {
          groups: ['안'],
          nodes: [
            { id: 'a', label: 'A', group: 0, x: 10, y: 10 },
            { id: 'b', label: 'B', group: 3, x: 200, y: 10, shape: 'cylinder' },
          ],
          edges: [{ from: 'a', to: 'c' }],
          focus: ['z'],
        },
      };
    });
    expect(c).toEqual(
      expect.arrayContaining([
        'NODE_GRAPH_EDGE_UNKNOWN',
        'NODE_GRAPH_GROUP_UNKNOWN',
        'NODE_GRAPH_FOCUS_UNKNOWN',
      ]),
    );
  });

  it('입체 칸으로 반올림해 바닥에서 겹치는 노드를 그 노드 자리로 막는다', () => {
    const found = lint((ir) => {
      ir.questions.what.visual = {
        catalogId: 'iso-scene',
        data: {
          groups: ['안'],
          nodes: [
            { id: 'a', label: 'A', group: 0, x: 10, y: 10 },
            { id: 'b', label: 'B', group: 0, x: 20, y: 12 },
          ],
          edges: [],
        },
      };
    });
    const iso = found.filter((i) => i.code.startsWith('ISO_SCENE_'));
    expect(iso.map(({ code, severity, path }) => ({ code, severity, path }))).toEqual([
      { code: 'ISO_SCENE_OVERLAP', severity: 'error', path: 'questions.what.visual.data.nodes.1' },
      {
        code: 'ISO_SCENE_LABEL_OVERLAP',
        severity: 'warning',
        path: 'questions.what.visual.data.nodes.1.label',
      },
    ]);
  });

  it('바닥은 떨어졌는데 라벨만 겹치면 경고로 알리고 오류는 내지 않는다', () => {
    const found = lint((ir) => {
      ir.questions.what.visual = {
        catalogId: 'iso-scene',
        data: {
          groups: ['안'],
          nodes: [
            { id: 'a', label: '아주 긴 이름을 단 첫 번째 노드', group: 0, x: 100, y: 100 },
            { id: 'b', label: '아주 긴 이름을 단 두 번째 노드', group: 0, x: 180, y: 100 },
          ],
          edges: [],
        },
      };
    }).filter((i) => i.code.startsWith('ISO_SCENE_'));
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((i) => i.code === 'ISO_SCENE_LABEL_OVERLAP')).toBe(true);
    expect(found.every((i) => i.severity === 'warning')).toBe(true);
    expect(found[0]!.path).toMatch(/^questions\.what\.visual\.data\.nodes\.\d+\.label$/);
  });

  it('이름표가 진행 중 연결의 점을 가리면 경고만 내고 오류는 내지 않는다', () => {
    const found = lint((ir) => {
      ir.questions.what.visual = {
        catalogId: 'iso-scene',
        data: {
          flavor: 'wks',
          groups: ['안'],
          nodes: [
            { id: 'a', label: 'A', group: 0, x: 0, y: 100 },
            { id: 'b', label: 'B', group: 0, x: 480, y: 100 },
            { id: 'm', label: '가운데', group: 0, x: 240, y: 55, shape: 'ghost' },
          ],
          edges: [{ from: 'a', to: 'b', active: true }],
        },
      };
    }).filter((i) => i.code.startsWith('ISO_SCENE_'));
    expect(found.map(({ code, severity, path }) => ({ code, severity, path }))).toEqual([
      {
        code: 'ISO_SCENE_PACKET_OVERLAP',
        severity: 'warning',
        path: 'questions.what.visual.data.nodes.2.label',
      },
    ]);
  });

  it.each([
    ['가로 60px 차이', { x: 300, y: 0 }, { x: 360, y: 0 }, true],
    ['가로 72px 차이', { x: 300, y: 0 }, { x: 372, y: 0 }, false],
    ['세로 42px 차이', { x: 300, y: 159 }, { x: 300, y: 201 }, true],
    ['세로 45px 차이', { x: 300, y: 159 }, { x: 300, y: 204 }, false],
  ])('노드 간격 안내대로 %s면 바닥 겹침 여부가 갈린다', (_, a, b, overlaps) => {
    const found = at((ir) => {
      ir.questions.what.visual = {
        catalogId: 'iso-scene',
        data: {
          groups: ['안'],
          nodes: [
            { id: 'c', label: 'C', group: 0, x: 0, y: 0 },
            { id: 'a', label: 'A', group: 0, ...a },
            { id: 'b', label: 'B', group: 0, ...b },
          ],
          edges: [],
        },
      };
    }, 'ISO_SCENE_OVERLAP');
    expect(found.length > 0).toBe(overlaps);
  });

  it('입체 장면에서 없는 도형 이름은 스키마가 막는다', () => {
    expect(
      parseVisual({
        catalogId: 'iso-scene',
        data: {
          groups: ['안'],
          nodes: [
            { id: 'a', label: 'A', group: 0, x: 10, y: 10, shape: 'pyramid' },
            { id: 'b', label: 'B', group: 0, x: 200, y: 10 },
          ],
          edges: [],
        },
      }),
    ).toBeNull();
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
    expect(codes(body(`${names(4)}가 있다.`))).not.toContain('IDENTIFIER_LIST');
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
  // 한 문장에 3개씩만 넣어 문장 경고(5개) 없이 칸 전체 합만 늘린다
  const spread = (n: number) => {
    const out: string[] = [];
    for (let i = 0; i < n; i += 3) {
      const size = Math.min(3, n - i);
      out.push(`${Array.from({ length: size }, (_, k) => `\`name${i + k}\``).join(', ')}가 있다.`);
    }
    return out.join(' ');
  };
  const body = (text: string) => (ir: OnboardingInput) => {
    ir.questions.principle.body.developer = text;
  };
  const paragraph = 'questions.principle.body.developer';

  it('기준값은 문장 기준보다 커서 두 검사가 겹치지 않는다', () => {
    expect(IDENTIFIER_PARAGRAPH_LIMIT).toBe(6);
    expect(IDENTIFIER_PARAGRAPH_LIMIT).toBeGreaterThan(IDENTIFIER_LIMIT);
  });

  it('여러 문장에 걸쳐 5개면 안 걸리고 6개면 걸린다', () => {
    expect(at(body(spread(5)), 'IDENTIFIER_LIST')).toEqual([]);
    const [issue, ...rest] = at(body(spread(6)), 'IDENTIFIER_LIST');
    expect(rest).toEqual([]);
    expect(issue).toMatchObject({ severity: 'warning', path: paragraph });
    expect(issue?.message).toContain('6개');
  });

  it('같은 칸에서 문장 경고가 났으면 문단 경고는 내지 않는다', () => {
    const crowded = Array.from({ length: IDENTIFIER_LIMIT }, (_, k) => `\`dense${k}\``).join(', ');
    const text = `${crowded}가 있다. ${spread(2)}`;
    expect(at(body(text), 'IDENTIFIER_LIST').map((i) => i.path)).toEqual([
      `${paragraph}.sentences.0`,
    ]);
  });

  it('개발자 말과 쉬운 말, head와 body를 따로 센다', () => {
    expect(
      at((ir) => {
        const x = ir.questions.principle;
        x.head.developer = spread(5);
        x.body.developer = spread(5);
        x.body.nontech = spread(5);
      }, 'IDENTIFIER_LIST'),
    ).toEqual([]);
    expect(
      at((ir) => {
        ir.features[0]!.stages[2]!.head.nontech = spread(6);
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

  it('샘플은 문장으로도 칸 전체로도 식별자 경고가 없다', () => {
    expect(lintOnboarding(sample()).filter((i) => i.code === 'IDENTIFIER_LIST')).toEqual([]);
  });
});
