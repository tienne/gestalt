import { overlapArea } from './geometry.js';
import { coversBadge, coversTrack, layoutScene, together, type LaidLabel } from './layout.js';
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
    | 'badge-overlap'
    | 'packet-overlap'
    | 'unknown-shape'
    | 'step-range'
    | 'metric-length';
  message: string;
}

const KIND_NAME = { name: '이름표', tag: '태그', link: '연결 라벨' } as const;

const labelPath = (l: LaidLabel): string =>
  l.kind === 'link'
    ? `links[${l.index}].label`
    : `nodes[${l.index}].${l.kind === 'name' ? 'label' : 'tags'}`;

/**
 * 장면 데이터를 그리기 전에 본다. 없는 노드를 가리키는 연결, 같은 id, 바닥에서 겹치는 노드는 오류다.
 * 같은 단계에 함께 보이는 이름표나 태그, 연결 라벨이 서로 겹치거나 배지나 지나가는 패킷을 가리는 것, 단계 번호가 단계 수를 넘거나 1 이상의 정수가 아니거나
 * 범위가 뒤집힌 것, 지표 값 개수가 단계 수와 다른 것은 경고다. id가 겹치면 라벨 자리를 믿을 수 없어 라벨이 겹치거나 가리는지는 보지 않는다.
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
  const { placed, labels, badges, tracks } = layout;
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
  // 레이아웃이 id를 키로 도형과 태그 자리를 모아서 id가 겹치면 한쪽 자리가 덮인다
  const labelsTrusted = !issues.some((x) => x.code === 'duplicate-id');
  for (let i = 0; labelsTrusted && i < labels.length; i++)
    for (let j = i + 1; j < labels.length; j++) {
      const a = labels[i]!;
      const b = labels[j]!;
      if (overlapArea(a.box, b.box) > 0 && together(a.when, b.when, steps))
        issues.push({
          path: labelPath(b),
          severity: 'warning',
          code: 'label-overlap',
          message: `${labelPath(a)}(${a.owner} ${KIND_NAME[a.kind]})와 ${labelPath(b)}(${b.owner} ${KIND_NAME[b.kind]}) 자리가 겹친다`,
        });
    }
  for (const l of labelsTrusted ? labels : []) {
    const who = `${labelPath(l)}(${l.owner} ${KIND_NAME[l.kind]})`;
    // 같은 자리에 배지 여러 개가 번갈아 켜질 수 있어 주인마다 한 번만 알린다
    const hidden = badges.filter((b) => together(l.when, b.when, steps) && coversBadge(l.box, b));
    for (const owner of new Set(hidden.map((b) => b.owner)))
      issues.push({
        path: labelPath(l),
        severity: 'warning',
        code: 'badge-overlap',
        message: `${who}가 ${owner} 배지를 가린다`,
      });
    for (const t of tracks)
      if (together(l.when, t.when, steps) && coversTrack(l.box, t))
        issues.push({
          path: labelPath(l),
          severity: 'warning',
          code: 'packet-overlap',
          message: `${who}가 links[${t.index}] 위를 지나는 패킷을 가린다`,
        });
  }

  const checkWhen = (w: IsoWhen | undefined, path: string) => {
    if (w === undefined || typeof w === 'boolean') return;
    const ends = typeof w === 'number' ? [w] : [w[0], w[1]];
    // 런타임은 data-iso의 단계 번호를 양의 정수로만 읽어서 그 밖의 값이면 조건 전체를 건너뛴다
    const bad = ends.find((x) => !Number.isInteger(x) || x < 1);
    if (bad !== undefined) {
      issues.push({
        path,
        severity: 'warning',
        code: 'step-range',
        message: `단계 번호 ${bad}는 1 이상의 정수가 아니다`,
      });
      return;
    }
    if (typeof w !== 'number' && w[0] > w[1]) {
      issues.push({
        path,
        severity: 'warning',
        code: 'step-range',
        message: `범위 [${w[0]}, ${w[1]}]가 뒤집혀 어느 단계에서도 안 보인다`,
      });
      return;
    }
    const hi = typeof w === 'number' ? w : w[1];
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
        code: 'metric-length',
        message: `값이 ${m.values.length}개인데 단계는 ${steps}개다`,
      });
  });
  d.panel?.lines.forEach((l, i) => checkWhen(l.mark?.when, `panel.lines[${i}].mark.when`));
  return issues;
}
