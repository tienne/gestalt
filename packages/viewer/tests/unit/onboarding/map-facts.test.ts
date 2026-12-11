import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { onboardingGuide } from '#viewer/onboarding/guide.js';
import { lintOnboarding, onboardingErrors } from '#viewer/onboarding/lint.js';
import { FACT_COLUMN_PRESETS, REPO_KINDS } from '#viewer/onboarding/presets.js';
import { renderOnboardingHtml, SCENES } from '#viewer/onboarding/render.js';
import { onboardingSchema, type OnboardingInput } from '#viewer/onboarding/schema.js';
import { describe, expect, it } from 'vitest';
import { cspCoversInline } from '../architecture/csp-check.js';
import { minimalOnboarding } from './minimal.js';

const copy = (developer: string, nontech: string) => ({ developer, nontech });
const chip = (text: string, evidence: string[] = [], verified = true) => ({
  text,
  evidence,
  verified,
});

/** 최소 IR에 기능 하나와 지도, 칩 표를 더한다 */
function withMapAndFacts(): OnboardingInput {
  const ir = minimalOnboarding();
  const base = ir.features[0]!;
  ir.repo.kind = 'harness';
  ir.features.push({ ...structuredClone(base), id: 'deploy', name: '배포' });
  ir.map = {
    groups: [
      {
        id: 'make',
        name: '만들기',
        summary: copy('빌드와 배포 묶음', '결과물을 만들어 내보내는 일'),
        features: ['build', 'deploy'],
        evidence: ['readme'],
        verified: true,
      },
      {
        id: 'guess',
        name: '짐작한 묶음',
        summary: copy('흐름만 보고 묶었다', '흐름을 보고 묶었어요'),
        features: ['deploy'],
        evidence: [],
        verified: false,
      },
    ],
  };
  ir.features[0]!.facts = {
    columns: [],
    rows: [
      { column: 'tools', chips: [chip('ges_build', ['readme'])] },
      { column: 'outputs', chips: [chip('빌드 기록', [], false)] },
    ],
  };
  return ir;
}

const parse = (ir: unknown) => onboardingSchema.safeParse(ir);
const issuePaths = (ir: unknown): string[] => {
  const r = parse(ir);
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
};
const render = (ir: OnboardingInput) => renderOnboardingHtml(onboardingSchema.parse(ir));

describe('기능 지도와 칩 표 스키마', () => {
  it('지도와 칩 표, repo.kind를 채운 IR이 스키마와 lint를 통과한다', () => {
    const r = parse(withMapAndFacts());
    expect(r.success).toBe(true);
    if (r.success) expect(onboardingErrors(lintOnboarding(r.data))).toEqual([]);
  });

  it('지도와 칩 표가 없는 기존 IR도 그대로 통과한다', () => {
    const r = parse(minimalOnboarding());
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.map).toBeUndefined();
  });

  it('기존 픽스처 IR(version 1)이 모두 검증과 렌더를 통과하고 지도 섹션이 없다', () => {
    const dir = join(import.meta.dirname, 'fixtures');
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
      const ir = onboardingSchema.parse(JSON.parse(readFileSync(join(dir, name), 'utf8')));
      expect(onboardingErrors(lintOnboarding(ir)), name).toEqual([]);
      expect(renderOnboardingHtml(ir), name).not.toContain('id="map"');
    }
  });

  it('모르는 repo.kind는 막는다', () => {
    const ir = minimalOnboarding() as OnboardingInput & { repo: { kind: string } };
    ir.repo.kind = 'game';
    expect(issuePaths(ir)).toContain('repo.kind');
  });

  it('지도 묶음이 없는 기능 id를 가리키면 그 자리를 짚는다', () => {
    const ir = withMapAndFacts();
    ir.map!.groups[0]!.features = ['build', 'nope'];
    expect(issuePaths(ir)).toEqual(['map.groups.0.features.1']);
  });

  it('지도 묶음 id가 겹치면 막는다', () => {
    const ir = withMapAndFacts();
    ir.map!.groups[1]!.id = 'make';
    expect(issuePaths(ir)).toEqual(['map.groups.1.id']);
  });

  it('지도와 칩의 없는 근거 id를 막는다', () => {
    const ir = withMapAndFacts();
    ir.map!.groups[0]!.evidence = ['ghost'];
    ir.features[0]!.facts!.rows[0]!.chips[0]!.evidence = ['readme', 'ghost'];
    expect(issuePaths(ir)).toEqual([
      'map.groups.0.evidence.0',
      'features.0.facts.rows.0.chips.0.evidence.1',
    ]);
  });

  it('columns가 비면 repo.kind 기본 칸 key만 받는다', () => {
    const ir = withMapAndFacts();
    ir.features[0]!.facts!.rows.push({ column: 'screens', chips: [chip('목록')] });
    const r = parse(ir);
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues[0]!.path.join('.')).toBe('features.0.facts.rows.2.column');
      expect(r.error.issues[0]!.message).toContain('tools, code, agents, outputs');
    }
  });

  it('repo.kind가 없으면 generic 기본 칸으로 검사한다', () => {
    const ir = withMapAndFacts();
    delete ir.repo.kind;
    expect(issuePaths(ir)).toEqual(['features.0.facts.rows.0.column']);
    ir.features[0]!.facts!.rows[0]!.column = 'parts';
    expect(issuePaths(ir)).toEqual([]);
  });

  it('columns를 주면 그 key만 받고 같은 key와 같은 칸 줄이 두 번이면 막는다', () => {
    const ir = withMapAndFacts();
    ir.features[0]!.facts = {
      columns: [
        { key: 'skill', label: '스킬' },
        { key: 'skill', label: '스킬 또' },
      ],
      rows: [
        { column: 'skill', chips: [chip('/a')] },
        { column: 'skill', chips: [chip('/b')] },
        { column: 'tools', chips: [chip('ges_x')] },
      ],
    };
    expect(issuePaths(ir)).toEqual([
      'features.0.facts.columns.1.key',
      'features.0.facts.rows.1.column',
      'features.0.facts.rows.2.column',
    ]);
  });

  it('칸은 6개, 지도 묶음은 8개까지다', () => {
    const ir = withMapAndFacts();
    ir.features[0]!.facts!.columns = Array.from({ length: 7 }, (_, k) => ({
      key: `c${k}`,
      label: `칸${k}`,
    }));
    expect(parse(ir).success).toBe(false);
    const ir2 = withMapAndFacts();
    ir2.map!.groups = Array.from({ length: 9 }, (_, k) => ({
      ...ir2.map!.groups[0]!,
      id: `g${k}`,
    }));
    expect(parse(ir2).success).toBe(false);
  });
});

describe('레포 종류별 기본 칸', () => {
  it('종류마다 칸 넷이 있고 두 쪽 이름이 다 있다', () => {
    for (const kind of REPO_KINDS) {
      const cols = FACT_COLUMN_PRESETS[kind];
      expect(cols, kind).toHaveLength(4);
      for (const c of cols) {
        expect(c.label.developer, `${kind}.${c.key}`).not.toBe('');
        expect(c.label.nontech, `${kind}.${c.key}`).not.toBe('');
      }
    }
    expect(FACT_COLUMN_PRESETS.harness.map((c) => c.label.developer)).toEqual([
      'MCP 도구',
      '코드',
      '에이전트',
      '남는 것',
    ]);
  });

  it('guide가 기본 칸과 종류 목록을 내보내고 예시 IR이 지도와 칩 표를 쓴다', () => {
    const g = onboardingGuide();
    expect(g.repoKinds).toEqual(REPO_KINDS);
    expect(g.factColumns).toEqual(FACT_COLUMN_PRESETS);
    expect(g.example.map?.groups.length).toBeGreaterThan(0);
    expect(g.example.features.some((f) => f.facts)).toBe(true);
    const ir = onboardingSchema.parse(g.example);
    expect(onboardingErrors(lintOnboarding(ir))).toEqual([]);
  });
});

describe('기능 지도 렌더', () => {
  it('지도 섹션을 맨 앞에 두고 탭과 목차에도 맨 앞에 넣는다', () => {
    const html = render(withMapAndFacts());
    const order = [...html.matchAll(/<section id="([a-z]+)" class="tour-section"/g)].map(
      (m) => m[1],
    );
    expect(order).toEqual(['map', ...SCENES.map((s) => s.id)]);
    expect(html).toMatch(/<nav class="tour-tabs"[^>]*><ul><li><a href="#map"/);
    expect(html).toContain('<dt>기능 묶음</dt><dd>2</dd>');
  });

  it('map이 없으면 지도 섹션과 탭을 그리지 않는다', () => {
    const html = render(minimalOnboarding());
    expect(html).not.toContain('id="map"');
    expect(html).not.toContain('href="#map"');
    expect(html).not.toContain('.ob-groups');
  });

  it('카드는 첫 기능으로, 기능 이름은 각 기능 섹션 앵커로 잇는다', () => {
    const html = render(withMapAndFacts());
    expect(html).toContain('<a class="ob-group-link" href="#feature-build">만들기</a>');
    expect(html).toContain('<li><a href="#feature-build">빌드</a></li>');
    expect(html).toContain('<li><a href="#feature-deploy">배포</a></li>');
    expect(html).toContain('id="feature-build"');
    expect(html).toContain('id="feature-deploy"');
  });

  it('묶음 이름, 두 쪽 요약, 확인 안 됨 표시를 싣는다', () => {
    const html = render(withMapAndFacts());
    expect(html).toContain('data-side-only="nontech">결과물을 만들어 내보내는 일</p>');
    const guess = html.slice(html.indexOf('data-group="guess"'));
    expect(guess.slice(0, guess.indexOf('</li>'))).toContain(
      '<span class="ob-unverified">확인 안 됨</span>',
    );
    const make = html.slice(html.indexOf('data-group="make"'));
    expect(make.slice(0, make.indexOf('ob-group-features'))).not.toContain('ob-unverified');
  });

  it('지도와 칩 표를 넣어도 인라인 스타일과 스크립트가 CSP에 걸린다', () => {
    expect(cspCoversInline(render(withMapAndFacts()))).toBe(true);
  });
});

describe('칩 표 렌더', () => {
  const factsOf = (html: string, featureId: string): string => {
    const at = html.indexOf(`id="feature-${featureId}"`);
    const part = html.slice(at);
    const start = part.indexOf('<dl class="ob-facts"');
    if (start < 0) return '';
    return part.slice(start, part.indexOf('</dl>', start) + 5);
  };

  it('기본 칸 이름 아래 칩을 싣고 칩이 없는 칸은 뺀다', () => {
    const facts = factsOf(render(withMapAndFacts()), 'build');
    expect(facts).toContain('data-column="tools"');
    expect(facts).toContain('data-column="outputs"');
    expect(facts).not.toContain('data-column="code"');
    expect(facts).toContain('data-side-only="developer">MCP 도구</span>');
    expect(facts).toContain('data-side-only="nontech">부르는 도구</span>');
  });

  it('근거가 있는 칩은 근거로 잇고 확인 안 된 칩에는 확인 안 됨을 붙인다', () => {
    const facts = factsOf(render(withMapAndFacts()), 'build');
    expect(facts).toContain('<a href="#ev-readme" title="README.md">ges_build</a>');
    expect(facts).toContain(
      '<li class="ob-fact">빌드 기록<span class="ob-unverified">확인 안 됨</span></li>',
    );
  });

  it('칩 표와 지도는 비개발자 쪽에서도 숨기지 않는다', () => {
    const ir = withMapAndFacts();
    ir.reader = 'nontech';
    const html = render(ir);
    expect(html).toMatch(/<section id="map" class="tour-section"[^>]*>/);
    expect(html.match(/<section id="map"[^>]*>/)![0]).not.toContain('data-side-only');
    expect(factsOf(html, 'build')).toMatch(/^<dl class="ob-facts" data-facts aria-label/);
  });

  it('칩 표가 없는 기능에는 표를 그리지 않는다', () => {
    expect(factsOf(render(withMapAndFacts()), 'deploy')).toBe('');
  });

  it('repo.kind가 없으면 generic 칸 이름으로 그린다', () => {
    const ir = withMapAndFacts();
    delete ir.repo.kind;
    ir.features[0]!.facts!.rows = [{ column: 'parts', chips: [chip('빌더')] }];
    expect(factsOf(render(ir), 'build')).toContain('data-side-only="developer">구성 요소</span>');
  });

  it('칸 이름을 글자 하나로 주면 두 쪽에 같은 이름을 싣고 columns 순서를 따른다', () => {
    const ir = withMapAndFacts();
    ir.features[0]!.facts = {
      columns: [
        { key: 'skill', label: '스킬' },
        { key: 'store', label: copy('저장소', '남는 기록') },
      ],
      rows: [
        { column: 'store', chips: [chip('.data/db')] },
        { column: 'skill', chips: [chip('/build')] },
      ],
    };
    const facts = factsOf(render(ir), 'build');
    expect(facts).toContain('data-side-only="developer">스킬</span>');
    expect(facts).toContain('data-side-only="nontech">스킬</span>');
    expect(facts).toContain('data-side-only="nontech">남는 기록</span>');
    expect(facts.indexOf('data-column="skill"')).toBeLessThan(facts.indexOf('data-column="store"'));
  });
});

describe('사이드바의 확인 안 된 수', () => {
  const unverifiedCount = (html: string): number =>
    Number(html.match(/확인 안 된 설명<\/dt>\s*<dd>(\d+)</)![1]);

  it('지도 묶음과 칩의 verified: false를 같이 센다', () => {
    // 짐작한 묶음 하나와 빌드 기록 칩 하나
    expect(unverifiedCount(render(withMapAndFacts()))).toBe(2);
  });

  it('화면에 붙은 확인 안 됨 표시 수와 같다', () => {
    const ir = withMapAndFacts();
    ir.questions.why.verified = false;
    ir.features[0]!.facts!.rows[0]!.chips.push(chip('추측한 도구', [], false));
    const html = render(ir);
    expect(unverifiedCount(html)).toBe(4);
    expect(html.match(/class="ob-unverified"/g)).toHaveLength(4);
  });

  it('지도와 칩 표가 다 확인됐으면 0이다', () => {
    const ir = withMapAndFacts();
    ir.map!.groups[1]!.verified = true;
    ir.map!.groups[1]!.evidence = ['readme'];
    ir.features[0]!.facts!.rows[1]!.chips[0]!.verified = true;
    expect(unverifiedCount(render(ir))).toBe(0);
  });
});

describe('지도와 칩 표 lint 경고', () => {
  const lint = (ir: OnboardingInput) => lintOnboarding(onboardingSchema.parse(ir));
  const ofCode = (ir: OnboardingInput, code: string) =>
    lint(ir)
      .filter((i) => i.code === code)
      .map((i) => ({ path: i.path, severity: i.severity }));

  describe('MAP_FACTS_VERIFIED_WITHOUT_EVIDENCE', () => {
    const code = 'MAP_FACTS_VERIFIED_WITHOUT_EVIDENCE';

    it('근거 없이 확인했다고 적은 칩을 경고한다', () => {
      const ir = withMapAndFacts();
      ir.features[0]!.facts!.rows[0]!.chips.push(chip('ges_deploy'));
      expect(ofCode(ir, code)).toEqual([
        { path: 'features.0.facts.rows.0.chips.1.verified', severity: 'warning' },
      ]);
    });

    it('근거 없이 확인했다고 적은 묶음을 경고한다', () => {
      const ir = withMapAndFacts();
      ir.map!.groups[0]!.evidence = [];
      expect(ofCode(ir, code)).toEqual([{ path: 'map.groups.0.verified', severity: 'warning' }]);
    });

    it('근거가 있거나 확인 안 됨으로 둔 칩과 묶음은 경고하지 않는다', () => {
      // ges_build는 근거가 있고 빌드 기록 칩과 짐작한 묶음은 근거 없이 verified: false다
      expect(ofCode(withMapAndFacts(), code)).toEqual([]);
    });

    it('경고만 내고 렌더는 막지 않는다', () => {
      const ir = withMapAndFacts();
      ir.map!.groups[0]!.evidence = [];
      expect(onboardingErrors(lint(ir))).toEqual([]);
    });
  });

  describe('MAP_FEATURE_IN_MANY_GROUPS', () => {
    const code = 'MAP_FEATURE_IN_MANY_GROUPS';

    it('두 번째 묶음부터 그 기능 자리를 경고한다', () => {
      // deploy가 만들기와 짐작한 묶음에 다 들어 있다
      expect(ofCode(withMapAndFacts(), code)).toEqual([
        { path: 'map.groups.1.features.0', severity: 'warning' },
      ]);
    });

    it('세 묶음에 들면 첫 묶음을 빼고 두 번 경고한다', () => {
      const ir = withMapAndFacts();
      ir.map!.groups.push({ ...structuredClone(ir.map!.groups[1]!), id: 'again', name: '또' });
      expect(ofCode(ir, code).map((i) => i.path)).toEqual([
        'map.groups.1.features.0',
        'map.groups.2.features.0',
      ]);
    });

    it('기능마다 한 묶음에만 들면 경고하지 않는다', () => {
      const ir = withMapAndFacts();
      ir.map!.groups[0]!.features = ['build'];
      expect(ofCode(ir, code)).toEqual([]);
    });

    it('어느 묶음에도 안 든 기능은 경고하지 않는다', () => {
      const ir = withMapAndFacts();
      ir.map!.groups = [ir.map!.groups[1]!];
      // build는 이제 어느 묶음에도 없다
      expect(ofCode(ir, code)).toEqual([]);
    });

    it('한 묶음 안에서 같은 기능을 두 번 적은 건 여러 묶음이 아니라 경고하지 않는다', () => {
      const ir = withMapAndFacts();
      ir.map!.groups = [{ ...ir.map!.groups[0]!, features: ['build', 'build'] }];
      expect(ofCode(ir, code)).toEqual([]);
    });
  });

  it('guide 예시는 두 경고에 걸리지 않는다', () => {
    const codes = lintOnboarding(onboardingSchema.parse(onboardingGuide().example)).map(
      (i) => i.code,
    );
    expect(codes).not.toContain('MAP_FACTS_VERIFIED_WITHOUT_EVIDENCE');
    expect(codes).not.toContain('MAP_FEATURE_IN_MANY_GROUPS');
  });
});
