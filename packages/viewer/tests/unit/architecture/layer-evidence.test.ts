import { describe, expect, it } from 'vitest';
import { judgeLayers } from '#viewer/architecture/layer-evidence.js';
import { matchStack, type StackSignals } from '#viewer/architecture/stack-match.js';

function judge(signals: StackSignals, imports: Parameters<typeof judgeLayers>[0]['imports'] = []) {
  return judgeLayers({ stack: matchStack(signals), imports });
}

describe('레이어 증거', () => {
  it('증거가 없으면 ui와 server 레이어를 붙이지 않는다', () => {
    const j = judge({ npm: [{ name: 'lodash', source: 'package.json' }], files: ['README.md'] });
    expect(j.layers).toEqual([]);
    expect(j.evidence.ui).toEqual([]);
    expect(j.evidence.server).toEqual([]);
  });

  it('html 파일이나 cmd/ 폴더 같은 파일 모양만으로는 ui와 server 레이어를 붙이지 않는다', () => {
    const j = judge({ files: ['index.html', 'cmd/main.go', 'public/app.html'] });
    expect(j.layers).toEqual([]);
    expect(j.evidence.ui).toEqual([]);
    expect(j.evidence.server).toEqual([]);
  });

  it('매니페스트 의존성으로 붙이면 어떤 매처와 파일로 붙였는지 남긴다', () => {
    const j = judge({
      npm: [
        { name: 'react', source: 'web/package.json' },
        { name: 'express', source: 'api/package.json' },
      ],
    });
    expect(j.layers).toEqual(['ui', 'server']);
    expect(j.evidence.ui).toContainEqual({
      layer: 'ui',
      evidenceType: 'manifest',
      evidenceSource: 'web/package.json',
      tool: 'react',
      matcher: 'npm:react',
    });
    expect(j.evidence.server).toContainEqual(
      expect.objectContaining({
        evidenceType: 'manifest',
        evidenceSource: 'api/package.json',
        tool: 'express',
      }),
    );
  });

  it('개발 의존성만 있으면 증거로 치지 않는다', () => {
    const j = judge({ npm: [{ name: 'react', source: 'package.json', dev: true }] });
    expect(j.layers).toEqual([]);
  });

  it('소스 import로 붙이면 import한 파일을 근거로 남긴다', () => {
    const j = judge({}, [
      { file: 'server/app.py', specifier: 'flask' },
      { file: 'web/src/main.tsx', specifier: 'react-dom/client' },
    ]);
    expect(j.layers).toEqual(['ui', 'server']);
    expect(j.evidence.server).toContainEqual(
      expect.objectContaining({
        evidenceType: 'import',
        evidenceSource: 'server/app.py',
        tool: 'flask',
      }),
    );
    expect(j.evidence.ui).toContainEqual(
      expect.objectContaining({
        evidenceType: 'import',
        evidenceSource: 'web/src/main.tsx',
        tool: 'react',
      }),
    );
  });

  it('pip 배포 이름과 import 이름이 다른 패키지는 표로 잇는다', () => {
    const j = judge({}, [{ file: 'bot/realtime.py', specifier: 'socketio' }]);
    expect(j.evidence.server).toContainEqual(
      expect.objectContaining({ evidenceType: 'import', tool: 'socketio' }),
    );
  });

  it('테스트와 문서, 예제 파일의 import는 증거로 치지 않는다', () => {
    const j = judge({}, [
      { file: 'tests/app.test.ts', specifier: 'express' },
      { file: 'src/app.spec.tsx', specifier: 'react' },
      { file: 'docs/demo.tsx', specifier: 'react' },
      { file: 'examples/server.py', specifier: 'flask' },
      { file: 'api/test_routes.py', specifier: 'flask' },
    ]);
    expect(j.layers).toEqual([]);
  });

  it('상대 경로와 node 내장 모듈은 패키지로 보지 않는다', () => {
    const j = judge({}, [
      { file: 'src/a.ts', specifier: './react' },
      { file: 'src/b.ts', specifier: 'node:http' },
    ]);
    expect(j.layers).toEqual([]);
  });
});
