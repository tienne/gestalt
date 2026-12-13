import { basename } from 'node:path';
import { NodeKind } from '../types.js';
import type { AnalyzerPlugin, ParseResult } from '../types.js';
import { LineGraphBuilder } from './line-plugin.js';

function isTestFile(filePath: string): boolean {
  return (
    filePath.includes('/tests/') || filePath.includes('/test/') || basename(filePath) === 'tests.rs'
  );
}

const FUNC_RE = /^(?:pub\s+)?(?:async\s+)?fn\s+(\w+)\s*(?:<[^>]*>)?\s*\(/;
const STRUCT_RE = /^(?:pub\s+)?struct\s+(\w+)/;
const ENUM_RE = /^(?:pub\s+)?enum\s+(\w+)/;
const TRAIT_RE = /^(?:pub\s+)?trait\s+(\w+)/;
const USE_RE = /^use\s+([\w:]+)/;
const PATH_SEP_RE = /::/g;

export const rustPlugin: AnalyzerPlugin = {
  language: 'rust',
  extensions: ['.rs'],

  parse(filePath: string, content: string): ParseResult {
    // Rust test files have #[cfg(test)] or are in tests/ directories
    const isTest = isTestFile(filePath) || content.includes('#[cfg(test)]');
    const graph = new LineGraphBuilder(filePath, content, isTest);
    const lines = content.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.trim();
      const lineNum = i + 1;

      const useMatch = USE_RE.exec(line);
      if (useMatch) {
        const mod = useMatch[1]!;
        if (mod.startsWith('crate::') || mod.startsWith('super::') || mod.startsWith('self::')) {
          graph.addImport(mod.replace(PATH_SEP_RE, '/'), lineNum);
        }
        continue;
      }

      const funcMatch = FUNC_RE.exec(line);
      if (funcMatch) {
        graph.addDeclaration(NodeKind.Function, funcMatch[1]!, lineNum);
        continue;
      }

      const structMatch = STRUCT_RE.exec(line);
      if (structMatch) {
        graph.addDeclaration(NodeKind.Class, structMatch[1]!, lineNum);
        continue;
      }

      const enumMatch = ENUM_RE.exec(line);
      if (enumMatch) {
        graph.addDeclaration(NodeKind.Type, enumMatch[1]!, lineNum);
        continue;
      }

      // Trait (interface-like)
      const traitMatch = TRAIT_RE.exec(line);
      if (traitMatch) graph.addDeclaration(NodeKind.Type, traitMatch[1]!, lineNum);
    }

    return graph.result();
  },
};
