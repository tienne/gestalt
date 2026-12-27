import { describe, expect, it } from 'vitest';
import { freeVariables, loadSkillBody, section } from '../../helpers/skill-section.js';

/**
 * 이 헬퍼는 스킬 문서의 셸 블록이 앞 블록 변수에 기대는지를 본다. 블록은 각각 다른
 * Bash 호출로 실행되므로 그런 참조가 빈 문자열로 풀린다. 그 값이 미대응 수이면 승인이
 * 조용히 열린다. 검사가 놓치면 그 회귀가 그대로 지나가므로 헬퍼 자체를 고정한다.
 */
describe('셸 블록이 자기 안에서 정의하지 않고 쓰는 변수', () => {
  describe('참조로 센다', () => {
    it.each([
      ['평범한 참조', 'echo "$a"', ['a']],
      ['중괄호', 'echo "${a}"', ['a']],
      ['기본값 전개', 'echo "${a:-$b}"', ['a', 'b']],
      ['접두 제거', 'echo "${a#$b}"', ['a', 'b']],
      ['간접 참조', 'echo "${!a}"', ['a']],
      ['배열 인덱스', 'echo "${arr[i]}"', ['arr', 'i']],
      ['백틱 명령 치환', 'x=`cat $f`', ['f']],
      ['명령 치환', 'x=$(cat "$f")', ['f']],
      ['산술 전개 — 달러 없이', 'n=$((count + 1))', ['count']],
      ['산술 전개 — 괄호 중첩', 'n=$(( (a + b) * c ))', ['a', 'b', 'c']],
      ['달러 없는 산술', '((n++))', ['n']],
      // 산술 안의 명령 치환은 셸이 먼저 돌린다. 그 안의 명령 이름은 산술 식별자가 아니다
      ['산술 안 명령 치환', 'n=$(( $(cat "$f") + 1 ))', ['f']],
      ['산술 안 중괄호 참조', 'n=$(( ${a} + b ))', ['a', 'b']],
    ])('%s', (_name, block, expected) => {
      expect(freeVariables(block)).toEqual(expected);
    });

    /**
     * 큰따옴표 안의 작은따옴표는 리터럴을 열지 않는다. 정규식으로 한 번에 지우면
     * 가운데가 통째로 사라져 그 사이 참조를 놓친다.
     */
    it('큰따옴표 안 아포스트로피가 참조를 삼키지 않는다', () => {
      expect(freeVariables(`echo "it's $a and it's $b"`)).toEqual(['a', 'b']);
    });
  });

  describe('참조가 아니다', () => {
    it.each([
      ['작은따옴표 리터럴', "echo 'literal $nope'"],
      ['jq 필터 안', `x=$(echo '{}' | jq -r '.a // $nope')`],
      ['인용 heredoc', "cat <<'EOT'\n$nope\nEOT"],
      ['들여쓴 인용 heredoc', "cat <<-'EOT'\n\t$nope\n\tEOT"],
    ])('%s', (_name, block) => {
      expect(freeVariables(block)).toEqual([]);
    });

    it('인용 안 한 heredoc 안은 전개된다', () => {
      expect(freeVariables('cat <<EOT\n$a\nEOT')).toEqual(['a']);
    });

    /**
     * 리터럴 안에 마커처럼 생긴 글자가 들어 있어도 heredoc 이 아니다. 속으면 그 뒤
     * 블록을 통째로 삼켜 진짜 자유변수가 사라진다.
     */
    it('리터럴 안의 가짜 마커에 안 속는다', () => {
      const block = `echo 'see <<"EOF" in docs'\necho "$after"\nn=$(( missing + 1 ))`;
      expect(freeVariables(block)).toEqual(['after', 'missing']);
    });

    /** 이름 목록이 줄을 넘으면 다음 줄의 명령 이름까지 정의로 심어 자유변수를 감춘다 */
    it('read 이름 수집이 줄을 안 넘는다', () => {
      expect(freeVariables('read -r line\ncount $total\necho "$count"')).toEqual([
        'count',
        'total',
      ]);
    });
  });

  describe('정의로 센다', () => {
    it.each([
      ['대입', 'a=1\necho "$a"'],
      ['덧붙이는 대입', 'a=1\na+=2\necho "$a"'],
      ['local', 'local a=1\necho "$a"'],
      ['export', 'export a=1\necho "$a"'],
      ['readonly', 'readonly a=1\necho "$a"'],
      ['declare', 'declare a=1\necho "$a"'],
      ['read 와 herestring', 'read -r a b <<<"1 2"\necho "$a$b"'],
      ['파이프로 받는 read', 'echo x | while read -r line; do echo "$line"; done'],
      ['for in', 'for f in a b; do echo "$f"; done'],
      ['C 스타일 for', 'for ((i=0; i<3; i++)); do echo "$i"; done'],
    ])('%s', (_name, block) => {
      expect(freeVariables(block)).toEqual([]);
    });

    it('허용 목록에 있으면 뺀다', () => {
      expect(freeVariables('echo "$loopTmp"', ['loopTmp'])).toEqual([]);
    });

    it('셸이 주는 변수는 안 센다', () => {
      expect(freeVariables('echo "$HOME $PATH $IFS"')).toEqual([]);
    });
  });

  it('정의를 지우면 잡는다 — 이 검사가 막으려는 회귀다', () => {
    const selfContained = 'me=$(cat login)\njq --arg me "$me" .';
    expect(freeVariables(selfContained)).toEqual([]);
    const broken = selfContained.split('\n').slice(1).join('\n');
    expect(freeVariables(broken)).toEqual(['me']);
  });
});

describe('loadSkillBody', () => {
  const load = (files: Record<string, string>) =>
    loadSkillBody('s/SKILL.md', (p) => {
      const text = files[p];
      if (text === undefined) throw new Error(`${p}를 읽을 수 없다`);
      return text;
    });
  // 리터럴로 적으면 verify:rules가 이 파일의 링크로 읽는다
  const link = (to: string) => `[나](${to})`;
  const pointer = (file: string, indent = '') =>
    `${indent}> **이 단계의 상세** → [\`references/${file}\`](./references/${file})\n${indent}> 조건일 때만 읽는다.\n`;

  it('안내 두 줄 자리에 상세를 펼치고 본문 앵커를 본문 안 링크로 바꾼다', () => {
    const body = load({
      's/SKILL.md': `## 가\n앞\n${pointer('x.md')}\n뒤\n`,
      's/references/x.md': `상세 ${link('../SKILL.md#나')}\n`,
    });
    expect(body).toBe(`## 가\n앞\n상세 ${link('#나')}\n\n뒤\n`);
  });

  it('상세의 헤딩을 안내가 있는 절보다 한 단계 아래로 내린다', () => {
    const body = load({
      's/SKILL.md': `### 가\n${pointer('x.md')}\n끝말\n\n### 나\n`,
      's/references/x.md': '## 하나\n\n```bash\n# 주석\n```\n\n### 둘\n',
    });
    const part = section(body, '### 가');
    expect(part).toContain('\n#### 하나\n');
    expect(part).toContain('\n##### 둘\n');
    expect(part).toContain('\n# 주석\n');
    expect(part).toContain('끝말');
  });

  it('목록 안의 안내는 들여쓰기를 맞춘다', () => {
    const body = load({
      's/SKILL.md': `1. 앞\n${pointer('x.md', '   ')}2. 뒤\n`,
      's/references/x.md': '상세\n\n둘째\n',
    });
    expect(body).toBe('1. 앞\n   상세\n\n   둘째\n2. 뒤\n');
  });

  it('프롬프트 자리 표시는 절의 첫 코드블록으로 바꾸고 그 절은 안내 자리에서 뺀다', () => {
    const body = load({
      's/SKILL.md': `## 프롬프트\n\`\`\`\n앞\n  <블록 — references/x.md의\n  "블록 절"을 그대로 싣는다>\n뒤\n\`\`\`\n\n## 상세\n${pointer('x.md')}`,
      's/references/x.md': '본문\n\n## 블록 절\n\n```\n블록 글\n```\n',
    });
    expect(section(body, '## 프롬프트')).toContain('앞\n블록 글\n뒤');
    expect(section(body, '## 상세')).toContain('본문');
    expect(body.split('블록 글')).toHaveLength(2);
  });

  it('없는 참조 파일을 가리키면 던진다', () => {
    expect(() => load({ 's/SKILL.md': pointer('gone.md') })).toThrow('s/references/gone.md');
  });
});
