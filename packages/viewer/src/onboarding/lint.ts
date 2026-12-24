import { CATALOG } from '#design-system/visual/catalog.js';
import { lintIsoScene } from '#design-system/visual/iso-scene/index.js';
import type { Diagram } from '../digest/diagram-schema.js';
import { lintSteps } from '../digest/lens-steps.js';
import { idDupes, sequenceShapeChecks, stepperShapeChecks } from '../digest/lens-widgets.js';
import { checkDiagramShape } from '../digest/lint-extension.js';
import type { DigestIssue } from '../digest/lint.js';
import { sequenceElementIds } from '../digest/render-widgets-graph.js';
import { stepperElementIds } from '../digest/render-widgets-flow.js';
import { onboardingIsoScene, type IsoSceneVisualData } from './iso.js';
import {
  FEATURE_STAGES,
  QUESTION_KEYS,
  VISUAL_DATA_SCHEMAS,
  type Copy,
  type Explanation,
  type Onboarding,
  type OnboardingVisual,
  type Stage,
  type VisualCatalogId,
} from './schema.js';

export type OnboardingIssue = DigestIssue;

/** 디지스트 도식 kind와 카탈로그 id가 다른 자리 */
const DIAGRAM_KIND: Partial<Record<VisualCatalogId, Diagram['kind']>> = {
  flow: 'flow',
  cycle: 'cycle',
  hub: 'hub',
  tree: 'tree',
  timeline: 'timeline',
  'stat-card': 'stat',
  'compare-columns': 'compare',
};

const CATALOG_IDS = new Set(CATALOG.map((c) => c.id));

const isVisualId = (id: string): id is VisualCatalogId => Object.hasOwn(VISUAL_DATA_SCHEMAS, id);

/** IR을 그대로 받아 카탈로그 id별 데이터로 좁힌다. lint를 통과한 IR만 넘기므로 실패하면 null이다 */
export function parseVisual(v: { catalogId: string; data?: unknown }): OnboardingVisual | null {
  if (!isVisualId(v.catalogId)) return null;
  const parsed = VISUAL_DATA_SCHEMAS[v.catalogId].safeParse(v.data);
  return parsed.success
    ? ({ catalogId: v.catalogId, data: parsed.data } as OnboardingVisual)
    : null;
}

// 윈도 드라이브(C:\)나 홈(~), 루트(/), file: 주소, 환경 변수($HOME, %USERPROFILE%)로 시작하면
// 레포 밖을 가리키거나 내 컴퓨터 경로가 화면에 실린다
const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|~|\/|\\\\|file:|\$|%)/i;
const escapesRepo = (p: string): boolean =>
  p.split(/[\\/]+/).reduce((depth, seg) => {
    if (depth < 0 || seg === '' || seg === '.') return depth;
    return seg === '..' ? depth - 1 : depth + 1;
  }, 0) < 0;
const pointsOutside = (p: string): boolean => {
  const s = p.trim();
  return ABSOLUTE_PATH.test(s) || escapesRepo(s);
};

// 파일 경로처럼 보이는 조각: 슬래시가 들었거나 확장자가 붙었다
const PATHISH =
  /^[`'"(]*[\w@.-]*(?:\/[\w@.-]+)+\/?[`'")]*$|^[`'"(]*[\w@-]+\.[A-Za-z0-9]{1,5}[`'")]*$/;

/** 설명이 파일 이름만 늘어놓았는지. 쉼표나 줄바꿈으로 나눈 조각이 둘 이상이고 전부 경로처럼 보이면 그렇다 */
export function isFileListOnly(text: string): boolean {
  const parts = text
    .split(/[\n,;]+|\s+(?:와|과|그리고|and)\s+/)
    .map((p) =>
      p
        .trim()
        .replace(/^[-*•]\s*/, '')
        .replace(/[.。]$/, ''),
    )
    .filter(Boolean);
  return parts.length >= 2 && parts.every((p) => PATHISH.test(p));
}

/** 한 문장에 식별자(백틱 조각, 경로)가 이만큼 몰리면 읽는 사람이 놓친다 */
export const IDENTIFIER_LIMIT = 5;

/**
 * head나 body 한 칸 전체에 식별자가 이만큼 모여도 알린다. 문장 기준보다 커야 한 문장 검사와 겹치지 않아서
 * 문장마다는 4개 이하로 흩어 쓴 경우만 이 값에 걸린다
 */
export const IDENTIFIER_PARAGRAPH_LIMIT = 6;

const BACKTICK_SPAN = /`[^`\n]*`/g;
// 백틱 밖의 경로. 슬래시로 이은 조각은 마지막에 확장자가 붙으면 센다. 슬래시 없는 이름(constants.ts)은 알려진 확장자일 때만 센다.
// Node.js나 e.g 같은 말과 and/or 같은 슬래시 말이 걸리지 않도록 js는 슬래시 없이는 안 센다
const FILE_EXT = '(?:tsx?|jsx|mjs|cjs|json|mdx?|db|sh|ya?ml|toml|css|html|py|go|rs|sql|env)';
const BARE_PATH = new RegExp(
  `(?<![\\w@./-])(?:(?:[\\w@.-]+/)+[\\w@-]+(?:\\.[\\w-]+)*\\.[A-Za-z0-9]{1,5}|[\\w@-]+(?:\\.[\\w-]+)*\\.${FILE_EXT})(?![\\w/])`,
  'g',
);

/** 백틱 안의 마침표나 물음표로 문장이 잘리지 않도록 백틱 조각은 한 덩어리로 두고 나눈다. 경로나 버전 안의 마침표는 뒤에 공백이 없어 안 잘린다 */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let last = 0;
  const cut = /`[^`\n]*`|[.?!。]+(?=\s|$)|\n+/g;
  for (const m of text.matchAll(cut)) {
    if (m[0].startsWith('`')) continue;
    out.push(text.slice(last, m.index + m[0].length));
    last = m.index + m[0].length;
  }
  out.push(text.slice(last));
  return out.map((x) => x.trim()).filter(Boolean);
}

/** 문장 하나에 든 식별자 수. 백틱 조각과 백틱 밖 경로를 센다 */
export function countIdentifiers(sentence: string): number {
  const ticks = sentence.match(BACKTICK_SPAN)?.length ?? 0;
  const bare = sentence.replace(BACKTICK_SPAN, ' ').match(BARE_PATH)?.length ?? 0;
  return ticks + bare;
}

const sameWords = (a: string, b: string): boolean =>
  a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

/** 장면 lint가 쓰는 이름을 온보딩 IR 자리로 옮긴다. 장면의 links는 IR의 edges와 순서가 같다 */
const ISO_PATH = /^(nodes|links)\[(\d+)\](?:\.(\w+))?$/;
const ISO_CODE = {
  overlap: 'ISO_SCENE_OVERLAP',
  'label-overlap': 'ISO_SCENE_LABEL_OVERLAP',
  'badge-overlap': 'ISO_SCENE_BADGE_OVERLAP',
  'packet-overlap': 'ISO_SCENE_PACKET_OVERLAP',
} as const;
const isIsoCode = (c: string): c is keyof typeof ISO_CODE => Object.hasOwn(ISO_CODE, c);

/**
 * 좌표를 입체 칸으로 반올림하면 노드 그래프에서는 떨어져 있던 노드가 바닥에서 겹치거나 라벨이 다른 라벨이나 배지, 패킷을 가릴 수 있다.
 * 그 검사만 장면 lint에서 가져온다. 없는 id와 단계 범위는 위의 노드 그래프 검사가 이미 본다
 */
function isoSceneChecks(d: IsoSceneVisualData, dp: string, issues: OnboardingIssue[]): void {
  for (const i of lintIsoScene(onboardingIsoScene(d))) {
    if (!isIsoCode(i.code)) continue;
    const m = ISO_PATH.exec(i.path);
    const path = m
      ? `${dp}.${m[1] === 'links' ? 'edges' : 'nodes'}.${m[2]!}${m[3] && m[3] !== 'at' ? `.${m[3]}` : ''}`
      : dp;
    issues.push({ path, severity: i.severity, code: ISO_CODE[i.code], message: i.message });
  }
}

/**
 * 온보딩 IR을 본다. error가 하나라도 있으면 render가 막힌다.
 * stepper와 sequence의 모양 규칙은 렌즈와 같은 함수를 써서 두 화면이 같은 그림을 같은 기준으로 받는다
 */
export function lintOnboarding(ir: Onboarding): OnboardingIssue[] {
  const issues: OnboardingIssue[] = [];
  const err = (path: string, code: string, message: string) =>
    issues.push({ path, severity: 'error', code, message });
  const warn = (path: string, code: string, message: string) =>
    issues.push({ path, severity: 'warning', code, message });

  const evidenceIds = new Set<string>();
  ir.evidence.forEach((e, k) => {
    if (evidenceIds.has(e.id))
      err(`evidence.${k}.id`, 'EVIDENCE_ID_DUPLICATE', `근거 id ${e.id}가 두 번 나온다`);
    evidenceIds.add(e.id);
    if (!pointsOutside(e.location)) return;
    // 커밋과 PR 근거는 sha나 번호, 주소라 경로 규칙을 오류로 걸지 않고 내 컴퓨터 경로가 실릴 때만 알린다
    if (e.kind === 'doc' || e.kind === 'code')
      err(
        `evidence.${k}.location`,
        'EVIDENCE_PATH_OUTSIDE',
        `${e.location}는 레포 밖이거나 절대 경로다. 레포 루트 기준 상대 경로로 적는다`,
      );
    else if (ABSOLUTE_PATH.test(e.location.trim()))
      warn(
        `evidence.${k}.location`,
        'EVIDENCE_PATH_OUTSIDE',
        `${e.location}에 내 컴퓨터의 절대 경로가 들어 있다. 커밋 sha나 PR 번호, 주소로 적는다`,
      );
  });

  const commandNames = new Set<string>();
  ir.commands.forEach((c, k) => {
    if (commandNames.has(c.name))
      err(`commands.${k}.name`, 'COMMAND_DUPLICATE', `명령 ${c.name}가 두 번 나온다`);
    commandNames.add(c.name);
    if (!c.plain?.trim() || sameWords(c.plain, c.name)) {
      err(
        `commands.${k}.plain`,
        'COMMAND_PLAIN_MISSING',
        `명령 ${c.name}에 비개발자가 읽을 쉬운 말이 없다. 이 명령이 무엇을 해 주는지 한 줄로 적는다`,
      );
    }
  });

  const copy = (c: Copy, path: string) => {
    if (sameWords(c.developer, c.nontech)) {
      warn(path, 'COPY_SAME', '개발자 말과 비개발자 말이 같다. 비개발자 쪽은 용어 없이 다시 쓴다');
    }
    for (const side of ['developer', 'nontech'] as const) {
      if (isFileListOnly(c[side])) {
        warn(
          `${path}.${side}`,
          'FILE_LIST_ONLY',
          '파일 이름만 늘어놓았다. 그 파일들이 무슨 일을 하는지 문장으로 쓴다',
        );
      }
    }
  };

  // 설명과 달리 칩과 묶음은 이름표라 근거가 비어도 화면은 그대로 그린다. 그래서 오류가 아니라 경고다
  const unbacked = (path: string, what: string) =>
    warn(
      path,
      'MAP_FACTS_VERIFIED_WITHOUT_EVIDENCE',
      `확인했다고 적은 ${what}에 근거가 없다. 그 이름을 정의하는 코드나 문서를 evidence에 달거나 verified: false로 둔다`,
    );

  const refs = (ids: readonly string[], path: string) =>
    ids.forEach((id, j) => {
      if (!evidenceIds.has(id))
        err(`${path}.${j}`, 'EVIDENCE_REF_UNKNOWN', `근거 ${id}가 evidence에 없다`);
    });

  const identifiers = (c: Copy, path: string) => {
    for (const side of ['developer', 'nontech'] as const) {
      let total = 0;
      let sentenceWarned = false;
      splitSentences(c[side]).forEach((sentence, n) => {
        const count = countIdentifiers(sentence);
        total += count;
        if (count >= IDENTIFIER_LIMIT) {
          sentenceWarned = true;
          warn(
            `${path}.${side}.sentences.${n}`,
            'IDENTIFIER_LIST',
            `한 문장에 식별자가 ${count}개 들어 있다. 이름을 늘어놓지 말고 하나나 둘만 남기고 나머지는 하는 일로 푼다: ${sentence.slice(0, 40)}${sentence.length > 40 ? '…' : ''}`,
          );
        }
      });
      // 고칠 방법이 같아서 코드는 같이 쓰고 path 끝에 문장 번호가 없는 것으로 문단 경고를 가른다
      if (!sentenceWarned && total >= IDENTIFIER_PARAGRAPH_LIMIT) {
        warn(
          `${path}.${side}`,
          'IDENTIFIER_LIST',
          `이 칸 전체에 식별자가 ${total}개 들어 있다. 이름은 칩 표로 옮기고 문장은 그 부품들이 하는 일로 푼다`,
        );
      }
    }
  };

  const explanation = (
    x: Explanation,
    path: string,
    needsVisual: string | null,
    stage?: Stage['kind'],
  ) => {
    copy(x.head, `${path}.head`);
    copy(x.body, `${path}.body`);
    identifiers(x.head, `${path}.head`);
    identifiers(x.body, `${path}.body`);
    refs(x.evidence, `${path}.evidence`);
    if (x.verified && x.evidence.length === 0) {
      err(
        `${path}.verified`,
        'VERIFIED_WITHOUT_EVIDENCE',
        '확인했다고 적었는데 근거가 없다. 확인한 문서나 커밋, PR, 코드를 evidence에 단다',
      );
    }
    if (!x.verified) {
      warn(
        `${path}.verified`,
        'EXPLANATION_UNVERIFIED',
        '근거를 확인하지 않은 설명이다. 화면에 "확인 안 됨"이 붙는다',
      );
    }
    if (x.visual) visual(x.visual, `${path}.visual`, x.evidence.length > 0);
    else if (needsVisual) err(`${path}.visual`, needsVisual, '이 설명에는 그림이 있어야 한다');
    else if (stage === 'example' || stage === 'why') {
      warn(
        `${path}.visual`,
        'FEATURE_VISUAL_MISSING',
        stage === 'example'
          ? '예시 단계에 그림이 없다. 값이 단계마다 바뀌는 모습을 stepper로 보인다'
          : '설계 이유 단계에 그림이 없다. 고른 방식과 버린 방식은 compare-columns, 숫자 하나가 이유면 stat-card, 문서 한 구절이면 source-cite로 보인다',
      );
    }
    if (stage === 'example' && x.visual && x.visual.catalogId !== 'stepper') {
      warn(
        `${path}.visual.catalogId`,
        'FEATURE_VISUAL_MISSING',
        `예시 단계는 stepper로 값이 바뀌는 모습을 보인다. 지금은 ${x.visual.catalogId}다`,
      );
    }
  };

  const visual = (v: { catalogId: string; data?: unknown }, vp: string, hasEvidence: boolean) => {
    if (!CATALOG_IDS.has(v.catalogId)) {
      err(
        `${vp}.catalogId`,
        'VISUAL_CATALOG_UNKNOWN',
        `${v.catalogId}는 시각화 카탈로그에 없는 id다`,
      );
      return;
    }
    if (!isVisualId(v.catalogId)) {
      err(
        `${vp}.catalogId`,
        'VISUAL_UNSUPPORTED',
        `${v.catalogId}는 온보딩 화면이 그리지 않는다. guide가 알려 주는 id 중에서 고른다`,
      );
      return;
    }
    const parsed = VISUAL_DATA_SCHEMAS[v.catalogId].safeParse(v.data);
    if (!parsed.success) {
      for (const e of parsed.error.issues) {
        err([`${vp}.data`, ...e.path].join('.'), 'VISUAL_DATA_INVALID', e.message);
      }
      return;
    }
    const fig = { catalogId: v.catalogId, data: parsed.data } as OnboardingVisual;
    shape(fig, `${vp}.data`, hasEvidence);
  };

  const shape = (fig: OnboardingVisual, dp: string, hasEvidence: boolean) => {
    const kind = DIAGRAM_KIND[fig.catalogId];
    if (kind) {
      const found: OnboardingIssue[] = [];
      checkDiagramShape({ kind, ...fig.data } as Diagram, dp, found);
      // 온보딩은 근거를 그림이 아니라 설명에 단다. 설명에 근거가 있으면 수치 출처 경고는 이미 풀렸다
      issues.push(...found.filter((i) => !(hasEvidence && i.code === 'DIAGRAM_STAT_NO_CITE')));
      return;
    }
    if (fig.catalogId === 'stepper') {
      stepperShapeChecks(fig.data, dp, err);
      if (fig.data.steps)
        lintSteps(fig.data.steps, stepperElementIds(fig.data), `${dp}.steps`, issues);
    } else if (fig.catalogId === 'sequence') {
      sequenceShapeChecks(fig.data, dp, err);
      if (fig.data.steps)
        lintSteps(fig.data.steps, sequenceElementIds(fig.data), `${dp}.steps`, issues);
    } else if (fig.catalogId === 'node-graph' || fig.catalogId === 'iso-scene') {
      const d = fig.data;
      idDupes(
        err,
        d.nodes.map((n) => n.id),
        `${dp}.nodes`,
      );
      const ids = new Set(d.nodes.map((n) => n.id));
      d.edges.forEach((e, k) => {
        if (!ids.has(e.from) || !ids.has(e.to)) {
          err(
            `${dp}.edges.${k}`,
            'NODE_GRAPH_EDGE_UNKNOWN',
            `연결 ${e.from}→${e.to}의 점이 nodes에 없다`,
          );
        }
      });
      d.nodes.forEach((n, k) => {
        if (n.group >= d.groups.length) {
          err(
            `${dp}.nodes.${k}.group`,
            'NODE_GRAPH_GROUP_UNKNOWN',
            `묶음 번호 ${n.group}가 groups에 없다`,
          );
        }
      });
      // at은 몇 번째 단계에 나타날지다. steps보다 크면 끝까지 안 나타난다
      const stepCount = d.steps?.length ?? 0;
      const atOver = (kind: 'nodes' | 'edges', list: ReadonlyArray<{ at?: number }>) =>
        list.forEach((x, k) => {
          if (x.at !== undefined && x.at > stepCount) {
            err(
              `${dp}.${kind}.${k}.at`,
              'NODE_GRAPH_STEP_UNKNOWN',
              `at(${x.at})이 steps 수(${stepCount})보다 크다`,
            );
          }
        });
      atOver('nodes', d.nodes);
      atOver('edges', d.edges);
      d.focus?.forEach((f, k) => {
        if (!ids.has(f))
          err(`${dp}.focus.${k}`, 'NODE_GRAPH_FOCUS_UNKNOWN', `강조할 노드 ${f}가 nodes에 없다`);
      });
      if (fig.catalogId === 'iso-scene') isoSceneChecks(fig.data, dp, issues);
    } else if (fig.catalogId === 'bar-horizontal') {
      const labels = new Set(fig.data.items.map((it) => it.label));
      fig.data.focus?.forEach((f, k) => {
        if (!labels.has(f))
          err(`${dp}.focus.${k}`, 'BAR_FOCUS_UNKNOWN', `강조할 막대 ${f}가 items에 없다`);
      });
      fig.data.items.forEach((it, k) => {
        if (it.value > fig.data.max) {
          err(
            `${dp}.items.${k}.value`,
            'BAR_VALUE_OVER_MAX',
            `${it.label} 값이 max(${fig.data.max})보다 크다`,
          );
        }
      });
    }
  };

  for (const key of QUESTION_KEYS) {
    // 시작 장면은 entries 표가 그림 자리를 맡아서 그림을 따로 요구하지 않는다
    explanation(
      ir.questions[key],
      `questions.${key}`,
      key === 'start' ? null : 'QUESTION_VISUAL_MISSING',
    );
  }
  ir.questions.start.entries.forEach((en, k) => {
    const ep = `questions.start.entries.${k}`;
    copy(en.task, `${ep}.task`);
    refs(en.evidence, `${ep}.evidence`);
    if (pointsOutside(en.place)) {
      err(
        `${ep}.place`,
        'EVIDENCE_PATH_OUTSIDE',
        `${en.place}는 레포 밖이거나 절대 경로다. 레포 루트 기준 상대 경로로 적는다`,
      );
    }
    if (en.command && !commandNames.has(en.command)) {
      err(`${ep}.command`, 'COMMAND_REF_UNKNOWN', `명령 ${en.command}가 commands에 없다`);
    }
  });

  const featureIds = new Set<string>();
  ir.features.forEach((f, i) => {
    const fp = `features.${i}`;
    if (featureIds.has(f.id))
      err(`${fp}.id`, 'FEATURE_ID_DUPLICATE', `기능 id ${f.id}가 두 번 나온다`);
    featureIds.add(f.id);
    copy(f.summary, `${fp}.summary`);
    f.commands.forEach((name, j) => {
      if (!commandNames.has(name))
        err(`${fp}.commands.${j}`, 'COMMAND_REF_UNKNOWN', `명령 ${name}가 commands에 없다`);
    });
    const kinds = f.stages.map((s) => s.kind);
    const missing = FEATURE_STAGES.filter((k) => !kinds.includes(k));
    if (missing.length > 0) {
      err(
        `${fp}.stages`,
        'FEATURE_STAGE_MISSING',
        `${f.name} 기능에 ${missing.join(', ')} 단계가 없다`,
      );
    } else if (
      kinds.length !== FEATURE_STAGES.length ||
      kinds.some((k, j) => k !== FEATURE_STAGES[j])
    ) {
      err(
        `${fp}.stages`,
        'FEATURE_STAGE_ORDER',
        `기능 단계는 ${FEATURE_STAGES.join(' → ')} 순서로 하나씩 둔다. 지금은 ${kinds.join(' → ')}다`,
      );
    }
    f.stages.forEach((s, j) =>
      explanation(
        s,
        `${fp}.stages.${j}`,
        s.kind === 'flow' ? 'FEATURE_FLOW_VISUAL_MISSING' : null,
        s.kind,
      ),
    );
    f.facts?.rows.forEach((r, j) =>
      r.chips.forEach((chip, k) => {
        if (chip.verified && chip.evidence.length === 0)
          unbacked(`${fp}.facts.rows.${j}.chips.${k}.verified`, `칩 ${chip.text}`);
      }),
    );
  });

  // 기능 하나가 묶음 여럿에 들면 지도에서 어느 일에 속하는지 갈린다. 묶음에 안 든 기능은 지도 밖이라 보지 않는다
  const firstGroup = new Map<string, string>();
  ir.map?.groups.forEach((g, i) => {
    const gp = `map.groups.${i}`;
    if (g.verified && g.evidence.length === 0) unbacked(`${gp}.verified`, `묶음 ${g.name}`);
    new Set(g.features).forEach((id) => {
      const first = firstGroup.get(id);
      if (first === undefined) {
        firstGroup.set(id, g.name);
        return;
      }
      warn(
        `${gp}.features.${g.features.indexOf(id)}`,
        'MAP_FEATURE_IN_MANY_GROUPS',
        `기능 ${id}가 묶음 ${first}에도 들어 있다. 기능 하나는 한 묶음에만 둔다`,
      );
    });
  });

  return issues;
}

export const onboardingErrors = (issues: readonly OnboardingIssue[]): OnboardingIssue[] =>
  issues.filter((i) => i.severity === 'error');
