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
    // 열려 있는 여러 줄 문자열의 구분자(""" 또는 ''')
    let openTriple: string | null = null;
    // 여러 줄에 걸친 def 머리줄에서 아직 안 닫힌 괄호 수
    let headerDepth = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const lineNum = i + 1;

      // 문자열과 # 주석 밖의 글자만 보며 여러 줄 문자열 상태와 괄호 수를 센다.
      // 닫는 구분자는 연 것과 같은 종류만 인정한다
      const startsInString = openTriple !== null;
      let quote: string | null = null;
      let parenDelta = 0;
      for (let j = 0; j < line.length; j++) {
        const ch = line[j]!;
        if (openTriple || quote) {
          if (ch === '\\') {
            j++;
          } else if (openTriple && line.startsWith(openTriple, j)) {
            j += openTriple.length - 1;
            openTriple = null;
          } else if (ch === quote) {
            quote = null;
          }
          continue;
        }
        if (ch === '#') break;
        if (ch === '"' || ch === "'") {
          const triple = ch.repeat(3);
          if (line.startsWith(triple, j)) {
            openTriple = triple;
            j += triple.length - 1;
          } else {
            quote = ch;
          }
        } else if (ch === '(') {
          parenDelta++;
        } else if (ch === ')') {
          parenDelta--;
        }
      }

      // def 머리줄이 이어지는 줄(  a: int,  ) -> int:)은 들여쓰기로 스코프를 닫지 않는다
      if (headerDepth > 0) {
        headerDepth = Math.max(0, headerDepth + parenDelta);
        continue;
      }
      // 여러 줄 문자열 안의 줄은 들여쓰기가 코드 구조와 상관없어서 스코프를 닫지 않는다
      if (startsInString) continue;

      const trimmed = line.trim();
      if (trimmed === '' || trimmed.startsWith('#')) continue;
      const indent = LEADING_SPACE_RE.exec(line)![0].length;
      while (scopes.length > 0 && scopes[scopes.length - 1]!.indent >= indent) scopes.pop();
      const enclosing = scopes[scopes.length - 1];

      // 모듈 함수와 메서드를 잡는다. 4칸 들여쓴 def는 함수 안에 들어 있어도 예전처럼 잡고
      // 메서드 안의 함수처럼 그보다 깊은 중첩 함수는 건너뛴다
      const funcMatch = FUNC_RE.exec(line);
      if (funcMatch) {
        if (!enclosing || enclosing.classId || indent === 4) {
          graph.addDeclaration(NodeKind.Function, funcMatch[3]!, lineNum);
        }
        scopes.push({ indent, classId: null });
        headerDepth = Math.max(0, parenDelta);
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
