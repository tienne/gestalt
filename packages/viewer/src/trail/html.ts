/** 글자와 속성 값 양쪽에 넣어도 되게 바꾼다 */
export function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 세션 ID 앞 여덟 글자. 목록에서 줄을 덜 차지하게 줄이고 전체는 title로 남긴다 */
export function shortId(id: string): string {
  return id.length > 8 ? id.slice(0, 8) : id;
}

/** 스크립트가 꺼진 정지 화면에서 보일 갱신 시각. AGO_JS가 돌면 상대 시간으로 바뀐다 */
export function stampLabel(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  return new Date(t).toISOString().slice(0, 16).replace('T', ' ');
}

/** style과 좌표 속성에 넣을 숫자. NaN이나 Infinity가 마크업에 그대로 새지 않게 0으로 둔다 */
export function finite(n: number): number {
  return Number.isFinite(n) ? n : 0;
}
