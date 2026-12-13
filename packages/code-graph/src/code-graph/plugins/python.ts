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
const LEADING_SPACE_RE = /^\s*/;
const TRIPLE_QUOTE_RE = /"""|'''/g;

interface Scope {
  indent: number;
  /** 클래스면 노드 id, 함수면 null */
  classId: string | null;
}

export const pythonPlugin: AnalyzerPlugin = {
  language: 'python',
  extensions: ['.py'],

  parse(filePath: string, content: string): ParseResult {
    const graph = new LineGraphBuilder(filePath, content, isTestFile(filePath));
    const lines = content.split('\n');
    // 지금 줄을 감싸는 class와 def를 바깥부터 쌓는다
    const scopes: Scope[] = [];
    let inMultilineString = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const lineNum = i + 1;

      // 여러 줄 문자열 안의 줄은 들여쓰기가 코드 구조와 상관없어서 스코프를 닫지 않는다
      const startsInString = inMultilineString;
      if ((line.match(TRIPLE_QUOTE_RE)?.length ?? 0) % 2 === 1) {
        inMultilineString = !inMultilineString;
      }
      if (startsInString) continue;

      const trimmed = line.trim();
      if (trimmed === '' || trimmed.startsWith('#')) continue;
      const indent = LEADING_SPACE_RE.exec(line)![0].length;
      while (scopes.length > 0 && scopes[scopes.length - 1]!.indent >= indent) scopes.pop();
      const enclosing = scopes[scopes.length - 1];

      // 모듈 함수와 메서드까지만 본다. 함수 안에 든 중첩 함수는 건너뛴다
      const funcMatch = FUNC_RE.exec(line);
      if (funcMatch) {
        if (!enclosing || enclosing.classId) {
          graph.addDeclaration(NodeKind.Function, funcMatch[3]!, lineNum);
        }
        scopes.push({ indent, classId: null });
        continue;
      }

      const classMatch = CLASS_RE.exec(line);
      if (classMatch) {
        const nodeId = graph.addDeclaration(
          NodeKind.Class,
          classMatch[2]!,
          lineNum,
          enclosing?.classId ?? graph.fileNodeId,
        );
        scopes.push({ indent, classId: nodeId });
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
