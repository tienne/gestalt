import { format, pad } from './util';

export function handler(v: number): string {
  return pad(format(v));
}
