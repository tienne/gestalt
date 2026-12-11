/**
 * 레포 종류별 칩 표 기본 칸. IR의 facts.columns가 비면 repo.kind(없으면 generic)의 목록을 쓴다.
 * 칸 이름은 개발자와 비개발자에게 따로 보인다. 비개발자 토글에서도 칩 표는 그대로 보이므로
 * "MCP 도구" 같은 용어 칸에는 무엇을 담는 칸인지 풀어 쓴 이름을 따로 둔다
 */

export const REPO_KINDS = ['harness', 'web-app', 'library', 'cli', 'generic'] as const;
export type RepoKind = (typeof REPO_KINDS)[number];

export interface FactColumnPreset {
  key: string;
  label: { developer: string; nontech: string };
}

const col = (key: string, developer: string, nontech = developer): FactColumnPreset => ({
  key,
  label: { developer, nontech },
});

export const FACT_COLUMN_PRESETS: Record<RepoKind, readonly FactColumnPreset[]> = {
  harness: [
    col('tools', 'MCP 도구', '부르는 도구'),
    col('code', '코드'),
    col('agents', '에이전트', '맡기는 AI'),
    col('outputs', '남는 것'),
  ],
  'web-app': [
    col('screens', '화면'),
    col('api', 'API', '서버에 묻는 길'),
    col('state', '상태', '화면이 기억하는 값'),
    col('storage', '저장소', '저장하는 곳'),
  ],
  library: [
    col('api', '공개 API', '가져다 쓰는 함수'),
    col('modules', '모듈', '코드 묶음'),
    col('config', '설정'),
    col('examples', '예제'),
  ],
  cli: [
    col('commands', '명령'),
    col('options', '옵션', '명령에 붙이는 선택지'),
    col('config', '설정 파일'),
    col('output', '출력', '실행하면 나오는 것'),
  ],
  generic: [
    col('parts', '구성 요소'),
    col('code', '코드'),
    col('config', '설정'),
    col('outputs', '남는 것'),
  ],
};

export const DEFAULT_REPO_KIND: RepoKind = 'generic';
