import type { ExplainViewInput } from '#viewer/explain-view/index.js';

export const CODE = [
  'export async function getUser(id: string) {',
  '  const hit = cache.get(id);',
  '  if (hit) return hit;',
  '  const row = await db.user.find(id);',
  '  cache.set(id, row);',
  '  return row;',
  '}',
].join('\n');

export const INPUT: ExplainViewInput = {
  title: '사용자 조회 설명',
  explanation: [
    '# 사용자 조회',
    '',
    '요청이 오면 먼저 캐시를 본다. 캐시에 있으면',
    '그 값을 바로 돌려준다.',
    '',
    '- 캐시에 없을 때만 데이터베이스에 묻는다',
    '- 가져온 값은 캐시에 넣어 둔다',
  ].join('\n'),
  anchors: [
    {
      id: 'cache',
      passage: '먼저 캐시를 본다',
      file: 'src/user.ts',
      lines: { start: 2, end: 3 },
      note: '캐시 키는 사용자 id',
    },
    {
      id: 'db',
      passage: '캐시에 없을 때만 데이터베이스에 묻는다',
      file: 'src/user.ts',
      lines: { start: 4, end: 4 },
    },
    {
      id: 'store',
      passage: '가져온 값은 캐시에 넣어 둔다',
      file: 'src/user.ts',
      lines: { start: 5, end: 5 },
      note: '<만료 없음>',
    },
  ],
  files: { 'src/user.ts': CODE },
};
