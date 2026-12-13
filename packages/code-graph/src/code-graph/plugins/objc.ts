import { dirname, resolve } from 'node:path';
import { NodeKind } from '../types.js';
import type { AnalyzerPlugin, ParseResult } from '../types.js';
import { LineGraphBuilder } from './line-plugin.js';

function isTestFile(filePath: string): boolean {
  return (
    filePath.includes('Test.m') || filePath.includes('Tests.m') || filePath.includes('/Tests/')
  );
}

// @interface ClassName : ParentClass
const INTERFACE_RE = /^@interface\s+(\w+)(?:\s*:\s*(\w+))?/;
// @implementation ClassName
const IMPLEMENTATION_RE = /^@implementation\s+(\w+)/;
// - (ReturnType)methodName or + (ReturnType)methodName
const METHOD_RE = /^[+-]\s*\(\s*[\w*\s]+\s*\)\s*(\w+)/;
// #import "Header.h" or #import <Framework/Header.h>
const IMPORT_RE = /^#import\s+(?:"([^"]+)"|<([^>]+)>)/;

export const objcPlugin: AnalyzerPlugin = {
  language: 'objective-c',
  extensions: ['.m', '.h'],

  parse(filePath: string, content: string): ParseResult {
    const graph = new LineGraphBuilder(filePath, content, isTestFile(filePath));
    const lines = content.split('\n');
    // 클래스 id를 모아 둔다. @implementation이 같은 파일의 @interface 노드를 다시 쓰는지 가리는 데 쓴다.
    const classIds = new Set<string>();
    // @interface에서 선언하고 @implementation에서 다시 나온 메서드를 노드 하나로 남기려고 클래스별로 본 이름을 모은다
    const seenMethods = new Set<string>();
    let currentClassId: string | null = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.trim();
      const lineNum = i + 1;

      const importMatch = IMPORT_RE.exec(line);
      if (importMatch) {
        const local = importMatch[1];
        const framework = importMatch[2];
        if (local) {
          // Local header — resolve relative to current file's directory
          graph.addImport(resolve(dirname(filePath), local), lineNum);
        } else if (framework) {
          graph.addImport(framework, lineNum);
        }
        continue;
      }

      // @interface (class declaration)
      const ifaceMatch = INTERFACE_RE.exec(line);
      if (ifaceMatch) {
        currentClassId = graph.addDeclaration(NodeKind.Class, ifaceMatch[1]!, lineNum);
        classIds.add(currentClassId);
        const parent = ifaceMatch[2];
        if (parent) graph.addInherits(currentClassId, parent, lineNum);
        continue;
      }

      // @implementation — reuse or create the class node
      const implMatch = IMPLEMENTATION_RE.exec(line);
      if (implMatch) {
        const name = implMatch[1]!;
        currentClassId = graph.idOf(NodeKind.Class, name);
        if (!classIds.has(currentClassId)) {
          classIds.add(currentClassId);
          graph.addDeclaration(NodeKind.Class, name, lineNum);
        }
        continue;
      }

      if (line === '@end') {
        currentClassId = null;
        continue;
      }

      if (currentClassId) {
        const methodMatch = METHOD_RE.exec(line);
        if (methodMatch) {
          const name = methodMatch[1]!;
          const key = `${currentClassId}:${name}`;
          if (!seenMethods.has(key)) {
            seenMethods.add(key);
            graph.addDeclaration(NodeKind.Function, name, lineNum, currentClassId);
          }
        }
      }
    }

    return graph.result();
  },
};
