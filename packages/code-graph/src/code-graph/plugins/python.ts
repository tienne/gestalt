import { basename } from 'node:path';
import { NodeKind } from '../types.js';
import type { AnalyzerPlugin, ParseResult } from '../types.js';
import { LineGraphBuilder } from './line-plugin.js';

function isTestFile(filePath: string): boolean {
  const name = basename(filePath);
  return (
    name.startsWith('test_') ||
    name.endsWith('_test.py') ||
    filePath.includes('__tests__') ||
    filePath.includes('/tests/') ||
    filePath.includes('.test.')
  );
}

const FUNC_RE = /^(\s*)(async\s+)?def\s+(\w+)\s*\(/;
const CLASS_RE = /^(\s*)class\s+(\w+)(?:\s*\(([^)]*)\))?:/;
const IMPORT_RE = /^(?:import\s+(\S+)|from\s+(\S+)\s+import\s+)/;

export const pythonPlugin: AnalyzerPlugin = {
  language: 'python',
  extensions: ['.py'],

  parse(filePath: string, content: string): ParseResult {
    const graph = new LineGraphBuilder(filePath, content, isTestFile(filePath));
    const lines = content.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const lineNum = i + 1;

      // 모듈 함수와 메서드까지만 본다. 들여쓰기가 더 깊은 중첩 함수는 건너뛴다
      const funcMatch = FUNC_RE.exec(line);
      if (funcMatch) {
        const indent = funcMatch[1]!.length;
        if (indent === 0 || indent === 4) {
          graph.addDeclaration(NodeKind.Function, funcMatch[3]!, lineNum);
        }
        continue;
      }

      const classMatch = CLASS_RE.exec(line);
      if (classMatch) {
        const nodeId = graph.addDeclaration(NodeKind.Class, classMatch[2]!, lineNum);
        const parents = classMatch[3];
        if (parents) {
          for (const raw of parents.split(',')) {
            const parent = raw.trim();
            if (parent && parent !== 'object') graph.addInherits(nodeId, parent, lineNum);
          }
        }
        continue;
      }

      // Import (relative: from . import or from .module import)
      const importMatch = IMPORT_RE.exec(line);
      if (importMatch) {
        const fromModule = importMatch[2];
        if (fromModule && (fromModule.startsWith('.') || fromModule.startsWith('/'))) {
          graph.addImport(fromModule, lineNum);
        }
      }
    }

    return graph.result();
  },
};
