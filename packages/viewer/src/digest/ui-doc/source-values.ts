import { createHash } from 'node:crypto';
import { cellNumber, type LensSource } from '../lens-source.js';
import { sourceNumbersIn } from '../lint-lens.js';
import type { Transcript } from '../schema.js';

const MAX_HINTS = 3;

export type SourceLookup =
  | { ok: true; value: string | number; label: string; unit: number }
  | { ok: false; message: string };

/** src()와 숫자 대조가 보는 원문. 표 칸과 문단만 읽는다 */
export class SourceValues {
  private readonly known = new Set<number>();
  private readonly ocrPages: Set<number>;
  private hashed?: string;

  constructor(
    private readonly transcript: Transcript,
    private readonly source: LensSource | null,
  ) {
    this.ocrPages = new Set(
      source?.pages.filter((p) => p.textMethod === 'ocr').map((p) => p.n) ?? [],
    );
    transcript.segments.forEach((_, i) =>
      this.paragraphNumbers(i).forEach((n) => this.known.add(n)),
    );
    source?.tables.forEach((t) =>
      t.rows.flat().forEach((c) => sourceNumbersIn(c).forEach((n) => this.known.add(n))),
    );
  }

  /** 글자를 그림에서 읽어 낸 쪽의 숫자는 틀릴 수 있어 근거로 치지 않는다 */
  private paragraphNumbers(i: number): number[] {
    const s = this.transcript.segments[i];
    if (!s || (s.page !== undefined && this.ocrPages.has(s.page))) return [];
    return sourceNumbersIn(s.text);
  }

  has(n: number): boolean {
    return this.known.has(Math.abs(n));
  }

  /** 이 숫자가 나온 자리. 진단이 고칠 식을 바로 보여 주는 데 쓴다 */
  suggest(n: number): string[] {
    const v = Math.abs(n);
    const out: string[] = [];
    for (const t of this.source?.tables ?? []) {
      t.rows.forEach((row, r) =>
        row.forEach((c, k) => {
          if (Math.abs(cellNumber(c) ?? NaN) === v) out.push(`src("${t.id}.r${r}.c${k}")`);
        }),
      );
    }
    this.transcript.segments.forEach((_, i) => {
      if (this.paragraphNumbers(i).includes(v)) out.push(`src("p${i}", ${v})`);
    });
    return out.slice(0, MAX_HINTS);
  }

  lookup(address: string, value?: number): SourceLookup {
    const p = /^p(\d+)$/.exec(address);
    if (p) {
      const i = Number(p[1]);
      const segment = this.transcript.segments[i];
      if (!segment) {
        const last = this.transcript.segments.length - 1;
        return { ok: false, message: `${address} 문단이 없다. 문단 번호는 p0~p${last}다` };
      }
      if (value === undefined) {
        return { ok: false, message: `문단은 숫자를 같이 적는다: src("${address}", 숫자)` };
      }
      if (!this.paragraphNumbers(i).includes(Math.abs(value))) {
        const near = this.suggest(value);
        const found = [...new Set(this.paragraphNumbers(i))].slice(0, 12).join(', ');
        return {
          ok: false,
          message: `${address} 문단에 ${value}이(가) 없다. ${near.length ? `이 숫자가 있는 자리: ${near.join(', ')}` : `이 문단의 숫자: ${found || '없음'}`}`,
        };
      }
      return { ok: true, value, label: `${i}번 문단`, unit: i };
    }
    const cell = /^([a-z][a-z0-9-]*)\.r(\d+)\.c(\d+)$/i.exec(address);
    if (!cell) {
      return {
        ok: false,
        message: `주소 꼴이 틀렸다: "${address}". 표 칸은 "t2.r3.c1", 문단은 "p12"로 적는다`,
      };
    }
    const table = this.source?.tables.find((t) => t.id === cell[1]);
    if (!table) {
      const ids = this.source?.tables.map((t) => t.id).join(', ');
      return {
        ok: false,
        message: `${cell[1]} 표가 없다. ${ids ? `있는 표: ${ids}` : '이 글에는 표가 없으니 문단 주소 src("p12", 숫자)를 쓴다'}`,
      };
    }
    const text = table.rows[Number(cell[2])]?.[Number(cell[3])];
    if (text === undefined) {
      return {
        ok: false,
        message: `${address} 칸이 없다. ${table.id}는 r0~r${table.rows.length - 1}, c0~c${(table.rows[0]?.length ?? 1) - 1}이고 r0이 머리줄이다`,
      };
    }
    return {
      ok: true,
      value: cellNumber(text) ?? text,
      label: `표 ${table.number} ${address}`,
      unit: table.unit,
    };
  }

  /** 인용할 수 있는 자리인지. 문단, 표, 표의 줄, 칸을 받는다 */
  exists(address: string): boolean {
    const p = /^p(\d+)$/.exec(address);
    if (p) return Number(p[1]) < this.transcript.segments.length;
    const m = /^([a-z][a-z0-9-]*?)(?:\.r(\d+)(?:\.c(\d+))?)?$/i.exec(address);
    const table = m && this.source?.tables.find((t) => t.id === m[1]);
    if (!table) return false;
    if (m[2] === undefined) return true;
    const row = table.rows[Number(m[2])];
    return !!row && (m[3] === undefined || row[Number(m[3])] !== undefined);
  }

  /** 문단이나 표 칸 하나에 적힌 숫자. 없는 자리면 undefined */
  numbersAt(address: string): number[] | undefined {
    const p = /^p(\d+)$/.exec(address);
    if (p) return this.paragraphNumbers(Number(p[1]));
    const cell = /^([a-z][a-z0-9-]*)\.r(\d+)\.c(\d+)$/i.exec(address);
    const table = cell && this.source?.tables.find((t) => t.id === cell[1]);
    const text = table?.rows[Number(cell![2])]?.[Number(cell![3])];
    return text === undefined ? undefined : sourceNumbersIn(text).map(Math.abs);
  }

  /** 문단 글과 표가 하나라도 바뀌면 달라진다 */
  hash(): string {
    this.hashed ??= createHash('sha256')
      .update(
        JSON.stringify([
          this.transcript.segments.map((s) => s.text),
          this.source?.tables.map((t) => [t.id, t.rows]) ?? [],
        ]),
      )
      .digest('hex');
    return this.hashed;
  }

  rowCount(tableId: string): number | undefined {
    return this.source?.tables.find((t) => t.id === tableId)?.rows.length;
  }
}
