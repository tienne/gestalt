import { overlapArea } from './geometry.js';
import { layoutScene, together } from './layout.js';
import { footprint, type IsoSceneData, type IsoWhen } from './scene.js';
import { ISO_SHAPE_KINDS } from './shapes.js';

export interface IsoIssue {
  path: string;
  severity: 'error' | 'warning';
  code:
    | 'duplicate-id'
    | 'missing-ref'
    | 'overlap'
    | 'label-overlap'
    | 'unknown-shape'
    | 'step-range';
  message: string;
}

const KIND_NAME = { name: '이름표', tag: '태그', link: '연결 라벨' } as const;

/**
 * 장면 데이터를 그리기 전에 본다. 없는 노드를 가리키는 연결, 같은 id, 바닥에서 겹치는 노드는 오류다.
 * 같은 단계에 함께 보이는 이름표나 태그, 연결 라벨이 겹치거나 단계 번호가 단계 수를 넘으면 경고다.
 * 렌더러와 같은 배치 함수(layoutScene)를 써서 화면과 판정이 어긋나지 않는다.
 */
export function lintIsoScene(d: IsoSceneData): IsoIssue[] {
  const issues: IsoIssue[] = [];
  const seen = new Set<string>();
  d.nodes.forEach((n, i) => {
    if (seen.has(n.id))
      issues.push({
        path: `nodes[${i}].id`,
        severity: 'error',
        code: 'duplicate-id',
        message: `노드 id "${n.id}"가 두 번 나온다`,
      });
    seen.add(n.id);
    if (n.shape && !ISO_SHAPE_KINDS.includes(n.shape))
      issues.push({
        path: `nodes[${i}].shape`,
        severity: 'error',
        code: 'unknown-shape',
        message: `모르는 도형 "${n.shape}"`,
      });
  });
  (d.links ?? []).forEach((l, i) => {
    for (const end of ['from', 'to'] as const)
      if (!seen.has(l[end]))
        issues.push({
          path: `links[${i}].${end}`,
          severity: 'error',
          code: 'missing-ref',
          message: `연결이 없는 노드 "${l[end]}"를 가리킨다`,
        });
  });
  if (issues.some((x) => x.code === 'unknown-shape')) return issues;

  const layout = layoutScene(d);
  const { placed, labels } = layout;
  for (let i = 0; i < placed.length; i++)
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i]!;
      const b = placed[j]!;
      if (a.shape === 'ghost' || b.shape === 'ghost') continue;
      if (overlapArea(footprint(a), footprint(b)) > 0.01)
        issues.push({
          path: `nodes[${j}].at`,
          severity: 'error',
          code: 'overlap',
          message: `"${a.node.id}"와 "${b.node.id}"가 바닥에서 겹친다`,
        });
    }
  const steps = d.steps?.length ?? 0;
  for (let i = 0; i < labels.length; i++)
    for (let j = i + 1; j < labels.length; j++) {
      const a = labels[i]!;
      const b = labels[j]!;
      if (overlapArea(a.box, b.box) > 0 && together(a.when, b.when, steps))
        issues.push({
          path:
            b.kind === 'link'
              ? `${b.owner}.label`
              : `nodes[${d.nodes.findIndex((n) => n.id === b.owner)}].${b.kind === 'name' ? 'label' : 'tags'}`,
          severity: 'warning',
          code: 'label-overlap',
          message: `${a.owner} ${KIND_NAME[a.kind]}, ${b.owner} ${KIND_NAME[b.kind]} 자리가 겹친다`,
        });
    }

  const checkWhen = (w: IsoWhen | undefined, path: string) => {
    if (w === undefined || typeof w === 'boolean') return;
    const hi = typeof w === 'number' ? w : Math.max(w[0], w[1]);
    if (steps < 2 || hi > steps)
      issues.push({
        path,
        severity: 'warning',
        code: 'step-range',
        message: `단계 ${hi}를 가리키지만 단계는 ${steps}개다`,
      });
  };
  d.nodes.forEach((nd, i) => {
    checkWhen(nd.when, `nodes[${i}].when`);
    for (const [k, w] of Object.entries(nd.state ?? {})) checkWhen(w, `nodes[${i}].state.${k}`);
    nd.tags?.forEach((t, j) => checkWhen(t.when, `nodes[${i}].tags[${j}].when`));
  });
  (d.links ?? []).forEach((l, i) => {
    checkWhen(l.when, `links[${i}].when`);
    checkWhen(l.lock, `links[${i}].lock`);
  });
  d.metrics?.forEach((m, i) => {
    checkWhen(m.changed, `metrics[${i}].changed`);
    if (m.values && m.values.length !== steps)
      issues.push({
        path: `metrics[${i}].values`,
        severity: 'warning',
        code: 'step-range',
        message: `값이 ${m.values.length}개인데 단계는 ${steps}개다`,
      });
  });
  d.panel?.lines.forEach((l, i) => checkWhen(l.mark?.when, `panel.lines[${i}].mark.when`));
  return issues;
}
