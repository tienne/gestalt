import type { CodeGraphNode, CodeGraphEdge } from '../code-graph/types.js';
import { NodeKind, EdgeKind } from '../code-graph/types.js';
import {
  GRAPH_THEME_HEAD,
  GRAPH_THEME_JS,
  graphThemePicker,
} from '#design-system/theme/graph-theme.js';
import { htmlDocument } from '#design-system/ui/document.js';
import { jsonForScript } from '#core/utils/html-escape.js';

/**
 * Generates a self-contained interactive HTML visualization for a code knowledge graph.
 * Uses D3.js v7 force-directed layout with the shared Gestalt color theme.
 */
export function generateVisualizationHtml(nodes: CodeGraphNode[], edges: CodeGraphEdge[]): string {
  // 노드 doc은 소스 주석에서 와서 `</script>`가 들어 있을 수 있다
  const nodesJson = jsonForScript(nodes);
  const edgesJson = jsonForScript(edges);

  // NodeKind / EdgeKind enum values serialized for use in inline JS
  const nodeKindFile = NodeKind.File;
  const nodeKindFunction = NodeKind.Function;
  const nodeKindClass = NodeKind.Class;
  const edgeKindImport = EdgeKind.IMPORTS_FROM;
  const edgeKindCall = EdgeKind.CALLS;

  return htmlDocument({
    lang: 'en',
    title: 'Code Knowledge Graph',
    // 뼈대만 공용으로 맞춘다. 전처럼 CSP와 리퍼러 meta는 안 싣고 테마 부트는 GRAPH_THEME_HEAD가 싣는다
    referrer: false,
    lineBreaks: true,
    head: `${GRAPH_THEME_HEAD}
  <script src="https://d3js.org/d3.v7.min.js"></script>
  <style>
    *, *::before, *::after {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    body {
      background: var(--bg);
      color: var(--fg);
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      display: flex;
      height: 100vh;
      overflow: hidden;
    }

    #graph-container {
      flex: 1;
      position: relative;
      overflow: hidden;
    }

    svg {
      width: 100%;
      height: 100%;
      display: block;
    }

    /* ─── Sidebar ─────────────────────────────────────────────── */
    #sidebar {
      width: 280px;
      background: var(--card);
      border-left: 1px solid var(--line);
      display: flex;
      flex-direction: column;
      transition: transform var(--gestalt-duration-base) var(--gestalt-ease-base);
    }

    #sidebar-header {
      padding: 16px 20px;
      border-bottom: 1px solid var(--line);
      display: flex;
      align-items: center;
      gap: 10px;
    }

    #sidebar-header h2 {
      font-size: var(--gestalt-type-body-size);
      font-weight: var(--gestalt-weight-semibold);
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }

    #sidebar-header .theme-pop {
      margin-left: auto;
    }

    #sidebar-content {
      flex: 1;
      padding: 20px;
      overflow-y: auto;
    }

    #node-placeholder {
      color: var(--muted);
      font-size: var(--gestalt-type-body-size);
      text-align: center;
      margin-top: 40px;
      line-height: 1.6;
    }

    #node-details {
      display: none;
    }

    .detail-label {
      font-size: var(--gestalt-type-eyebrow-size);
      font-weight: var(--gestalt-type-eyebrow-weight);
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: var(--gestalt-type-eyebrow-tracking);
      margin-bottom: 4px;
    }

    .detail-value {
      font-size: var(--gestalt-type-body-size);
      color: var(--fg);
      word-break: break-all;
      margin-bottom: 16px;
      padding: 8px 10px;
      background: var(--bg);
      border-radius: var(--gestalt-radius-input);
      border: 1px solid var(--line);
      font-family: 'JetBrains Mono', 'Fira Code', monospace;
    }

    .detail-badge {
      display: inline-block;
      padding: 3px 8px;
      border-radius: var(--gestalt-radius-pill);
      font-size: var(--gestalt-type-caption-size);
      font-weight: var(--gestalt-weight-semibold);
      margin-bottom: 16px;
      color: var(--fg);
      background: var(--bg);
      border: 1px solid var(--k);
    }

    /* 종류 색은 테두리와 점에만 쓰고 글자는 본문색으로 둔다. 계열색은 글자 대비가 보장되지 않아서다 */
    .k-file     { --k: var(--gestalt-color-series-2); }
    .k-function { --k: var(--gestalt-color-series-3); }
    .k-class    { --k: var(--gestalt-color-series-5); }
    .k-type     { --k: var(--gestalt-color-series-4); }

    #connections-section h3 {
      font-size: var(--gestalt-type-eyebrow-size);
      font-weight: var(--gestalt-type-eyebrow-weight);
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: var(--gestalt-type-eyebrow-tracking);
      margin-bottom: 8px;
    }

    .connection-item {
      font-size: var(--gestalt-type-caption-size);
      color: var(--fg);
      padding: 5px 8px;
      border-radius: var(--gestalt-radius-input);
      margin-bottom: 3px;
      background: var(--bg);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
      border: 1px solid transparent;
      transition: border-color var(--gestalt-duration-color) var(--gestalt-ease-color);
    }

    .connection-item:hover {
      border-color: var(--accent);
    }

    .connection-item .conn-kind {
      font-size: var(--gestalt-type-caption-size);
      color: var(--muted);
      margin-right: 4px;
    }

    /* ─── Stats Bar ───────────────────────────────────────────── */
    #stats-bar {
      position: absolute;
      top: 12px;
      left: 12px;
      display: flex;
      gap: 8px;
      pointer-events: none;
    }

    .stat-chip {
      background: var(--card);
      border: 1px solid var(--line);
      border-radius: var(--gestalt-radius-pill);
      padding: 5px 10px;
      font-size: var(--gestalt-type-caption-size);
      color: var(--muted);
    }

    .stat-chip span {
      color: var(--fg);
      font-weight: var(--gestalt-weight-semibold);
    }

    /* ─── Legend ─────────────────────────────────────────────── */
    #legend {
      position: absolute;
      bottom: 16px;
      left: 12px;
      background: var(--card);
      border: 1px solid var(--line);
      border-radius: var(--gestalt-radius-tab);
      padding: 10px 14px;
      pointer-events: none;
    }

    .legend-title {
      font-size: var(--gestalt-type-eyebrow-size);
      font-weight: var(--gestalt-type-eyebrow-weight);
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: var(--gestalt-type-eyebrow-tracking);
      margin-bottom: 8px;
    }

    .legend-item {
      display: flex;
      align-items: center;
      gap: 7px;
      margin-bottom: 5px;
      font-size: var(--gestalt-type-caption-size);
      color: var(--muted);
    }

    .legend-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      flex-shrink: 0;
      background: var(--k);
    }

    .legend-dot.k-file {
      width: 14px;
      height: 14px;
    }

    .legend-solid {
      background: var(--muted);
    }

    .legend-line {
      width: 22px;
      height: 2px;
      flex-shrink: 0;
      border-radius: var(--gestalt-radius-pill);
    }

    .legend-dashed {
      background: repeating-linear-gradient(
        90deg,
        var(--muted) 0, var(--muted) 4px,
        transparent 4px, transparent 8px
      );
    }

    /* ─── D3 Graph Styles ────────────────────────────────────── */
    .node circle {
      cursor: pointer;
      transition: filter var(--gestalt-duration-color) var(--gestalt-ease-color);
    }

    .node circle:hover {
      filter: brightness(1.3);
    }

    .node text {
      pointer-events: none;
      user-select: none;
      font-size: var(--gestalt-type-caption-size);
      fill: var(--muted);
      font-family: 'JetBrains Mono', 'Fira Code', monospace;
    }

    .node circle {
      fill: var(--k);
      stroke: var(--bg);
    }

    .link {
      pointer-events: none;
      stroke: var(--muted);
    }

    #arrow path {
      fill: var(--muted);
    }

    .link.dimmed {
      opacity: 0.08;
    }

    .node.dimmed circle {
      opacity: 0.12;
    }

    .node.dimmed text {
      opacity: 0.08;
    }

    .node.highlighted circle {
      filter: brightness(1.4) drop-shadow(0 0 6px currentColor);
    }

    .node.highlighted text {
      fill: var(--fg);
    }

    /* ─── Controls ───────────────────────────────────────────── */
    #controls {
      position: absolute;
      top: 12px;
      right: 12px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .ctrl-btn {
      width: 32px;
      height: 32px;
      background: var(--card);
      border: 1px solid var(--line);
      border-radius: var(--gestalt-radius-input);
      color: var(--muted);
      font-size: var(--gestalt-type-body-size);
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background var(--gestalt-duration-color) var(--gestalt-ease-color), color var(--gestalt-duration-color) var(--gestalt-ease-color);
    }

    .ctrl-btn:hover {
      background: var(--chip);
      color: var(--fg);
    }

    @media (max-width: 640px) {
      body {
        flex-direction: column;
      }

      #sidebar {
        width: auto;
        max-height: 45vh;
        border-left: 0;
        border-top: 1px solid var(--line);
      }

      #sidebar-header .theme-switch {
        top: auto;
        bottom: calc(100% + 6px);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { transition: none !important; }
    }
  </style>`,
    body: `
<div id="graph-container">
  <svg id="svg"></svg>

  <div id="stats-bar">
    <div class="stat-chip">Nodes: <span id="stat-nodes">0</span></div>
    <div class="stat-chip">Edges: <span id="stat-edges">0</span></div>
  </div>

  <div id="controls">
    <button class="ctrl-btn" id="btn-zoom-in"  title="Zoom in">+</button>
    <button class="ctrl-btn" id="btn-zoom-out" title="Zoom out">−</button>
    <button class="ctrl-btn" id="btn-reset"    title="Reset view">⌖</button>
  </div>

  <div id="legend">
    <div class="legend-title">Legend</div>
    <div class="legend-item"><div class="legend-dot k-file"></div> File</div>
    <div class="legend-item"><div class="legend-dot k-function"></div> Function</div>
    <div class="legend-item"><div class="legend-dot k-class"></div> Class / Type</div>
    <div class="legend-item"><div class="legend-line legend-dashed"></div> Import</div>
    <div class="legend-item"><div class="legend-line legend-solid"></div> Call / Other</div>
  </div>
</div>

<div id="sidebar">
  <div id="sidebar-header">
    <h2>Node Details</h2>
    ${graphThemePicker()}
  </div>
  <div id="sidebar-content">
    <div id="node-placeholder">Click a node to<br/>inspect its details</div>
    <div id="node-details"></div>
  </div>
</div>

<script>
(function () {
  'use strict';

  // ─── Embedded Data ─────────────────────────────────────────────
  const RAW_NODES = ${nodesJson};
  const RAW_EDGES = ${edgesJson};

  const NODE_KIND_FILE     = ${JSON.stringify(nodeKindFile)};
  const NODE_KIND_FUNCTION = ${JSON.stringify(nodeKindFunction)};
  const NODE_KIND_CLASS    = ${JSON.stringify(nodeKindClass)};
  const EDGE_KIND_IMPORT   = ${JSON.stringify(edgeKindImport)};
  const EDGE_KIND_CALL     = ${JSON.stringify(edgeKindCall)};

  // ─── Stats ─────────────────────────────────────────────────────
  document.getElementById('stat-nodes').textContent = RAW_NODES.length;
  document.getElementById('stat-edges').textContent = RAW_EDGES.length;

  // ─── Helpers ───────────────────────────────────────────────────
  // 색은 CSS 클래스가 역할 변수로 칠한다. 테마를 바꿔도 다시 그리지 않아도 된다
  function kindClass(kind) {
    if (kind === NODE_KIND_FILE)     return 'k-file';
    if (kind === NODE_KIND_FUNCTION) return 'k-function';
    if (kind === NODE_KIND_CLASS)    return 'k-class';
    return 'k-type';
  }

  function nodeRadius(kind) {
    return kind === NODE_KIND_FILE ? 9 : 5;
  }

  function shortName(n) {
    if (n.kind === NODE_KIND_FILE) {
      const parts = n.filePath.split('/');
      return parts[parts.length - 1] || n.name;
    }
    return n.name.length > 22 ? n.name.slice(0, 20) + '…' : n.name;
  }

  // ─── D3 Setup ──────────────────────────────────────────────────
  const width  = document.getElementById('graph-container').clientWidth;
  const height = document.getElementById('graph-container').clientHeight;

  const svg = d3.select('#svg')
    .attr('width',  width)
    .attr('height', height);

  const defs = svg.append('defs');

  // Arrow marker for directed edges (call edges)
  defs.append('marker')
    .attr('id', 'arrow')
    .attr('viewBox', '0 -4 8 8')
    .attr('refX', 12)
    .attr('refY', 0)
    .attr('markerWidth', 5)
    .attr('markerHeight', 5)
    .attr('orient', 'auto')
    .append('path')
    .attr('d', 'M0,-4L8,0L0,4');

  // 모션 줄이기에서는 배치를 화면 밖에서 끝까지 계산해 최종 자리로 한 번에 그리고 이동도 바로 한다
  const REDUCE = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const dur = (ms) => (REDUCE ? 0 : ms);

  const zoomLayer = svg.append('g').attr('class', 'zoom-layer');

  const zoom = d3.zoom()
    .scaleExtent([0.1, 8])
    .on('zoom', (event) => zoomLayer.attr('transform', event.transform));

  svg.call(zoom);

  // ─── Build graph data ──────────────────────────────────────────
  const nodeMap = new Map(RAW_NODES.map(n => [n.id, n]));

  // Filter edges to only those whose source and target exist
  const validEdges = RAW_EDGES.filter(e =>
    nodeMap.has(e.sourceId) && nodeMap.has(e.targetId)
  );

  const simNodes = RAW_NODES.map(n => ({ ...n }));
  const simEdges = validEdges.map(e => ({
    ...e,
    source: e.sourceId,
    target: e.targetId,
  }));

  // ─── Force Simulation ──────────────────────────────────────────
  const simulation = d3.forceSimulation(simNodes)
    .force('link', d3.forceLink(simEdges)
      .id(d => d.id)
      .distance(d => {
        if (d.kind === EDGE_KIND_IMPORT) return 90;
        return 60;
      })
      .strength(0.4)
    )
    .force('charge', d3.forceManyBody()
      .strength(d => d.kind === NODE_KIND_FILE ? -280 : -120)
    )
    .force('center', d3.forceCenter(width / 2, height / 2))
    .force('collision', d3.forceCollide().radius(d => nodeRadius(d.kind) + 6))
    .alphaDecay(0.02);

  // ─── Render Links ─────────────────────────────────────────────
  const linkGroup = zoomLayer.append('g').attr('class', 'links');
  const link = linkGroup.selectAll('line')
    .data(simEdges)
    .join('line')
    .attr('class', 'link')
    .attr('stroke-width', d => d.kind === EDGE_KIND_CALL ? 1.2 : 0.8)
    .attr('stroke-dasharray', d => d.kind === EDGE_KIND_IMPORT ? '4 3' : null)
    .attr('stroke-opacity', d => d.kind === EDGE_KIND_CALL ? 0.7 : 0.45)
    .attr('marker-end', d => d.kind === EDGE_KIND_CALL ? 'url(#arrow)' : null);

  // ─── Render Nodes ─────────────────────────────────────────────
  const nodeGroup = zoomLayer.append('g').attr('class', 'nodes');
  const node = nodeGroup.selectAll('g')
    .data(simNodes)
    .join('g')
    .attr('class', d => 'node ' + kindClass(d.kind))
    .call(
      d3.drag()
        .on('start', (event, d) => {
          if (!event.active) simulation.alphaTarget(0.3).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on('drag', (event, d) => {
          d.fx = event.x;
          d.fy = event.y;
        })
        .on('end', (event, d) => {
          if (!event.active) simulation.alphaTarget(0);
          d.fx = null;
          d.fy = null;
        })
    )
    .on('click', onNodeClick);

  node.append('circle')
    .attr('r', d => nodeRadius(d.kind))
    .attr('stroke-width', 1.5);

  node.append('text')
    .attr('dy', d => nodeRadius(d.kind) + 11)
    .attr('text-anchor', 'middle')
    .text(d => shortName(d));

  // ─── Tick ─────────────────────────────────────────────────────
  function draw() {
    link
      .attr('x1', d => d.source.x)
      .attr('y1', d => d.source.y)
      .attr('x2', d => d.target.x)
      .attr('y2', d => d.target.y);

    node.attr('transform', d => \`translate(\${d.x},\${d.y})\`);
  }
  simulation.on('tick', draw);
  if (REDUCE) {
    simulation.stop().tick(300);
    draw();
  }

  // ─── Click Interaction ────────────────────────────────────────
  let selectedId = null;

  function onNodeClick(event, d) {
    event.stopPropagation();

    if (selectedId === d.id) {
      // Deselect
      selectedId = null;
      resetHighlight();
      showPlaceholder();
      return;
    }

    selectedId = d.id;
    highlightNode(d);
    showDetails(d);
  }

  svg.on('click', () => {
    selectedId = null;
    resetHighlight();
    showPlaceholder();
  });

  function highlightNode(d) {
    // Find directly connected node IDs
    const connectedIds = new Set([d.id]);
    simEdges.forEach(e => {
      if (e.source.id === d.id || e.sourceId === d.id) connectedIds.add(e.target.id || e.targetId);
      if (e.target.id === d.id || e.targetId === d.id) connectedIds.add(e.source.id || e.sourceId);
    });

    node
      .classed('dimmed',      n => !connectedIds.has(n.id))
      .classed('highlighted', n => connectedIds.has(n.id));

    link
      .classed('dimmed', e => {
        const sid = e.source.id || e.sourceId;
        const tid = e.target.id || e.targetId;
        return !(connectedIds.has(sid) && connectedIds.has(tid));
      });
  }

  function resetHighlight() {
    node.classed('dimmed', false).classed('highlighted', false);
    link.classed('dimmed', false);
  }

  // ─── Sidebar: Details ─────────────────────────────────────────
  function showPlaceholder() {
    document.getElementById('node-placeholder').style.display = '';
    document.getElementById('node-details').style.display = 'none';
  }

  function showDetails(d) {
    document.getElementById('node-placeholder').style.display = 'none';

    // Gather connections
    const outgoing = [];
    const incoming = [];
    simEdges.forEach(e => {
      const sid = e.source.id || e.sourceId;
      const tid = e.target.id || e.targetId;
      if (sid === d.id) {
        const target = nodeMap.get(tid);
        if (target) outgoing.push({ node: target, kind: e.kind });
      }
      if (tid === d.id) {
        const source = nodeMap.get(sid);
        if (source) incoming.push({ node: source, kind: e.kind });
      }
    });

    const detailsEl = document.getElementById('node-details');
    detailsEl.style.display = 'block';
    detailsEl.innerHTML = \`
      <div class="detail-label">Kind</div>
      <div class="detail-badge \${kindClass(d.kind)}">\${d.kind}</div>

      <div class="detail-label">Name</div>
      <div class="detail-value">\${escHtml(d.name)}</div>

      <div class="detail-label">File</div>
      <div class="detail-value">\${escHtml(d.filePath)}</div>

      \${d.lineStart != null ? \`
        <div class="detail-label">Lines</div>
        <div class="detail-value">\${d.lineStart}\${d.lineEnd != null ? '–' + d.lineEnd : ''}</div>
      \` : ''}

      \${outgoing.length > 0 ? \`
        <div id="connections-section">
          <h3>Outgoing (\${outgoing.length})</h3>
          \${outgoing.slice(0, 12).map(c => \`
            <div class="connection-item" data-id="\${escAttr(c.node.id)}" title="\${escAttr(c.node.name)}">
              <span class="conn-kind">\${c.kind}</span>\${escHtml(shortName(c.node))}
            </div>
          \`).join('')}
        </div>
      \` : ''}

      \${incoming.length > 0 ? \`
        <div id="connections-section" style="margin-top:12px;">
          <h3>Incoming (\${incoming.length})</h3>
          \${incoming.slice(0, 12).map(c => \`
            <div class="connection-item" data-id="\${escAttr(c.node.id)}" title="\${escAttr(c.node.name)}">
              <span class="conn-kind">\${c.kind}</span>\${escHtml(shortName(c.node))}
            </div>
          \`).join('')}
        </div>
      \` : ''}
    \`;

    // Click on connection item → jump to that node
    detailsEl.querySelectorAll('.connection-item').forEach(item => {
      item.addEventListener('click', () => {
        const id = item.getAttribute('data-id');
        const target = simNodes.find(n => n.id === id);
        if (target) {
          selectedId = target.id;
          highlightNode(target);
          showDetails(target);
          panToNode(target);
        }
      });
    });
  }

  function panToNode(d) {
    const t = d3.zoomTransform(svg.node());
    const cx = width / 2 - t.k * d.x;
    const cy = height / 2 - t.k * d.y;
    svg.transition().duration(dur(400)).call(
      zoom.transform,
      d3.zoomIdentity.translate(cx, cy).scale(t.k)
    );
  }

  // ─── Controls ────────────────────────────────────────────────
  document.getElementById('btn-zoom-in').addEventListener('click', () => {
    svg.transition().duration(dur(200)).call(zoom.scaleBy, 1.4);
  });
  document.getElementById('btn-zoom-out').addEventListener('click', () => {
    svg.transition().duration(dur(200)).call(zoom.scaleBy, 1 / 1.4);
  });
  document.getElementById('btn-reset').addEventListener('click', () => {
    svg.transition().duration(dur(400)).call(
      zoom.transform,
      d3.zoomIdentity.translate(width / 2, height / 2).scale(1)
        .translate(-width / 2, -height / 2)
    );
  });

  // ─── Escape helpers ──────────────────────────────────────────
  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escAttr(str) {
    return String(str).replace(/"/g, '&quot;');
  }

  // ─── Window resize ───────────────────────────────────────────
  // 창을 끄는 동안 resize가 수십 번 들어온다. 모션을 줄인 모드는 매번 60틱을 동기로 돌아 끌기가 끊기므로 멈춘 뒤 한 번만 다시 그린다
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const w = document.getElementById('graph-container').clientWidth;
      const h = document.getElementById('graph-container').clientHeight;
      svg.attr('width', w).attr('height', h);
      simulation.force('center', d3.forceCenter(w / 2, h / 2)).alpha(0.1);
      if (REDUCE) {
        simulation.tick(60);
        draw();
      } else simulation.restart();
    }, 150);
  });

})();
</script>
<script>${GRAPH_THEME_JS}</script>`,
  });
}
