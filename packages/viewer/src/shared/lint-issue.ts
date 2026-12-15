export type LintSeverity = 'error' | 'warning';

/** digest, PRD 뷰, 렌즈, 온보딩 lint가 같이 내는 이슈 */
export interface LintIssue {
  path: string;
  severity: LintSeverity;
  code: string;
  message: string;
  /** PRD 뷰가 이슈를 블록에 붙일 때만 쓴다 */
  blockId?: string;
}

export const errorsOf = <T extends { severity: LintSeverity }>(issues: readonly T[]): T[] =>
  issues.filter((i) => i.severity === 'error');

export const warningsOf = <T extends { severity: LintSeverity }>(issues: readonly T[]): T[] =>
  issues.filter((i) => i.severity === 'warning');
