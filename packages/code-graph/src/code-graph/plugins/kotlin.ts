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

const FUNC_RE =
  /(?:override\s+|suspend\s+|inline\s+|private\s+|internal\s+|public\s+|protected\s+)*fun\s+(\w+)\s*(?:<[^>]*>)?\s*\(/;
const CLASS_RE =
  /(?:data\s+|sealed\s+|abstract\s+|open\s+|inner\s+)?(?:class|object|interface)\s+(\w+)(?:\s*(?::\s*([\w<>, ]+))?)?/;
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
        const pkg = importMatch[1]!;
        if (pkg.includes('.')) graph.addImport(pkg.replace(DOT_RE, '/'), lineNum);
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
