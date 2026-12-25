import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseSkillMd } from '#engine/skills/parser.js';
import { agentBlocksWithoutModel } from '../../../scripts/verify-rule-refs.js';
import { section } from '../../helpers/skill-section.js';

const PATH = resolve('plugin/skills/handoff/SKILL.md');
const DISPATCH_PATH = resolve('plugin/skills/dispatch/SKILL.md');
const raw = readFileSync(PATH, 'utf-8');
const skill = parseSkillMd(raw, PATH);
const dispatchRaw = readFileSync(DISPATCH_PATH, 'utf-8');
const dispatch = parseSkillMd(dispatchRaw, DISPATCH_PATH);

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
    const item = lineWith(section(skill.body, BRIEF), '6. 끝나는 자리');
    expect(item).toContain('끝이 PR이면');
    expect(item).toContain('어떤 리뷰를 거쳐 어디서 끝나는지');
    expect(item).toContain('`worker_done`으로 멈춘다');
  });

  it('리뷰 경로 기본값이 ship이고 링크 대상이 있다', () => {
    const line = lineWith(section(skill.body, BRIEF), '](../ship/SKILL.md)');
    expect(line).toContain('사용자가 따로 말하지 않으면');
    expect(line).toContain('다른 경로를 말했으면 그 경로');
    expect(existsSync(resolve(dirname(PATH), '../ship/SKILL.md'))).toBe(true);
  });

  it('워커 완료 보고에 리뷰 실행 여부와 근거를 요구한다', () => {
    const item = lineWith(section(skill.body, BRIEF), '5. 보고 형식');
    expect(item).toContain('리뷰를 실제로 돌렸는지');
    expect(item).toContain('못 돌렸으면');
  });

  it('ship이면 근거가 셋이고 다른 경로면 지시서에서 정한 근거를 쓴다', () => {
    const item = lineWith(section(skill.body, BRIEF), '5. 보고 형식');
    expect(item).toContain(
      'ship이면 근거는 로컬 PR id, 라운드 수, 마지막 판정이고 다른 경로면 아래에서 정한 것이다',
    );
    expect(item).toContain('`reviews` 개수로 센다');
    const other = lineWith(section(skill.body, BRIEF), 'ship이 아닌 경로');
    expect(other).toContain('리뷰 없음(사용자 지정)');
  });

  it('ship으로 보낼 때 ready 여부와 Copilot 생략을 미리 정한다', () => {
    const line = lineWith(section(skill.body, BRIEF), 'ready로 바꿀지를 미리 적는다');
    expect(line).toContain('"draft로 둔다"로 적는다');
    expect(line).toContain('시작 프롬프트에도 "사용자가 Copilot 리뷰를 빼라고 했다" 한 줄');
    expect(line).toContain('사용자가 말하지 않았으면 적지 않는다');
    const start = lineWith(section(skill.body, '### 감독형'), '지시는 `--spec`에');
    expect(start).toContain(
      '사용자가 Copilot 리뷰를 빼라고 직접 말했으면 "사용자가 Copilot 리뷰를 빼라고 했다" 한 줄도 여기 붙인다',
    );
  });

  it('맡긴 쪽이 리뷰 근거를 확인하고 빠지면 사용자에게 알린다', () => {
    const supervised = section(skill.body, '### 감독형');
    const step = lineWith(supervised, '리뷰 근거를 확인한다');
    expect(step).toContain('gestalt pr --json show <로컬 PR id>');
    expect(step).toContain('기록에 판정이 없으면 리뷰가 빠졌다고 사용자에게 알린다');
    const done = supervised.indexOf('`worker_done` 메시지가');
    expect(done).toBeGreaterThanOrEqual(0);
    expect(done).toBeLessThan(supervised.indexOf(step));
  });

  it('로컬 PR 기록을 커밋과 판정으로 대조한다', () => {
    const supervised = section(skill.body, '### 감독형');
    const owner = lineWith(supervised, '`headSha`가 워커 브랜치 이력에 있고');
    expect(owner).toContain('git merge-base --is-ancestor <headSha> <워커 브랜치>');
    expect(owner).toContain('base 브랜치 이력에는 없어야 한다');
    expect(owner).toContain('이름으로 맞추지 않는다');
    expect(owner).toContain('확인하지 못했다고 알린다');
    const record = lineWith(supervised, '`reviews` 개수와 마지막 항목의 `verdict`');
    expect(record).toContain('다르면 다른 점을 그대로 알린다');
    expect(record).toContain('`rounds`의 번호는 `request_changes`일 때만 올라가니 쓰지 않는다');
    expect(lineWith(supervised, 'id만으로는 근거가 안 된다')).toContain(
      '`reviews`가 비어 있으면 리뷰가 빠진 것이다',
    );
    expect(lineWith(supervised, '마지막 판정이 `approve`가 아니면')).toContain(
      '`resolved`가 false인 의견도 함께 알린다',
    );
    expect(lineWith(supervised, 'ship이 아닌 경로면 지시서에 정한 근거')).toContain('열어 본다');
    expect(lineWith(supervised, '원격 머신에서 돈 워커의 로컬 PR')).toContain(
      '직접 확인하지 못했다고 알린다',
    );
  });

  it('감독형이 아닌 경로도 리뷰 확인 결과를 남긴다', () => {
    const full = section(skill.body, '### full handoff');
    expect(full).toContain('지시서에 적은 리뷰 경로도 함께 알린다');
    expect(full).toContain('리뷰를 확인하지 못했다고 알린다');
    const local = lineWith(section(skill.body, '## 5단계: 오르카가 없을 때'), '리뷰 근거');
    expect(local).toContain('감독형 5번과 같은 방법으로 확인한다');
    expect(local).toContain('마지막 메시지에 적으라고 쓴다');
    const report = lineWith(section(skill.body, '## 완료 보고'), '리뷰 확인 결과');
    expect(report).toContain('3단계 5번에서 정한 근거 값과 그 값을 확인한 결과를 함께 적는다');
    expect(report).toContain('이유와 함께 맨 앞에 적는다');
  });

  it('리뷰가 빠진 PR을 끝난 일로 보고하지 못하게 막는다', () => {
    const doNot = section(skill.body, '## Do-NOT');
    expect(doNot).toContain('끝이 PR인 지시서에서 리뷰 경로를 빼지 않는다');
    expect(doNot).toContain('리뷰 근거를 확인하지 않고 리뷰까지 끝났다고 보고하지 않는다');
    const row = lineWith(section(skill.body, '## 에러 처리'), '로컬 PR에 판정이 없음');
    expect(row).toContain('리뷰를 거치기로 한 PR');
    expect(row).toContain('끝난 일로 보고하지 않는다');
  });

  it('PR로 끝나지 않는 위임에는 리뷰 경로를 요구하지 않는다', () => {
    const line = lineWith(section(skill.body, BRIEF), 'PR로 끝나지 않는 위임');
    expect(line).toContain('리뷰 경로와 리뷰 근거를 적지 않는다');
    expect(lineWith(section(skill.body, '### 감독형'), '리뷰 근거를 확인한다')).toContain(
      '끝이 PR인 일이면',
    );
  });
});
