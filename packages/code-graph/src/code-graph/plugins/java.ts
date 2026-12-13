import { NodeKind } from '../types.js';
import type { AnalyzerPlugin, ParseResult } from '../types.js';
import { LineGraphBuilder } from './line-plugin.js';

function isTestFile(filePath: string): boolean {
  return (
    filePath.includes('Test.java') || filePath.includes('/test/') || filePath.includes('/tests/')
  );
}

const CLASS_RE =
  /(?:public\s+|private\s+|protected\s+|abstract\s+|final\s+)*(?:class|enum)\s+(\w+)(?:\s+extends\s+(\w+))?(?:\s+implements\s+([\w,\s]+))?/;
const INTERFACE_RE = /(?:public\s+)?interface\s+(\w+)/;
const METHOD_RE =
  /(?:public|private|protected|static|final|abstract|synchronized|native|default)\s+[\w<>[\]]+\s+(\w+)\s*\(/;
const IMPORT_RE = /^import\s+(?:static\s+)?([\w.]+);/;
const DOT_RE = /\./g;
const INLINE_BLOCK_COMMENT_RE = /\/\*.*?\*\//g;
const BLOCK_COMMENT_OPEN = '/*';
const BLOCK_COMMENT_CLOSE = '*/';

export const javaPlugin: AnalyzerPlugin = {
  language: 'java',
  extensions: ['.java'],

  parse(filePath: string, content: string): ParseResult {
    const graph = new LineGraphBuilder(filePath, content, isTestFile(filePath));
    const lines = content.split('\n');
    let currentClassId: string | null = null;
    let inBlockComment = false;

    for (let i = 0; i < lines.length; i++) {
      let line = lines[i]!.trim();
      const lineNum = i + 1;

      // 주석 처리한 선언이 노드로 잡히지 않게 /* */ 구간과 // 줄은 빼고 본다
      if (inBlockComment) {
        const close = line.indexOf(BLOCK_COMMENT_CLOSE);
        if (close === -1) continue;
        line = line.slice(close + BLOCK_COMMENT_CLOSE.length);
        inBlockComment = false;
      }
      line = line.replace(INLINE_BLOCK_COMMENT_RE, '');
      const open = line.indexOf(BLOCK_COMMENT_OPEN);
      if (open !== -1) {
        line = line.slice(0, open);
        inBlockComment = true;
      }
      line = line.trim();
      if (line.startsWith('//')) continue;

      const importMatch = IMPORT_RE.exec(line);
      if (importMatch) {
        graph.addImport(importMatch[1]!.replace(DOT_RE, '/'), lineNum);
        continue;
      }

      const ifaceMatch = INTERFACE_RE.exec(line);
      if (ifaceMatch) {
        currentClassId = graph.addDeclaration(NodeKind.Type, ifaceMatch[1]!, lineNum);
        continue;
      }

      const classMatch = CLASS_RE.exec(line);
      if (classMatch) {
        currentClassId = graph.addDeclaration(NodeKind.Class, classMatch[1]!, lineNum);
        const parent = classMatch[2];
        if (parent) graph.addInherits(currentClassId, parent, lineNum);
        continue;
      }

      // Method (only inside a class)
      if (currentClassId) {
        const methodMatch = METHOD_RE.exec(line);
        if (methodMatch && !line.includes('class ') && !line.includes('interface ')) {
          const name = methodMatch[1]!;
          if (name !== 'if' && name !== 'while' && name !== 'for' && name !== 'return') {
            graph.addDeclaration(NodeKind.Function, name, lineNum, currentClassId);
          }
        }
      }
    }

    return graph.result();
  },
};
