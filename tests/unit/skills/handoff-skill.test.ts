import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseSkillMd } from '#engine/skills/parser.js';
import { agentBlocksWithoutModel } from '../../../scripts/verify-rule-refs.js';

const PATH = resolve('plugin/skills/handoff/SKILL.md');
const DISPATCH_PATH = resolve('plugin/skills/dispatch/SKILL.md');
const raw = readFileSync(PATH, 'utf-8');
const skill = parseSkillMd(raw, PATH);
const dispatchRaw = readFileSync(DISPATCH_PATH, 'utf-8');
const dispatch = parseSkillMd(dispatchRaw, DISPATCH_PATH);

/** 제목 줄부터 같은 단계나 더 높은 단계의 다음 제목 앞까지 자른다 */
function section(heading: string): string {
  const lines = skill.body.split('\n');
  const start = lines.indexOf(heading);
  expect(start, `${heading} 제목이 없다`).toBeGreaterThanOrEqual(0);
  const level = heading.indexOf(' ');
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => {
    const marks = /^(#+) /.exec(line);
    return marks !== null && marks[1]!.length <= level;
  });
  return rest.slice(0, end === -1 ? undefined : end).join('\n');
}

/** 절 안에서 needle이 든 줄. 한 줄에 같이 있어야 하는 약속을 단언할 때 쓴다 */
function lineWith(text: string, needle: string): string {
  const line = text.split('\n').find((candidate) => candidate.includes(needle));
  expect(line, `"${needle}"이 든 줄이 없다`).toBeDefined();
  return line!;
}

const BRIEF = '## 3단계: 지시서(brief)를 쓴다';

describe('handoff 스킬', () => {
  it('이름과 핵심 트리거를 frontmatter에 갖는다', () => {
    expect(skill.frontmatter.name).toBe('handoff');
    for (const trigger of ['handoff', '핸드오프', '워크트리로 넘겨']) {
      expect(skill.frontmatter.triggers).toContain(trigger);
    }
  });

  it('routing.note가 있어서 라우팅 표에 오른다', () => {
    expect(skill.frontmatter.routing?.note?.trim()).toBeTruthy();
  });

  it('트리거가 dispatch 스킬과 하나도 겹치지 않는다', () => {
    const overlap = skill.frontmatter.triggers.filter((t) =>
      dispatch.frontmatter.triggers.includes(t),
    );
    expect(overlap).toEqual([]);
  });

  it('본문이 공용 문서와 dispatch로 가는 링크를 갖는다', () => {
    expect(skill.body).toContain('../_shared/agent-model.md');
    expect(skill.body).toContain('../_shared/agent-delegation.md');
    expect(skill.body).toContain('../dispatch/SKILL.md');
  });

  it('오르카 명령의 기준을 orca skills get orca-cli로 가리킨다', () => {
    expect(skill.body).toContain('orca skills get orca-cli');
  });

  it('본문 링크 대상 파일이 실제로 있다', () => {
    const targets = [
      '../_shared/agent-model.md',
      '../_shared/agent-delegation.md',
      '../dispatch/SKILL.md',
    ];
    for (const target of targets) {
      expect(existsSync(resolve(dirname(PATH), target)), target).toBe(true);
    }
  });

  it('라우팅 표에 handoff 행이 있다', () => {
    const routing = readFileSync(resolve('plugin/skills/_shared/proactive-routing.md'), 'utf-8');
    expect(routing).toMatch(/\|\s*`handoff` 스킬 사용/);
  });

  it('dispatch 스킬이 handoff를 언급한다', () => {
    expect(dispatchRaw).toContain('handoff');
  });

  it('Agent 블록마다 model 줄이 있다', () => {
    expect(agentBlocksWithoutModel(raw)).toEqual([]);
  });

  it('execute 스킬이 handoff로 가는 링크를 갖고 링크 대상이 있다', () => {
    const executePath = resolve('plugin/skills/execute/SKILL.md');
    const executeRaw = readFileSync(executePath, 'utf-8');
    expect(executeRaw).toContain('](../handoff/SKILL.md)');
    expect(existsSync(resolve(dirname(executePath), '../handoff/SKILL.md'))).toBe(true);
  });

  it('gestalt-develop 파이프라인이 handoff로 맡길 곳을 가른다', () => {
    const developPath = resolve('.claude/skills/gestalt-develop/SKILL.md');
    const developRaw = readFileSync(developPath, 'utf-8');
    expect(developRaw).toContain('## Phase 1.5: 맡길 곳 판단');
    expect(developRaw).toContain('](../../../plugin/skills/handoff/SKILL.md)');
    expect(
      existsSync(resolve(dirname(developPath), '../../../plugin/skills/handoff/SKILL.md')),
    ).toBe(true);
  });

  it('gestalt-develop의 Agent 블록이 모델 별칭을 박지 않고 effort를 함께 준다', () => {
    const developRaw = readFileSync(resolve('.claude/skills/gestalt-develop/SKILL.md'), 'utf-8');
    expect(developRaw).not.toMatch(/model:\s*"(opus|sonnet|haiku)"/);
    expect(developRaw.match(/model: "<tierModels\.standard>"/g)).toHaveLength(3);
    expect(developRaw.match(/effort: "medium"/g)).toHaveLength(3);
  });

  it('3단계 지시서가 PR로 끝나는 일에 리뷰 경로를 적게 한다', () => {
    const item = lineWith(section(BRIEF), '6. 끝나는 자리');
    expect(item).toContain('끝이 PR이면');
    expect(item).toContain('어떤 리뷰를 거쳐 어디서 끝나는지');
    expect(item).toContain('`worker_done`으로 멈춘다');
  });

  it('리뷰 경로 기본값이 ship이고 링크 대상이 있다', () => {
    const line = lineWith(section(BRIEF), '](../ship/SKILL.md)');
    expect(line).toContain('사용자가 따로 말하지 않으면');
    expect(line).toContain('다른 경로를 말했으면 그 경로');
    expect(existsSync(resolve(dirname(PATH), '../ship/SKILL.md'))).toBe(true);
  });

  it('워커 완료 보고에 리뷰 실행 여부와 근거를 요구한다', () => {
    const item = lineWith(section(BRIEF), '5. 보고 형식');
    expect(item).toContain('리뷰를 실제로 돌렸는지');
    for (const evidence of ['로컬 PR id', '라운드 수', '마지막 판정']) {
      expect(item).toContain(evidence);
    }
    expect(item).toContain('못 돌렸으면');
  });

  it('맡긴 쪽이 리뷰 근거를 확인하고 빠지면 사용자에게 알린다', () => {
    const supervised = section('### 감독형');
    const step = lineWith(supervised, '리뷰 근거를 확인한다');
    expect(step).toContain('gestalt pr show <로컬 PR id>');
    expect(step).toContain('리뷰가 빠졌다고 사용자에게 알린다');
    expect(supervised.indexOf('`worker_done` 메시지가')).toBeLessThan(supervised.indexOf(step));
    expect(section('### full handoff')).toContain('리뷰를 확인하지 못했다');
    expect(section('## 5단계: 오르카가 없을 때')).toContain('리뷰 근거');
    expect(section('## 완료 보고')).toContain('리뷰 확인 결과');
  });

  it('PR로 끝나지 않는 위임에는 리뷰 경로를 요구하지 않는다', () => {
    const line = lineWith(section(BRIEF), 'PR로 끝나지 않는 위임');
    expect(line).toContain('리뷰 경로와 리뷰 근거를 적지 않는다');
    expect(lineWith(section('### 감독형'), '리뷰 근거를 확인한다')).toContain('끝이 PR인 일이면');
  });
});
