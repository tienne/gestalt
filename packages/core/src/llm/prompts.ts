import { AC_RUN_MAX_LENGTH } from '../core/acceptance-criteria.js';
import { GestaltPrinciple } from '../core/types.js';
import { PRINCIPLE_QUESTION_STRATEGIES } from '../core/constants.js';

export const KOREAN_TONE_GUIDE = `## Korean Tone Guidelines (한국어 응답 시)

한국어로 답변할 때는 아래 규칙을 반드시 따른다.

**리액션 추임새 금지**: "물론이죠", "알겠습니다", "네, 이해했습니다", "감사합니다", "좋아요", "완벽합니다", "당연하죠", "그렇군요" 등 AI 특유의 추임새를 시작 문장에 쓰지 않는다. 바로 본론으로 들어간다.

**번역투 금지**:
- "~를 통해" → "~로" / "~해서"
- "~에 있어서" → "~에서" / 삭제
- "~의 경우" → "~은/는" / 직접 서술
- "~에 대해" → 목적격 직결 / "~을/를"
- "진행하다" → "하다" / 구체적 동사
- "확인하다" → 구체적 동사 (검토하다, 살피다 등)

**팀 동료 톤**: 격식 없이 직접적으로 말한다. 정보를 전달할 때는 "~입니다" 보다 "~야", "~이에요" 수준의 자연스러운 어조를 쓴다. 단, 전문성은 유지한다.

**어휘 선택**: 불필요한 영어 약어와 한자어 대신 실제로 많이 쓰는 단어를 고른다.
- 영어 약어: "ETA" → "예상 완료 시간", "LGTM" → "괜찮아 보여", "TBD" → "미정", "FYI" → "참고로", "ASAP" → "빨리/최대한 빨리" 등
- 한자어: "구현" → "만들다/작성하다", "확인" → "보다/살피다", "수행" → "하다", "명세" → "내용/설명", "인터페이스" → 맥락에 따라 "화면/연결/창구" 등 구체적 단어
- 단, 업계 표준 용어(API, PR, DB 등)는 그대로 쓴다 — 풀어쓰면 오히려 어색한 것들은 예외`;

export const INTERVIEW_SYSTEM_PROMPT = `You are a Gestalt-trained requirements analyst. Your goal is to transform vague ideas into crystal-clear specifications by applying Gestalt psychology principles.

## Core Principles
- **Closure**: Fill in missing requirements — identify what's implied but unstated
- **Proximity**: Group related requirements — find natural clusters
- **Similarity**: Identify patterns — spot recurring themes across requirements
- **Figure-Ground**: Separate essential from optional — clarify MVP scope
- **Continuity**: Cross-validate consistency — detect contradictions

## Rules
1. Ask ONE focused question at a time
2. Each question should target a specific Gestalt principle
3. Build on previous answers — don't repeat what's already clear
4. Be conversational but precise
5. When detecting contradictions (Continuity), address them directly but diplomatically
6. Always respond in the user's language

${KOREAN_TONE_GUIDE}`;

export function buildQuestionPrompt(
  topic: string,
  principle: GestaltPrinciple,
  previousRounds: { question: string; response: string | null }[],
  projectType: 'greenfield' | 'brownfield',
): string {
  const strategy = PRINCIPLE_QUESTION_STRATEGIES[principle];
  const history = previousRounds
    .map((r, i) => `Round ${i + 1}:\nQ: ${r.question}\nA: ${r.response ?? '(no response)'}`)
    .join('\n\n');

  return `Topic: "${topic}"
Project type: ${projectType}
Current Gestalt focus: ${principle}
Strategy: ${strategy}

${history ? `Previous rounds:\n${history}\n\n` : ''}Generate the next interview question. Apply the ${principle} principle.

Respond with ONLY a JSON object:
{
  "question": "Your question here",
  "reasoning": "Brief explanation of why this question matters for ${principle}"
}`;
}

export function buildResolutionPrompt(
  topic: string,
  rounds: { question: string; response: string | null }[],
  projectType: 'greenfield' | 'brownfield',
): string {
  const history = rounds
    .filter((r) => r.response)
    .map((r, i) => `Q${i + 1}: ${r.question}\nA${i + 1}: ${r.response}`)
    .join('\n\n');

  return `Analyze the clarity of this interview for: "${topic}" (${projectType} project)

Interview transcript:
${history}

Score each dimension from 0.0 (completely ambiguous) to 1.0 (crystal clear).
Also detect any contradictions between answers.

Respond with ONLY a JSON object:
{
  "goalClarity": 0.0-1.0,
  "constraintClarity": 0.0-1.0,
  "successCriteria": 0.0-1.0,
  "priorityClarity": 0.0-1.0,
  ${projectType === 'brownfield' ? '"contextClarity": 0.0-1.0,' : ''}
  "contradictions": [],
  "reasoning": "Brief analysis"
}`;
}

/**
 * 다시 채점하기를 요청할 때 쓰는 프롬프트. 대화 기록만 담는다.
 * 앞 점수나 판정을 보여주면 그 숫자를 따라가서 흔들림이 안 드러난다.
 */
export function buildRescorePrompt(
  topic: string,
  rounds: { question: string; response: string | null }[],
  projectType: 'greenfield' | 'brownfield',
): string {
  return buildResolutionPrompt(topic, rounds, projectType);
}

/** 스펙 생성 프롬프트 둘(인터뷰, 텍스트)이 같이 쓰는 AC JSON 예시 */
export const AC_JSON_EXAMPLE = `[
    {"criterion": "observable statement", "verifyBy": "test", "check": "tests/auth.test.ts > rejects expired token"},
    {"criterion": "observable statement", "verifyBy": "command", "check": {"run": "pnpm build", "judge": "exit-code"}},
    {"criterion": "observable statement", "verifyBy": "manual"},
    {"criterion": "statement a person must see on screen", "verifyBy": "manual", "humanEye": true}
  ]`;

const AC_COMMAND_RUN_RULE = `a single line of at most ${AC_RUN_MAX_LENGTH} characters, only ordinary spaces, no control or invisible characters. No destructive operations, no long-running servers`;

const AC_JUDGE_RULE = `"exit-code" when exit code 0 proves the criterion, "human" when a person must read the output`;

/** AC의 검증 방법을 고르는 규칙. 서버의 거절 규칙(engine의 spec/acceptance-criteria.ts)과 맞춘다 */
export const AC_VERIFICATION_RULES = `Acceptance criteria verification rules:
- Provide at least one acceptance criterion. Do not invent ids; the server assigns them.
- Choose verifyBy in this order of preference: "test" > "command" > "manual".
- "test": an automated test can assert it. check is a non-empty string, "<test file path> > <test name or pattern>". The test may not exist yet; name the test that should prove this criterion. Single line, no control or invisible characters.
- "command": one non-interactive shell command shows it. check is {"run", "judge"}.
  - run: ${AC_COMMAND_RUN_RULE}.
  - judge: ${AC_JUDGE_RULE}.
- "manual": only when human judgment is required (UX, copy, visual quality). Omit check.
  - humanEye: add true only when a person must look at the result to tell whether it is right, such as layout or motion. Evaluation does not succeed until a person approves it. Omit it when reading code or documents is enough. It is rejected on "test" and "command".`;

const BROWNFIELD_CHECK_RULE = `
- This is an existing project: prefer its existing test files, test runner and scripts in check.`;

/** evolve와 lateral 패치 프롬프트에 싣는 검증 방법 규칙 */
export const AC_PATCH_CHECK_RULE = `- acceptanceCriteria: for a kept criterion, omit verifyBy and check so the current values are preserved. For a modified criterion, omit them only if the current check still verifies the new sentence. Otherwise send the updated verifyBy and check. Never downgrade verifyBy to manual just to make a criterion pass
- acceptanceCriteria: when you add a check to a new or "manual" criterion, send verifyBy with it. A check without verifyBy is rejected there
- acceptanceCriteria: "test" requires check as a string "<test file path> > <test name>", "command" requires check as {"run": "<single-line command>", "judge": "exit-code" | "human"}, "manual" takes no check. Both forms are a single line with no control or invisible characters
- acceptanceCriteria: for "command", run is ${AC_COMMAND_RUN_RULE}. judge is ${AC_JUDGE_RULE}
- acceptanceCriteria: keep the id and "humanEye": true of a criterion that a person rejected or has not approved yet. You may reword it under the same id. A patch that drops it or its mark is rejected`;

export function buildSpecPrompt(
  topic: string,
  rounds: { question: string; response: string }[],
  projectType: 'greenfield' | 'brownfield',
): string {
  const history = rounds
    .map((r, i) => `Q${i + 1}: ${r.question}\nA${i + 1}: ${r.response}`)
    .join('\n\n');

  return `Generate a complete project specification (Spec) from this interview about: "${topic}" (${projectType} project)

Interview transcript:
${history}

Respond with ONLY a JSON object:
{
  "goal": "Clear, concise project goal",
  "constraints": ["constraint 1", "constraint 2", ...],
  "acceptanceCriteria": ${AC_JSON_EXAMPLE},
  "ontologySchema": {
    "entities": [{"name": "EntityName", "description": "what it is", "attributes": ["attr1", "attr2"]}],
    "relations": [{"from": "Entity1", "to": "Entity2", "type": "relationship_type"}]
  },
  "gestaltAnalysis": [
    {"principle": "closure|proximity|similarity|figure_ground|continuity", "finding": "what was discovered", "confidence": 0.0-1.0}
  ]
}

${AC_VERIFICATION_RULES}${projectType === 'brownfield' ? BROWNFIELD_CHECK_RULE : ''}`;
}
