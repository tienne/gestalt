import type { FileNode } from './view.js';

/** 경로 목록을 디렉토리 트리로 접는다. 디렉토리를 파일보다 앞에 두고 같은 종류끼리는 이름 순이다 */
export function buildFileTree(paths: string[]): FileNode[] {
  const root: FileNode = { name: '', path: '', children: [] };
  for (const path of paths) {
    let node = root;
    const parts = path.split('/').filter(Boolean);
    parts.forEach((part, i) => {
      const sub = parts.slice(0, i + 1).join('/');
      let child = node.children.find((c) => c.name === part);
      if (!child) {
        child = { name: part, path: sub, children: [] };
        node.children.push(child);
      }
      node = child;
    });
  }
  const sort = (nodes: FileNode[]) => {
    nodes.sort((a, b) => {
      const dirA = a.children.length > 0 ? 0 : 1;
      const dirB = b.children.length > 0 ? 0 : 1;
      return dirA - dirB || a.name.localeCompare(b.name);
    });
    for (const n of nodes) sort(n.children);
  };
  sort(root.children);
  return root.children;
}
