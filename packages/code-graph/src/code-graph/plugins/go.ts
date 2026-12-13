import { basename } from 'node:path';
import { NodeKind } from '../types.js';
import type { AnalyzerPlugin, ParseResult } from '../types.js';
import { LineGraphBuilder } from './line-plugin.js';

function isTestFile(filePath: string): boolean {
  return basename(filePath).endsWith('_test.go') || filePath.includes('/testdata/');
}

// Regex for top-level func and method declarations (들여쓴 선언도 잡는다)
const FUNC_RE = /^\s*func\s+(?:\(\s*\w+\s+\*?\w+\s*\)\s+)?(\w+)\s*\(/;
// type declaration
const TYPE_RE = /^type\s+(\w+)\s+(struct|interface)/;
// import single line. 경로 앞에 별칭(alias, _, .)이 올 수 있다
const IMPORT_SINGLE_RE = /^import\s+(?:[\w.]+\s+)?"([^"]+)"/;
// inside import block
const IMPORT_BLOCK_ENTRY_RE = /^\s*(?:[\w.]+\s+)?"([^"]+)"/;

// 표준 라이브러리처럼 경로에 /가 없는 패키지는 엣지를 잇지 않는다
function addImport(graph: LineGraphBuilder, mod: string, line: number): void {
  if (mod.includes('/')) graph.addImport(mod, line);
}

export const goPlugin: AnalyzerPlugin = {
  language: 'go',
  extensions: ['.go'],

  parse(filePath: string, content: string): ParseResult {
    const graph = new LineGraphBuilder(filePath, content, isTestFile(filePath));
    const lines = content.split('\n');
    let inImportBlock = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const lineNum = i + 1;

      if (line.trim() === 'import (') {
        inImportBlock = true;
        continue;
      }
      if (inImportBlock) {
        if (line.trim() === ')') {
          inImportBlock = false;
        } else {
          const m = IMPORT_BLOCK_ENTRY_RE.exec(line);
          if (m) addImport(graph, m[1]!, lineNum);
        }
        continue;
      }

      const singleImport = IMPORT_SINGLE_RE.exec(line);
      if (singleImport) {
        addImport(graph, singleImport[1]!, lineNum);
        continue;
      }

      const funcMatch = FUNC_RE.exec(line);
      if (funcMatch) {
        graph.addDeclaration(NodeKind.Function, funcMatch[1]!, lineNum);
        continue;
      }

      const typeMatch = TYPE_RE.exec(line);
      if (typeMatch) {
        const kind = typeMatch[2]! === 'struct' ? NodeKind.Class : NodeKind.Type;
        graph.addDeclaration(kind, typeMatch[1]!, lineNum);
      }
    }

    return graph.result();
  },
};
