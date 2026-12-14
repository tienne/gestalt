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
const LINE_COMMENT = '//';
const BLOCK_COMMENT_OPEN = '/*';
const BLOCK_COMMENT_CLOSE = '*/';
const TEXT_BLOCK = '"""';

export const javaPlugin: AnalyzerPlugin = {
  language: 'java',
  extensions: ['.java'],

  parse(filePath: string, content: string): ParseResult {
    const graph = new LineGraphBuilder(filePath, content, isTestFile(filePath));
    const lines = content.split('\n');
    let currentClassId: string | null = null;
    let inBlockComment = false;
    // 텍스트 블록(""")은 여러 줄에 걸치므로 줄이 바뀌어도 안에 있는지 이어서 본다
    let inTextBlock = false;

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]!;
      const lineNum = i + 1;

      // 주석 처리한 선언이 노드로 잡히지 않게 주석을 걷어낸 코드만 본다.
      // 문자열과 문자 리터럴, 텍스트 블록 안의 // 나 /* 는 주석으로 보지 않는다("image/*")
      let code = '';
      let quote: string | null = null;
      for (let j = 0; j < raw.length; j++) {
        const ch = raw[j]!;
        if (inTextBlock) {
          code += ch;
          if (ch === '\\') {
            code += raw[j + 1] ?? '';
            j++;
          } else if (raw.startsWith(TEXT_BLOCK, j)) {
            code += TEXT_BLOCK.slice(1);
            j += TEXT_BLOCK.length - 1;
            inTextBlock = false;
          }
          continue;
        }
        if (inBlockComment) {
          if (raw.startsWith(BLOCK_COMMENT_CLOSE, j)) {
            inBlockComment = false;
            j++;
          }
          continue;
        }
        if (quote) {
          code += ch;
          if (ch === '\\') {
            code += raw[j + 1] ?? '';
            j++;
          } else if (ch === quote) {
            quote = null;
          }
          continue;
        }
        if (raw.startsWith(LINE_COMMENT, j)) break;
        if (raw.startsWith(BLOCK_COMMENT_OPEN, j)) {
          inBlockComment = true;
          code += ' ';
          j++;
          continue;
        }
        if (raw.startsWith(TEXT_BLOCK, j)) {
          inTextBlock = true;
          code += TEXT_BLOCK;
          j += TEXT_BLOCK.length - 1;
          continue;
        }
        if (ch === '"' || ch === "'") quote = ch;
        code += ch;
      }
      const line = code.trim();
      if (line === '') continue;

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
