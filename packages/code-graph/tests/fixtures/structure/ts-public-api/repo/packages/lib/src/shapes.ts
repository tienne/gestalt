export interface Circle {
  r: number;
  /** 그릴 때만 쓴다 */
  label?: string;
  readonly kind: 'circle';
  area(): number;
}
export interface Square {
  side: number;
}
export type Point = { x: number; y: number; z?: number };
export type Shape = Circle | Square;
