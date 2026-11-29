import { describe, expect, it } from 'vitest';
import {
  isUnitFile,
  readFileDurations,
  renderTable,
  runSummary,
  slowUnitFiles,
  sortByDuration,
  warningLines,
  type FileDuration,
  type SummaryIo,
} from '../../scripts/slow-tests-summary.js';

const ROOT = '/repo';

function result(name: string, seconds: number, start = 1_000) {
  return { name: `${ROOT}/${name}`, startTime: start, endTime: start + seconds * 1000 };
}

describe('readFileDurations', () => {
  it('testResults에서 레포 기준 경로와 초 단위 시간을 뽑는다', () => {
    const report = {
      testResults: [result('tests/a.test.ts', 1.5), result('tests/b.test.ts', 0.2)],
    };
    expect(readFileDurations(report, ROOT)).toEqual([
      { file: 'tests/a.test.ts', seconds: 1.5 },
      { file: 'tests/b.test.ts', seconds: 0.2 },
    ]);
  });

  it('꼴이 틀린 항목과 testResults가 없는 리포트는 건너뛴다', () => {
    const report = {
      testResults: [null, { name: 'x.test.ts' }, { name: 3, startTime: 0, endTime: 1 }],
    };
    expect(readFileDurations(report, ROOT)).toEqual([]);
    expect(readFileDurations({}, ROOT)).toEqual([]);
    expect(readFileDurations(null, ROOT)).toEqual([]);
  });

  it('상대 경로는 그대로 두고 끝 시간이 앞서면 0초로 본다', () => {
    const report = { testResults: [{ name: 'tests/c.test.ts', startTime: 5_000, endTime: 4_000 }] };
    expect(readFileDurations(report, ROOT)).toEqual([{ file: 'tests/c.test.ts', seconds: 0 }]);
  });
});

describe('sortByDuration', () => {
  it('오래 걸린 순으로 놓고 시간이 같으면 경로 순이다', () => {
    const files: FileDuration[] = [
      { file: 'b.test.ts', seconds: 2 },
      { file: 'c.test.ts', seconds: 9 },
      { file: 'a.test.ts', seconds: 2 },
    ];
    expect(sortByDuration(files).map((f) => f.file)).toEqual([
      'c.test.ts',
      'a.test.ts',
      'b.test.ts',
    ]);
    expect(files[0]!.file).toBe('b.test.ts');
  });
});

describe('unit 경고 판정', () => {
  it('contract 접미사가 없는 파일만 unit이다', () => {
    expect(isUnitFile('tests/unit/a.test.ts')).toBe(true);
    expect(isUnitFile('tests/unit/a.contract.test.ts')).toBe(false);
  });

  it('5초를 넘는 unit 파일만 고르고 딱 5초나 contract 파일은 뺀다', () => {
    const files: FileDuration[] = [
      { file: 'tests/fast.test.ts', seconds: 4.9 },
      { file: 'tests/edge.test.ts', seconds: 5 },
      { file: 'tests/slow.test.ts', seconds: 6.2 },
      { file: 'tests/slower.test.ts', seconds: 12 },
      { file: 'tests/proc.contract.test.ts', seconds: 40 },
    ];
    expect(slowUnitFiles(files).map((f) => f.file)).toEqual([
      'tests/slower.test.ts',
      'tests/slow.test.ts',
    ]);
  });

  it('경고 줄은 파일 이름과 시간을 적은 ::warning 명령이다', () => {
    const lines = warningLines([
      { file: 'tests/slow.test.ts', seconds: 6.25 },
      { file: 'tests/ok.test.ts', seconds: 1 },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]!).toMatch(/^::warning file=tests\/slow\.test\.ts,title=[^:]+::/);
    expect(lines[0]!).toContain('tests/slow.test.ts가 6.3초 걸렸어요 (unit 기준 5초)');
  });

  it('경로의 구분자는 워크플로 명령을 깨지 않게 바꾼다', () => {
    const lines = warningLines([{ file: 'tests/a,b:c%.test.ts', seconds: 7 }]);
    expect(lines[0]!).toContain('file=tests/a%2Cb%3Ac%25.test.ts,title=');
  });
});

describe('renderTable', () => {
  it('상위 10개를 순위와 프로젝트, 시간으로 표에 적는다', () => {
    const files: FileDuration[] = Array.from({ length: 12 }, (_, i) => ({
      file: i === 0 ? 'tests/p.contract.test.ts' : `tests/f${i}.test.ts`,
      seconds: 20 - i,
    }));
    const table = renderTable(files);
    const rows = table.split('\n').filter((line) => /^\| \d+ \|/.test(line));
    expect(table).toContain('### 느린 테스트 파일 상위 10개');
    expect(rows).toHaveLength(10);
    expect(rows[0]!).toBe('| 1 | `tests/p.contract.test.ts` | contract | 20.0 |');
    expect(rows[9]!).toBe('| 10 | `tests/f9.test.ts` | unit | 11.0 |');
  });

  it('파일 결과가 없으면 안내 한 줄을 낸다', () => {
    expect(renderTable([])).toContain('JSON 리포트에 파일 결과가 없어요');
  });
});

describe('runSummary', () => {
  function io(files: Record<string, string>, summaryPath?: string) {
    const out: string[] = [];
    const summary: string[] = [];
    const value: SummaryIo = {
      root: ROOT,
      summaryPath,
      readText: (path) => files[path],
      appendSummary: (_path, text) => void summary.push(text),
      stdout: (line) => void out.push(line),
    };
    return { value, out, summary };
  }

  it('표는 요약 파일에 붙이고 경고 줄은 stdout에 낸다', () => {
    const report = JSON.stringify({
      testResults: [result('tests/slow.test.ts', 8), result('tests/x.contract.test.ts', 30)],
    });
    const { value, out, summary } = io({ 'r.json': report }, '/summary.md');
    runSummary('r.json', value);
    expect(summary).toHaveLength(1);
    expect(summary[0]!).toContain('| 1 | `tests/x.contract.test.ts` | contract | 30.0 |');
    expect(out).toHaveLength(1);
    expect(out[0]!.startsWith('::warning file=tests/slow.test.ts,')).toBe(true);
  });

  it('요약 파일이 없으면 표도 stdout에 낸다', () => {
    const report = JSON.stringify({ testResults: [result('tests/a.test.ts', 1)] });
    const { value, out } = io({ 'r.json': report });
    runSummary('r.json', value);
    expect(out[0]!).toContain('| 1 | `tests/a.test.ts` | unit | 1.0 |');
  });

  it('리포트가 없거나 깨져도 던지지 않고 안내만 남긴다', () => {
    const missing = io({});
    expect(() => runSummary('r.json', missing.value)).not.toThrow();
    expect(missing.out[0]!).toContain('r.json가 없어 건너뛰어요');

    const broken = io({ 'r.json': '{not json' }, '/summary.md');
    expect(() => runSummary('r.json', broken.value)).not.toThrow();
    expect(broken.out[0]!).toContain('요약을 만들지 못했어요');
    expect(broken.summary).toEqual([]);

    const noArg = io({});
    runSummary(undefined, noArg.value);
    expect(noArg.out[0]!).toContain('경로가 없어 건너뛰어요');
  });
});
