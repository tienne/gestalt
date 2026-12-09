/**
 * 아키텍처 산출물(본인용 HTML, 저장 IR, 공유본, delta)에 실을 IR 필드에서 비밀값을 가린다.
 * 글자 한 덩어리를 가리는 규칙은 utils/secret-mask.ts에 있고 여기서는 필드를 돌며 그 함수를 부른다.
 */

import type { SecretMaskedWarning, ValidatedIr } from './validator.js';
import type {
  ArchitectureEdge,
  ArchitectureFlow,
  ArchitectureIr,
  ArchitectureNode,
  ArchitectureProjection,
  DocInfo,
  Evidence,
  UnresolvedQuestion,
} from './types.js';
import { SECRET_MASK, maskSecrets } from '#core/utils/secret-mask.js';

export { SECRET_MASK, maskSecrets, type MaskResult } from '#core/utils/secret-mask.js';

/** 가린 자리 하나. 위치만 담고 값이나 값의 일부는 담지 않는다 */
export interface SecretHit {
  nodeId?: string;
  edgeId?: string;
  flowId?: string;
  projectionId?: string;
  questionId?: string;
  stageId?: string;
  groupId?: string;
  repoId?: string;
  /** 그 대상 안의 필드 경로. 예: `description`, `evidence[0].excerpt`, `steps[s1].label` */
  field: string;
}

type Owner = Omit<SecretHit, 'field'>;

class IrMasker {
  readonly hits: SecretHit[] = [];

  text(value: string, owner: Owner, field: string): string {
    const r = maskSecrets(value);
    if (r.masked > 0) this.hits.push({ ...owner, field });
    return r.text;
  }

  opt<K extends string>(
    key: K,
    value: string | undefined,
    owner: Owner,
    field = key as string,
  ): Partial<Record<K, string>> {
    return value === undefined
      ? {}
      : ({ [key]: this.text(value, owner, field) } as Partial<Record<K, string>>);
  }

  evidence(list: Evidence[], owner: Owner, prefix = ''): Evidence[] {
    return list.map((ev, i) => ({
      ...ev,
      // code 근거 위치는 `<repo>:<경로>:<줄>`이라 비밀값이 없고 가리면 코드로 못 간다.
      // 공유본은 private과 live 근거의 위치를 지운 뒤에 오므로 위치가 없을 수 있다
      ...(ev.type === 'code'
        ? {}
        : this.opt('location', ev.location, owner, `${prefix}evidence[${i}].location`)),
      ...this.opt('excerpt', ev.excerpt, owner, `${prefix}evidence[${i}].excerpt`),
      ...this.opt('command', ev.command, owner, `${prefix}evidence[${i}].command`),
    }));
  }

  node(n: ArchitectureNode): ArchitectureNode {
    const o: Owner = { nodeId: n.id };
    return {
      ...n,
      label: this.text(n.label, o, 'label'),
      ...this.opt('displayName', n.displayName, o),
      ...this.opt('description', n.description, o),
      ...this.opt('summary', n.summary, o),
      evidence: this.evidence(n.evidence, o),
      ...(n.columns !== undefined
        ? {
            columns: n.columns.map((c, i) => ({
              ...c,
              name: this.text(c.name, o, `columns[${i}].name`),
              ...this.opt('type', c.type, o, `columns[${i}].type`),
              ...(c.evidence !== undefined
                ? { evidence: this.evidence(c.evidence, o, `columns[${i}].`) }
                : {}),
            })),
          }
        : {}),
      ...(n.doc !== undefined ? { doc: this.doc(n.doc, o) } : {}),
    };
  }

  doc(d: DocInfo, o: Owner): DocInfo {
    return {
      ...d,
      ...(d.sections !== undefined
        ? { sections: d.sections.map((s, i) => this.text(s, o, `doc.sections[${i}]`)) }
        : {}),
      ...(d.keywords !== undefined
        ? { keywords: d.keywords.map((s, i) => this.text(s, o, `doc.keywords[${i}]`)) }
        : {}),
      ...(d.gaps !== undefined
        ? {
            gaps: d.gaps.map((g, i) => ({
              ...g,
              ...this.opt('text', g.text, o, `doc.gaps[${i}].text`),
            })),
          }
        : {}),
    };
  }

  edge(e: ArchitectureEdge): ArchitectureEdge {
    return { ...e, evidence: this.evidence(e.evidence, { edgeId: e.id }) };
  }

  flow(f: ArchitectureFlow): ArchitectureFlow {
    const o: Owner = { flowId: f.id };
    return {
      ...f,
      title: this.text(f.title, o, 'title'),
      ...this.opt('description', f.description, o),
      ...(f.stateLabels !== undefined
        ? {
            stateLabels: Object.fromEntries(
              Object.entries(f.stateLabels).map(([k, v]) => [
                k,
                this.text(v, o, `stateLabels.${k}`),
              ]),
            ),
          }
        : {}),
      actors: f.actors.map((a) => ({
        ...a,
        label: this.text(a.label, o, `actors[${a.id}].label`),
      })),
      steps: f.steps.map((st) => ({
        ...st,
        label: this.text(st.label, o, `steps[${st.id}].label`),
        ...this.opt('description', st.description, o, `steps[${st.id}].description`),
        evidence: this.evidence(st.evidence, o, `steps[${st.id}].`),
      })),
      transitions: f.transitions.map((t) => ({
        ...t,
        ...this.opt('trigger', t.trigger, o, `transitions[${t.id}].trigger`),
        ...this.opt('condition', t.condition, o, `transitions[${t.id}].condition`),
        ...this.opt('label', t.label, o, `transitions[${t.id}].label`),
        evidence: this.evidence(t.evidence, o, `transitions[${t.id}].`),
      })),
    };
  }

  projection(p: ArchitectureProjection): ArchitectureProjection {
    const o: Owner = { projectionId: p.id };
    return {
      ...p,
      title: this.text(p.title, o, 'title'),
      question: this.text(p.question, o, 'question'),
      messages: p.messages.map((m) => ({
        ...m,
        label: this.text(m.label, o, `messages[${m.id}].label`),
        ...this.opt('branch', m.branch, o, `messages[${m.id}].branch`),
        evidence: this.evidence(m.evidence, o, `messages[${m.id}].`),
      })),
      ...(p.blocks !== undefined
        ? {
            blocks: p.blocks.map((b) => ({
              ...b,
              label: this.text(b.label, o, `blocks[${b.id}].label`),
            })),
          }
        : {}),
      ...(p.sides !== undefined
        ? {
            sides: p.sides.map((s) => ({
              ...s,
              label: this.text(s.label, o, `sides[${s.id}].label`),
            })),
          }
        : {}),
      ...(p.phases !== undefined
        ? {
            phases: p.phases.map((ph) => ({
              ...ph,
              label: this.text(ph.label, o, `phases[${ph.id}].label`),
            })),
          }
        : {}),
    };
  }

  question(q: UnresolvedQuestion): UnresolvedQuestion {
    const o: Owner = { questionId: q.id };
    return {
      ...q,
      question: this.text(q.question, o, 'question'),
      ...this.opt('answer', q.answer, o),
    };
  }
}

/**
 * IR의 LLM 글자 칸 전부에서 비밀값을 가린 사본. 입력은 바꾸지 않는다.
 * 선택 칸이 없는 예전 IR은 그 칸 없이 그대로 지나간다
 */
export function maskIrSecrets(ir: ArchitectureIr): { ir: ArchitectureIr; hits: SecretHit[] } {
  const m = new IrMasker();
  const masked: ArchitectureIr = {
    ...ir,
    repos: ir.repos.map((r) => ({
      ...r,
      ...m.opt('remote', r.remote, { repoId: r.id }),
    })),
    nodes: ir.nodes.map((n) => m.node(n)),
    edges: ir.edges.map((e) => m.edge(e)),
    unresolved: ir.unresolved.map((q) => m.question(q)),
    sourcesUsed: ir.sourcesUsed.map((s, i) => ({
      ...s,
      identifier: m.text(s.identifier, {}, `sourcesUsed[${i}].identifier`),
    })),
    ...m.opt('summary', ir.summary, {}),
    ...m.opt('note', ir.note, {}),
    ...(ir.flows !== undefined ? { flows: ir.flows.map((f) => m.flow(f)) } : {}),
    ...(ir.projections !== undefined
      ? { projections: ir.projections.map((p) => m.projection(p)) }
      : {}),
    ...(ir.stages !== undefined
      ? {
          stages: ir.stages.map((s) => ({
            ...s,
            label: m.text(s.label, { stageId: s.id }, 'label'),
          })),
        }
      : {}),
    ...(ir.groups !== undefined
      ? {
          groups: ir.groups.map((g) => ({
            ...g,
            name: m.text(g.name, { groupId: g.id }, 'name'),
          })),
        }
      : {}),
  };
  return { ir: m.hits.length === 0 ? ir : masked, hits: m.hits };
}

/** 그릴 때 만든 자동 질문처럼 IR 밖에 있는 질문 목록을 같은 규칙으로 가린다 */
export function maskQuestionSecrets(questions: UnresolvedQuestion[]): {
  questions: UnresolvedQuestion[];
  hits: SecretHit[];
} {
  const m = new IrMasker();
  const out = questions.map((q) => m.question(q));
  return { questions: m.hits.length === 0 ? questions : out, hits: m.hits };
}

const HIT_OWNERS = [
  'nodeId',
  'edgeId',
  'flowId',
  'projectionId',
  'questionId',
  'stageId',
  'groupId',
  'repoId',
] as const;

/** 가린 자리를 SECRET_MASKED 경고로 바꾼다. 같은 자리는 한 번만 싣고 값은 싣지 않는다 */
export function secretMaskedWarnings(hits: readonly SecretHit[]): SecretMaskedWarning[] {
  const seen = new Set<string>();
  const out: SecretMaskedWarning[] = [];
  for (const hit of hits) {
    const owner = HIT_OWNERS.find((k) => hit[k] !== undefined);
    const key = `${owner ?? ''}\u0000${owner ? hit[owner] : ''}\u0000${hit.field}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const where = owner ? `${owner} "${hit[owner]}"의 ${hit.field}` : hit.field;
    out.push({
      code: 'SECRET_MASKED',
      message: `${where}에서 비밀값으로 보이는 글자를 ${SECRET_MASK}로 가렸다. 원본 자료에서도 지우는 게 좋다.`,
      ...(owner ? { [owner]: hit[owner] } : {}),
      field: hit.field,
    });
  }
  return out;
}

/**
 * 검증을 마친 IR과 자동 질문을 가린 사본. 그릴 대상 id 집합은 그대로다.
 * 근거 excerpt를 코드와 대조하는 검증보다 뒤에 불러야 가린 글자 때문에 대조가 어긋나지 않는다
 */
export function maskValidatedIr(v: ValidatedIr): { validated: ValidatedIr; hits: SecretHit[] } {
  const ir = maskIrSecrets(v.ir);
  const questions = maskQuestionSecrets(v.autoUnresolved);
  const hits = [...ir.hits, ...questions.hits];
  if (hits.length === 0) return { validated: v, hits };
  return { validated: { ...v, ir: ir.ir, autoUnresolved: questions.questions }, hits };
}

/** 경고 문구에 label이나 제목이 그대로 들어가는 것이 있어 문구도 같은 규칙으로 가린다 */
export function maskWarningMessages<W extends { message: string }>(warnings: readonly W[]): W[] {
  return warnings.map((w) => {
    const r = maskSecrets(w.message);
    return r.masked === 0 ? w : { ...w, message: r.text };
  });
}

/**
 * 값 안의 글자 칸을 전부 돌며 비밀값을 가린 사본. 입력은 바꾸지 않는다.
 * 투어 데이터처럼 코드 앞부분과 세션 모델 설명, 그림 SVG가 섞인 산출물에 쓴다.
 * 칸 이름을 하나씩 적지 않으므로 칸이 늘어도 빠지지 않는다. 가린 자리는 `stops[2].code` 꼴 경로로 돌려준다
 */
export function maskDeepSecrets<T>(value: T): { value: T; hits: SecretHit[] } {
  const hits: SecretHit[] = [];
  const walk = (v: unknown, path: string): unknown => {
    if (typeof v === 'string') {
      const r = maskSecrets(v);
      if (r.masked > 0) hits.push({ field: path });
      return r.text;
    }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${path}[${i}]`));
    if (v !== null && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x, path === '' ? k : `${path}.${k}`);
      return out;
    }
    return v;
  };
  const masked = walk(value, '') as T;
  return { value: hits.length === 0 ? value : masked, hits };
}
