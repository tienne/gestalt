import { NodeKind } from '../types.js';
import type { AnalyzerPlugin, ParseResult } from '../types.js';
import { LineGraphBuilder } from './line-plugin.js';

function isTestFile(filePath: string): boolean {
  return (
    filePath.includes('Tests.swift') ||
    filePath.includes('Test.swift') ||
    filePath.includes('/Tests/')
  );
}

const FUNC_RE =
  /(?:override\s+|private\s+|public\s+|internal\s+|fileprivate\s+|open\s+|static\s+)?func\s+(\w+)\s*(?:<[^>]*>)?\s*\(/;
const CLASS_RE =
  /(?:final\s+|open\s+|public\s+|private\s+)?(?:class|struct|actor)\s+(\w+)(?:\s*:\s*([\w,<> ]+))?/;
const PROTOCOL_RE = /(?:public\s+)?protocol\s+(\w+)/;
const IMPORT_RE = /^import\s+(\w+)/;

export const swiftPlugin: AnalyzerPlugin = {
  language: 'swift',
  extensions: ['.swift'],

  parse(filePath: string, content: string): ParseResult {
    const graph = new LineGraphBuilder(filePath, content, isTestFile(filePath));
    const lines = content.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.trim();
      const lineNum = i + 1;

      const importMatch = IMPORT_RE.exec(line);
      if (importMatch) {
        graph.addImport(importMatch[1]!, lineNum);
        continue;
      }

      const protoMatch = PROTOCOL_RE.exec(line);
      if (protoMatch) {
        graph.addDeclaration(NodeKind.Type, protoMatch[1]!, lineNum);
        continue;
      }

      // Class / struct / actor
      const classMatch = CLASS_RE.exec(line);
      if (classMatch) {
        const nodeId = graph.addDeclaration(NodeKind.Class, classMatch[1]!, lineNum);
        // Inheritance (first conformance)
        const parentStr = classMatch[2];
        if (parentStr) {
          const firstParent = (parentStr.split(',')[0] ?? '').trim();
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
