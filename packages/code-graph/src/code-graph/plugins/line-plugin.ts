import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { EdgeKind, NodeKind } from '../types.js';
import type { CodeGraphEdge, CodeGraphNode, ParseResult } from '../types.js';

export type DeclarationKind = NodeKind.Function | NodeKind.Class | NodeKind.Type;

const ID_PREFIX: Record<DeclarationKind, string> = {
  [NodeKind.Function]: 'function',
  [NodeKind.Class]: 'class',
  [NodeKind.Type]: 'type',
};

/**
 * 줄 단위 정규식으로 파싱하는 언어 플러그인이 같이 쓰는 노드와 엣지 모음.
 * 파일 노드를 먼저 넣고 선언 노드와 CONTAINS, IMPORTS_FROM, INHERITS 엣지를 더한다.
 * 같은 선언이 다시 나오면 노드는 또 넣고 엣지는 종류와 양끝이 같으면 한 번만 넣는다.
 * 줄 루프 안에서 부르므로 호출마다 클로저나 임시 객체를 만들지 않는다
 */
export class LineGraphBuilder {
  readonly fileNodeId: string;
  private readonly filePath: string;
  private readonly isTest: boolean;
  private readonly fileHash: string;
  private readonly now = Date.now();
  private readonly nodes: CodeGraphNode[] = [];
  private readonly edges: CodeGraphEdge[] = [];
  private readonly edgeKeys = new Set<string>();

  constructor(filePath: string, content: string, isTest: boolean) {
    this.filePath = filePath;
    this.isTest = isTest;
    this.fileHash = createHash('sha256').update(content).digest('hex');
    this.fileNodeId = `file:${filePath}`;
    this.nodes.push({
      id: this.fileNodeId,
      kind: NodeKind.File,
      name: basename(filePath),
      filePath,
      isTest,
      fileHash: this.fileHash,
      updatedAt: this.now,
    });
  }

  idOf(kind: DeclarationKind, name: string): string {
    return `${ID_PREFIX[kind]}:${this.filePath}:${name}`;
  }

  /** 선언 노드를 넣고 containerId(기본은 파일 노드)에서 CONTAINS 엣지를 잇는다. 노드 id를 돌려준다 */
  addDeclaration(
    kind: DeclarationKind,
    name: string,
    line: number,
    containerId: string = this.fileNodeId,
  ): string {
    const id = this.idOf(kind, name);
    this.nodes.push({
      id,
      kind,
      name,
      filePath: this.filePath,
      lineStart: line,
      isTest: this.isTest,
      updatedAt: this.now,
    });
    this.addEdge(EdgeKind.CONTAINS, containerId, id, line);
    return id;
  }

  /** target은 `file:` 접두어를 뺀 경로나 모듈 이름이다 */
  addImport(target: string, line: number): void {
    this.addEdge(EdgeKind.IMPORTS_FROM, this.fileNodeId, `file:${target}`, line);
  }

  /** 부모는 같은 파일의 클래스로 본다 */
  addInherits(childId: string, parentName: string, line: number): void {
    this.addEdge(EdgeKind.INHERITS, childId, this.idOf(NodeKind.Class, parentName), line);
  }

  result(): ParseResult {
    return { nodes: this.nodes, edges: this.edges, fileHash: this.fileHash };
  }

  private addEdge(kind: EdgeKind, sourceId: string, targetId: string, line: number): void {
    const key = `${kind}:${sourceId}:${targetId}`;
    if (this.edgeKeys.has(key)) return;
    this.edgeKeys.add(key);
    this.edges.push({ kind, sourceId, targetId, line, updatedAt: this.now });
  }
}
