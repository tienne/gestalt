import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildWorkerPrompt } from '#conductor/conductor/launcher.js';
import type { Order, Worker } from '#conductor/conductor/types.js';

const read = (p: string) => readFileSync(resolve(p), 'utf-8');

const before = read('plugin/skills/_shared/before-screenshot.md');
const judge = read('plugin/skills/_shared/screen-change.md');
const execute = read('plugin/skills/execute/SKILL.md');
const handoff = read('plugin/skills/handoff/SKILL.md');

const MOTION_HEADING = '## 움직임 후보는 영상도 찍는다';

function section(doc: string, heading: string): string {
  const start = doc.indexOf(heading);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const rest = doc.slice(start + heading.length);
  const next = rest.search(/\n## /);
  return heading + (next < 0 ? rest : rest.slice(0, next));
}

const motion = section(before, MOTION_HEADING);
const noAsk = section(before, '## 사람에게 못 물을 때');
const prStage = section(before, '## PR 단계에서 쓰는 법');

type MotionPair = Record<string, unknown> & { kind?: string };

function jsonBlocks(doc: string): Array<Record<string, unknown>> {
  return [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map(
    (m) => JSON.parse(m[1]!) as Record<string, unknown>,
  );
}

function motionPairs(doc: string): MotionPair[] {
  return jsonBlocks(doc).flatMap((b) =>
    ((b.pairs as MotionPair[] | undefined) ?? []).filter((p) => p.kind === 'motion'),
  );
}

// screen-change.md의 움직임 쌍 예시가 키의 기준이다
function judgeMotionKeys(): string[] {
  const block = section(judge, '### 움직임 쌍');
  const m = block.match(/```json\n([\s\S]*?)```/);
  expect(m, '움직임 쌍 JSON 예시').not.toBeNull();
  return Object.keys(JSON.parse(m![1]!) as Record<string, unknown>).sort();
}

function judgeActions(): string[] {
  const block = section(judge, '### 움직임 쌍');
  return [...block.matchAll(/^ {2}\| `(\w+)` \|/gm)].map((m) => m[1]!).sort();
}

describe('before-screenshot.md의 수정 전 영상 사전 녹화', () => {
  it('움직임 후보는 고치기 전에 영상을 녹화해 webp로 before에 둔다', () => {
    expect(motion).toContain('수정 전 영상을 녹화한다');
    expect(motion).toContain('"$shotTmp/<label>-before.webp"');
    expect(motion).toContain('`"motion": true`');
    expect(motion).toContain('base 워크트리를 띄우지 않는다');
  });

  it('녹화와 변환은 pr 스킬 움직임 녹화 절을 링크하고 옮겨 적지 않는다', () => {
    expect(motion).toContain('pr/SKILL.md#움직임-녹화)');
    expect(motion).not.toContain('libwebp_anim');
    expect(motion).not.toContain('screencast_start');
  });

  it('움직임 후보가 없으면 건너뛰어 정지 이미지 절차가 그대로다', () => {
    expect(motion).toContain('움직임 후보가 없으면 이 절은 건너뛰고');
    // 정지 이미지 예시는 kind 없는 쌍으로 남아 있어야 한다
    const staticPairs = jsonBlocks(section(before, '## 어떻게 찍나')).flatMap(
      (b) => (b.pairs as MotionPair[] | undefined) ?? [],
    );
    expect(staticPairs.length).toBeGreaterThan(0);
    for (const p of staticPairs) expect(p.kind).toBeUndefined();
  });

  it('before-edit 예시의 움직임 쌍이 screen-change.md 움직임 쌍과 같은 키를 쓴다', () => {
    const blocks = jsonBlocks(motion);
    expect(blocks.length).toBeGreaterThan(0);
    const example = blocks[0]!;
    expect(example.check).toBe('before-edit');
    const candidates = example.candidates as Array<Record<string, unknown>>;
    expect(candidates.some((c) => c.motion === true)).toBe(true);

    const pairs = motionPairs(motion);
    expect(pairs.length).toBeGreaterThan(0);
    const keys = judgeMotionKeys();
    const actions = judgeActions().filter((a) => a !== 'action');
    for (const pair of pairs) {
      expect(Object.keys(pair).sort()).toEqual(keys);
      expect(String(pair.before)).toMatch(/-before\.webp$/);
      expect(pair.fallback).toBeNull();
      // 수정 후는 아직 없다
      expect(pair).not.toHaveProperty('after');
      for (const step of pair.steps as Array<{ action: string }>) {
        expect(actions, JSON.stringify(step)).toContain(step.action);
      }
    }
  });

  it('조작 순서는 사람 검토 없이 짜고 녹화 전에 manifest에 먼저 남긴다', () => {
    expect(motion).toContain('사람에게 검토를 받지 않는다');
    expect(motion).toContain('녹화 전에 `steps`');
  });

  it('녹화가 안 되면 대체 규칙을 따르고 실행을 멈추지 않는다', () => {
    expect(motion).toContain('screen-change.md#대체-규칙)');
    expect(motion).toContain('움직임 변경이 보이는 순간');
    expect(motion).toContain('녹화가 실패해도 실행은 그대로 이어간다');
  });
});

describe('워커는 묻지 않고 fallback에 남긴다', () => {
  it('정지 이미지의 못 물을 때 규칙을 영상에도 똑같이 적용한다', () => {
    expect(noAsk).toContain('수정 전 영상도 똑같다');
    expect(noAsk).toContain('묻고 기다리지 않는다');
    expect(noAsk).toContain('`fallback`에 이유를 남기고 넘어간다');
  });

  it('워커 예시의 fallback 이유가 screen-change.md 대체 규칙 표에 있다', () => {
    const reasons = [
      ...section(judge, '## 대체 규칙').matchAll(/\| `([^`<]+?)(?::[^`]*)?` \|$/gm),
    ].map((m) => m[1]!.trim());
    const pairs = motionPairs(noAsk);
    expect(pairs.length).toBeGreaterThan(0);
    for (const pair of pairs) {
      expect(typeof pair.fallback).toBe('string');
      const reason = String(pair.fallback).split(':')[0]!.trim();
      expect(reasons, reason).toContain(reason);
      expect(Object.keys(pair).sort()).toEqual(judgeMotionKeys());
    }
  });
});

describe('PR 단계 연결', () => {
  it('pr 스킬이 사전 영상을 최종 steps와 견줘 쓰거나 버린다고 링크한다', () => {
    expect(prStage).toContain('`steps`');
    expect(prStage).toContain('base 워크트리를 띄우지 않는다');
    expect(prStage).toContain('`사전 영상 불일치`');
    expect(prStage).toContain('pr/SKILL.md#움직임-녹화)');
  });

  it('사전 녹화가 실패해 fallback이 적힌 쌍은 pr 스킬이 base를 띄우지 않고 이미지로 이어받는다', () => {
    const pr = read('plugin/skills/pr/SKILL.md');
    const row = pr
      .split('\n')
      .find((line) => line.startsWith('| 사전 녹화한 쌍에 `fallback`이 이미 적혀 있음 |'));
    expect(row).toBeDefined();
    expect(row).toContain('base 워크트리를 만들지 않습니다');
    const rowIndex = pr.indexOf(row!);
    expect(rowIndex).toBeLessThan(pr.indexOf('| `before` 영상이 없음 |'));
  });
});

describe('사전 녹화 지시를 싣는 자리', () => {
  it('execute의 execute_start 앞 문단이 움직임 후보면 영상도 찍으라고 한다', () => {
    const para = execute
      .split('\n')
      .find((l) => l.startsWith('**첫 태스크를 실행하기 전에 수정 전 화면을 찍어 둔다.**'));
    expect(para).toBeDefined();
    expect(para).toContain('수정 전 영상도 녹화한다');
    expect(para).toContain('`fallback`');
    expect(para).toContain(MOTION_HEADING.slice(3));
  });

  it('handoff의 수정 전 캡처 지시가 영상과 fallback을 함께 적게 한다', () => {
    const para = handoff.split('\n').find((l) => l.includes('_shared/before-screenshot.md`대로'));
    expect(para).toBeDefined();
    expect(para).toContain('수정 전 영상도 녹화');
    expect(para).toContain('`fallback`');
  });

  it('컨덕터 워커 지시서가 영상 지시를 싣고 가리키는 절이 문서에 있다', () => {
    const order: Order = {
      id: 'ord-1',
      source: 'spoken',
      sourceRef: 'spoken:ord-1',
      repo: 'acme/app',
      title: '목록 스크롤 고치기',
      scope: 'approval',
      skillChain: ['ship'],
      status: 'queued',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    };
    const worker: Worker = {
      id: 'wrk-1',
      orderId: 'ord-1',
      kind: 'subagent',
      spawnedBy: 'conductor',
      attempt: 1,
      status: 'running',
      startedAt: '2026-11-01T00:00:00.000Z',
      lastSeenAt: '2026-11-01T00:00:00.000Z',
    };
    const prompt = buildWorkerPrompt(order, worker);
    const line = prompt.split('\n').find((l) => l.includes('움직임 근거'));
    expect(line).toBeDefined();
    expect(line).toContain('수정 전 영상');
    expect(line).toContain('fallback');
    expect(line).toContain(`"${MOTION_HEADING.slice(3)}"`);
  });
});
