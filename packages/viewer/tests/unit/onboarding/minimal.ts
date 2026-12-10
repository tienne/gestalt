import type { OnboardingInput } from '#viewer/onboarding/schema.js';

const copy = (developer: string, nontech: string) => ({ developer, nontech });

/** lint를 통과하는 가장 작은 IR. 테스트가 한 칸씩 망가뜨려 쓴다 */
export function minimalOnboarding(): OnboardingInput {
  const explain = (head: string, visual?: OnboardingInput['questions']['what']['visual']) => ({
    head: copy(`${head} 개발자`, `${head} 비개발자`),
    body: copy(`${head}의 동작을 코드 기준으로 설명한다`, `${head}를 쉬운 말로 풀어 쓴다`),
    ...(visual ? { visual } : {}),
    evidence: ['readme'],
    verified: true,
  });
  const flow = {
    catalogId: 'flow',
    data: { steps: [{ label: '입력' }, { label: '처리' }, { label: '출력' }] },
  };
  return {
    version: 1,
    slug: 'sample-repo',
    repo: { name: 'sample-repo', traits: ['library'] },
    evidence: [{ id: 'readme', kind: 'doc', location: 'README.md' }],
    commands: [{ name: 'sample build', plain: '결과물을 만든다' }],
    questions: {
      what: explain('무엇', flow),
      principle: explain('원리', flow),
      why: explain('이유', flow),
      start: {
        ...explain('시작'),
        entries: [
          {
            task: copy('빌드를 고친다', '결과물이 어떻게 나오는지 본다'),
            place: 'src/build.ts',
            evidence: ['readme'],
          },
        ],
      },
    },
    features: [
      {
        id: 'build',
        name: '빌드',
        summary: copy('빌드 파이프라인', '결과물을 만드는 기능'),
        commands: ['sample build'],
        stages: [
          { kind: 'flow', ...explain('흐름', flow) },
          { kind: 'example', ...explain('예시') },
          { kind: 'why', ...explain('왜') },
          { kind: 'more', ...explain('더') },
        ],
      },
    ],
  };
}
