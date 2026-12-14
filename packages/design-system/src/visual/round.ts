/** 소수 둘째 자리 반올림. SVG 좌표와 대비율, 초 단위 시각을 짧게 적을 때 쓴다 */
export const round2 = (n: number): number => Math.round(n * 100) / 100;
