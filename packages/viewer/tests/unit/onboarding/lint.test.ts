import { isFileListOnly, lintOnboarding, onboardingErrors } from '#viewer/onboarding/lint.js';
import { onboardingSchema, type OnboardingInput } from '#viewer/onboarding/schema.js';
import { describe, expect, it } from 'vitest';
import { minimalOnboarding } from './minimal.js';

const lint = (mut: (ir: OnboardingInput) => void = () => {}) => {
  const ir = minimalOnboarding();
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
