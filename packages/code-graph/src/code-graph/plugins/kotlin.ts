import { NodeKind } from '../types.js';
import type { AnalyzerPlugin, ParseResult } from '../types.js';
import { LineGraphBuilder } from './line-plugin.js';

function isTestFile(filePath: string): boolean {
  return (
    filePath.includes('Test.kt') ||
    filePath.includes('/test/') ||
    filePath.includes('/androidTest/')
  );
}

// 타입 매개변수는 이름 앞(fun <T> name)에도 올 수 있다. 꺾쇠 중첩은 한 단계(<T : Comparable<T>>)까지 읽는다
const FUNC_RE =
  /(?:override\s+|suspend\s+|inline\s+|private\s+|internal\s+|public\s+|protected\s+)*fun\s+(?:<(?:[^<>]|<[^<>]*>)*>\s*)?(\w+)\s*(?:<(?:[^<>]|<[^<>]*>)*>)?\s*\(/;
// 이름 뒤의 타입 매개변수와 주 생성자(class X<T> private constructor(...))를 건너뛰고 상위 타입을 읽는다.
// 꺾쇠와 괄호 중첩은 한 단계((f: (Int) -> Unit))까지 읽는다
const CLASS_RE =
  /(?:data\s+|sealed\s+|abstract\s+|open\s+|inner\s+)?(?:class|object|interface)\s+(\w+)(?:\s*<(?:[^<>]|<[^<>]*>)*>)?(?:\s*(?:(?:@\w+|private|internal|public|protected)\s+)*constructor)?(?:\s*\((?:[^()]|\([^()]*\))*\))?(?:\s*(?::\s*([\w<>, ]+))?)?/;
const IMPORT_RE = /^import\s+([\w.]+)/;
const DOT_RE = /\./g;
const CTOR_ARGS_RE = /\(.*\)/;

export const kotlinPlugin: AnalyzerPlugin = {
  language: 'kotlin',
  extensions: ['.kt', '.kts'],

  parse(filePath: string, content: string): ParseResult {
    const graph = new LineGraphBuilder(filePath, content, isTestFile(filePath));
    const lines = content.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.trim();
      const lineNum = i + 1;

      const importMatch = IMPORT_RE.exec(line);
      if (importMatch) {
        graph.addImport(importMatch[1]!.replace(DOT_RE, '/'), lineNum);
        continue;
      }

      // Class / object / interface
      const classMatch = CLASS_RE.exec(line);
      if (classMatch && !line.startsWith('//')) {
        const nodeId = graph.addDeclaration(NodeKind.Class, classMatch[1]!, lineNum);
        // Inheritance (first part before comma = superclass)
        const parentStr = classMatch[2];
        if (parentStr) {
          const firstParent = (parentStr.split(',')[0] ?? '')
            .trim()
            .replace(CTOR_ARGS_RE, '')
            .trim();
          if (firstParent) graph.addInherits(nodeId, firstParent, lineNum);
        }
        continue;
      }

      const funcMatch = FUNC_RE.exec(line);
      if (funcMatch) graph.addDeclaration(NodeKind.Function, funcMatch[1]!, lineNum);
    }

    return graph.result();
  },
};
