import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseSkillMd } from '#engine/skills/parser.js';
import { codeBlockContaining, loadSkillBody, section } from '../../helpers/skill-section.js';

/**
 * review를 라운드마다 부르는 스킬(review-loop, ship)이 1라운드에 받은 기획 자료를
 * 상태 자리에 남기고 매 라운드 review 0단계 3번에 다시 넘기는 문서 계약.
 *
 * 3번 답에서 빠지면 review 1.65단계가 그 라운드를 기획서 없이 모으므로
 * spec-alignment-reviewer가 2라운드부터 조용히 빠진다.
 */

const read = (p: string) => readFileSync(resolve(p), 'utf-8');
const flat = (s: string) => s.replace(/\s+/g, ' ');

const LOOP_PATH = 'plugin/skills/review-loop/SKILL.md';
const SHIP_PATH = 'plugin/skills/ship/SKILL.md';
const loopRaw = read(LOOP_PATH);
const shipRaw = loadSkillBody(SHIP_PATH, read);
const loop = parseSkillMd(loopRaw, resolve(LOOP_PATH)).body;
const ship = parseSkillMd(shipRaw, resolve(SHIP_PATH)).body;
const specInputs = read('plugin/skills/review/references/spec-inputs.md');

const frontmatter = (raw: string) => raw.split('\n---\n')[0]!;

/** 절 안 마크다운 표의 본문 행을 칸 배열로 돌려준다. 머리 행과 구분 행은 뺀다 */
function tableRows(text: string): string[][] {
  return text
    .split('\n')
    .filter((l) => l.startsWith('|'))
    .map((l) =>
      l
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim()),
    )
    .filter((cells, i) => i > 0 && !cells.every((c) => /^:?-+:?$/.test(c)));
}

/** 절 안의 번호 목록을 항목별로 자른다. 항목 밑의 코드펜스까지 그 항목에 붙인다 */
function numberedItems(text: string): string[] {
  return text
    .split(/^(?=\d+\. )/m)
    .slice(1)
    .map(flat);
}

describe('review-loop 기획 자료', () => {
  const DECIDE = section(loop, '### 기획 자료를 정한다');
  const MINI = section(loop, '#### 미니 인터뷰는 건너뛰지 않고 대신 답한다');
  const REREVIEW = section(loop, '### 재리뷰로 갈 때');

  it('specSources를 입력으로 받는다', () => {
    expect(frontmatter(loopRaw)).toMatch(/^ {2}specSources:$/m);
  });

  it('상태 자리 표에 spec-sources가 있다', () => {
    expect(section(loop, '## 상태 자리')).toMatch(/^\| `spec-sources` \|/m);
  });

  it('재개 판단 뒤, ⓢ 앞에서 정한다', () => {
    const at = (h: string) => loop.indexOf(h);
    expect(at('### 기획 자료를 정한다')).toBeGreaterThan(at('### 재개인지 본다'));
    expect(at('### 기획 자료를 정한다')).toBeLessThan(at('### 승인 단계 ⓢ'));
  });

  it('표는 네 행이고 재개 1번이나 2번에서 기록이 없으면 마지막 행이 걸린다', () => {
    const rows = tableRows(DECIDE).map((r) => r.join(' '));
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain('`specSources`가 있다');
    expect(rows[1]).toContain('`spec-sources` 파일이 있다');
    expect(rows[2]).toContain('재개 3번');
    expect(rows[2]).toContain('빈 `spec-sources`를 쓴다');
    expect(rows[3]).toContain('재개 1번이나 2번');
    expect(flat(DECIDE)).toContain('묻지 않는다');
  });

  it('4번은 review가 남긴 planSource로 채우고 없으면 빈 파일을 쓴다', () => {
    const items = numberedItems(DECIDE);
    expect(items).toHaveLength(2);
    expect(items[0]).toContain('gestalt review-loop rounds --pr');
    expect(items[0]).toContain('spec-version.json');
    expect(items[0]).toContain('`planSource`가 있으면 그 값 한 줄로 `spec-sources`를 쓰고');
    expect(items[1]).toContain('`planSource`가 비었으면');
    expect(items[1]).toContain('빈 `spec-sources`를 쓰고 한 줄 알린다');
  });

  it('라운드마다 3번 답에 기획 자료 줄을 싣고 파일에서 읽는다', () => {
    expect(MINI).toMatch(/^ {3}기획 자료: <spec-sources/m);
    const text = flat(MINI);
    expect(text).toContain('1라운드부터 마지막 라운드까지 같은 값을 싣는다');
    expect(text).toContain('대화 기억이 아니라');
    expect(text).toContain('`spec-sources` 파일에서 읽는다');
    expect(text).toContain('파일에 없는 링크를 이 줄에 더하지 않는다');
    expect(flat(REREVIEW)).toContain('`spec-sources`에서 다시 읽어 붙인다');
  });

  it('PR 본문 링크를 기획 자료로 옮기지 않는다', () => {
    expect(flat(section(loop, '## 사용 방법'))).toContain(
      'PR 본문이나 커밋 메시지에서 찾은 링크는 넣지 않는다',
    );
  });
});

describe('ship 기획 자료', () => {
  const DECIDE = section(ship, '### 기획 자료 정하기');
  const MINI = section(ship, '### 미니 인터뷰는 건너뛰지 않고 대신 답한다');

  it('specSources를 입력으로 받는다', () => {
    expect(frontmatter(shipRaw)).toMatch(/^ {2}specSources:$/m);
  });

  it('새로 시작할 때 지난 실행의 spec-sources를 지우고 이어갈 때는 안 지운다', () => {
    const block = codeBlockContaining(ship, '### 임시 파일 자리', 'rm -f');
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.startsWith('rm -f'));
    expect(at).toBeGreaterThan(-1);
    let end = at;
    while (lines[end]!.trimEnd().endsWith('\\')) end++;
    const rm = lines.slice(at, end + 1).join(' ');
    expect(rm).toContain('"$shipTmp"/spec-sources');
    expect(rm).toContain('"$shipTmp"/checkpoint.json');
    expect(flat(section(ship, '### 임시 파일 자리'))).toContain(
      '체크포인트대로 이어가기로 했으면 `rm -f` 줄을 건너뛴다',
    );
  });

  it('Phase 1 전에 정하고 표 행 번호마다 새로 시작과 이어가기가 갈린다', () => {
    expect(ship.indexOf('### 기획 자료 정하기')).toBeLessThan(
      ship.indexOf('## Phase 1 — 로컬 PR 확보'),
    );
    const rows = tableRows(DECIDE).map((r) => r.join(' '));
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain('`specSources`가 있다');
    expect(rows[1]).toContain('`spec-sources` 파일이 있다');
    expect(rows[2]).toContain('새로 시작한다');
    expect(rows[2]).toContain('빈 `spec-sources`를 쓴다');
    expect(rows[3]).toContain('체크포인트대로 이어간다');
    expect(flat(DECIDE)).toContain('묻지 않는다');
  });

  it('4번은 로컬 PR 브랜치의 planSource로 채우고 없으면 빈 파일을 쓴다', () => {
    const items = numberedItems(DECIDE);
    expect(items).toHaveLength(2);
    expect(items[0]).toContain('gestalt review-loop rounds --branch');
    expect(items[0]).toContain('spec-version.json');
    expect(items[0]).toContain('`planSource`가 있으면 그 값 한 줄로 `spec-sources`를 쓰고');
    expect(items[1]).toContain('`planSource`가 비었으면');
    expect(items[1]).toContain('빈 `spec-sources`를 쓰고 한 줄 알린다');
  });

  it('로컬 라운드마다 3번 답에 기획 자료 줄을 싣는다', () => {
    expect(MINI).toMatch(/^ {3}기획 자료: <spec-sources/m);
    const text = flat(MINI);
    expect(text).toContain('1라운드부터 마지막 라운드까지 같은 값을 싣는다');
    expect(text).toContain('대화 기억이 아니라');
    expect(text).toContain('`spec-sources` 파일에서 읽는다');
    expect(flat(section(ship, '### 2.1 리뷰'))).toContain(
      '라운드마다 `spec-sources`를 다시 읽어 채운다',
    );
  });

  it('커밋 메시지나 스스로 지은 PR 본문의 링크를 기획 자료로 옮기지 않는다', () => {
    expect(flat(section(ship, '## 사용 방법'))).toContain(
      '커밋 메시지나 이 스킬이 지은 PR 본문에서 찾은 링크는 넣지 않는다',
    );
  });
});

describe('review 쪽 기록과 이름이 맞는다', () => {
  it('부르는 스킬이 읽는 파일과 칸을 1.65단계가 실제로 남긴다', () => {
    expect(specInputs).toContain('"$roundsDir/spec-version.json"');
    expect(specInputs).toContain('planSource: $src');
  });

  it('재리뷰 절이 기획 자료 줄을 specSources로 읽는다고 적는다', () => {
    const text = flat(section(specInputs, '## 재리뷰'));
    expect(text).toContain('`기획 자료:` 줄');
    expect(text).toContain('`spec-sources`');
  });
});
