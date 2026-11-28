import type { SemanticGraphEdgeView, SemanticGraphNodeView } from '../../shared/graph-semantic'
type GraphViewNode = SemanticGraphNodeView
type GraphViewEdge = SemanticGraphEdgeView
interface GraphView { nodes: GraphViewNode[]; edges: GraphViewEdge[] }
export type StructureLayout = 'tree-vertical' | 'tree-horizontal' | 'radial' | 'mind-map'
export type PositionedNode = GraphViewNode & { x: number; y: number; width: number; height: number }
export interface GraphBounds { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number }
export interface PositionedGraph { nodes: PositionedNode[]; edges: GraphViewEdge[]; bounds: GraphBounds }
interface Tree { node: GraphViewNode; children: Tree[]; depth: number; leaves: number; start: number; end: number }
const CROSS_GAP = 216, LEVEL_GAP = 216, COMPONENT_GAP = 96, MAX_NODE_WIDTH = 180, NODE_HEIGHT = 64
function visibleLabel(node: GraphViewNode): string { return node.locked && node.kind === 'entry' ? '匿名加密条目' : (node.label ?? node.kind) }
function nodeWidth(node: GraphViewNode): number { return Math.max(24, Math.min(MAX_NODE_WIDTH, visibleLabel(node).length * 7 + 12)) }
function positioned(node: GraphViewNode, x: number, y: number): PositionedNode {
  const { x: _x, y: _y, z: _z, fx: _fx, fy: _fy, fz: _fz, width: _width, height: _height, ...semantic } = node as GraphViewNode & Record<string, unknown>
  return { ...semantic, x, y, width: nodeWidth(node), height: NODE_HEIGHT } as PositionedNode
}
function nodeOrder(a: GraphViewNode, b: GraphViewNode): number {
  const kinds = { role: 0, branch: 1, entry: 2 }, kind = kinds[a.kind] - kinds[b.kind]
  if (kind) return kind
  const sort = (a.kind === 'branch' ? a.sort : 0) - (b.kind === 'branch' ? b.sort : 0)
  return sort || a.id.localeCompare(b.id)
}
function breakCycles(parent: Map<string, string>, orderedIds: string[]): void {
  const done = new Set<string>()
  for (const start of orderedIds) {
    if (done.has(start)) continue
    const path: string[] = [], index = new Map<string, number>()
    let current: string | undefined = start
    while (current !== undefined && !done.has(current)) {
      const seen = index.get(current)
      if (seen !== undefined) { const cycle = path.slice(seen).sort((a, b) => a.localeCompare(b)); if (cycle[0]) parent.delete(cycle[0]); break }
      index.set(current, path.length); path.push(current); current = parent.get(current)
    }
    path.forEach(id => done.add(id))
  }
}
function buildForest(model: GraphView): Tree[] {
  const ordered = [...model.nodes].sort(nodeOrder), byId = new Map(ordered.map(node => [node.id, node])), parent = new Map<string, string>()
  for (const edge of [...model.edges].filter(edge => edge.kind === 'parent').sort((a, b) => a.id.localeCompare(b.id))) if (byId.has(edge.source) && byId.has(edge.target) && edge.source !== edge.target && !parent.has(edge.target)) parent.set(edge.target, edge.source)
  breakCycles(parent, ordered.map(node => node.id))
  const trees = new Map<string, Tree>(ordered.map(node => [node.id, { node, children: [], depth: 0, leaves: 1, start: 0, end: 0 }]))
  for (const node of ordered) { const parentTree = trees.get(parent.get(node.id) ?? ''); if (parentTree) parentTree.children.push(trees.get(node.id)!) }
  for (const tree of trees.values()) tree.children.sort((a, b) => nodeOrder(a.node, b.node))
  const roots = ordered.filter(node => !parent.has(node.id)).map(node => trees.get(node.id)!), queue = roots.map(root => ({ tree: root, depth: 0 }))
  for (let index = 0; index < queue.length; index += 1) { const item = queue[index]!; item.tree.depth = item.depth; item.tree.children.forEach(child => queue.push({ tree: child, depth: item.depth + 1 })) }
  return roots
}
function measure(trees: Tree[], start = 0): number {
  const stack = trees.slice().reverse().map(tree => ({ tree, exit: false })); let cursor = start
  while (stack.length) {
    const item = stack.pop()!
    if (!item.exit) { stack.push({ tree: item.tree, exit: true }); for (let index = item.tree.children.length - 1; index >= 0; index -= 1) stack.push({ tree: item.tree.children[index]!, exit: false }); continue }
    if (!item.tree.children.length) { item.tree.start = cursor; item.tree.end = cursor; item.tree.leaves = 1; cursor += 1 }
    else { item.tree.start = item.tree.children[0]!.start; item.tree.end = item.tree.children[item.tree.children.length - 1]!.end; item.tree.leaves = item.tree.children.reduce((sum, child) => sum + child.leaves, 0) }
  }
  return cursor
}
function walk(trees: Tree[], visit: (tree: Tree) => void): void {
  const stack = trees.slice().reverse()
  while (stack.length) { const tree = stack.pop()!; visit(tree); for (let index = tree.children.length - 1; index >= 0; index -= 1) stack.push(tree.children[index]!) }
}
function layered(forest: Tree[], horizontal: boolean): PositionedNode[] {
  let cursor = 0; for (const root of forest) cursor = measure([root], cursor) + 1
  const result: PositionedNode[] = []
  walk(forest, tree => { const cross = ((tree.start + tree.end) / 2) * CROSS_GAP, along = tree.depth * LEVEL_GAP; result.push(positioned(tree.node, horizontal ? along : cross, horizontal ? cross : along)) })
  return result
}
function radialComponent(root: Tree): { nodes: PositionedNode[]; radius: number } {
  measure([root]); const slots = Math.max(1, root.leaves), radiusStep = Math.max(LEVEL_GAP, slots * CROSS_GAP / (Math.PI * 2)), nodes: PositionedNode[] = []
  walk([root], tree => { const angle = ((tree.start + tree.end + 1) / (2 * slots)) * Math.PI * 2 - Math.PI / 2, radius = tree.depth * radiusStep; nodes.push(positioned(tree.node, Math.cos(angle) * radius, Math.sin(angle) * radius)) })
  const radius = nodes.reduce((largest, node) => Math.max(largest, Math.hypot(node.x, node.y) + Math.hypot(node.width, node.height) / 2), 0)
  return { nodes, radius }
}
function radial(forest: Tree[]): PositionedNode[] {
  const components = forest.map(radialComponent), result: PositionedNode[] = []; let center = 0, previousRadius = 0
  components.forEach((component, index) => { if (index) center += previousRadius + component.radius + COMPONENT_GAP; component.nodes.forEach(node => result.push({ ...node, x: node.x + center })); previousRadius = component.radius })
  return result
}
function mindMap(forest: Tree[]): PositionedNode[] {
  const result: PositionedNode[] = []; let componentY = 0
  for (const root of forest) {
    const left = root.children.filter((_, index) => index % 2 === 0), right = root.children.filter((_, index) => index % 2 === 1); measure(left); measure(right)
    const height = Math.max(1, left.reduce((sum, tree) => sum + tree.leaves, 0), right.reduce((sum, tree) => sum + tree.leaves, 0)) * CROSS_GAP
    result.push(positioned(root.node, 0, componentY + height / 2))
    const place = (trees: Tree[], side: -1 | 1): void => walk(trees, tree => { const cross = ((tree.start + tree.end + 1) / 2) * CROSS_GAP; result.push(positioned(tree.node, side * (tree.depth - root.depth) * LEVEL_GAP, componentY + cross)) })
    place(left, -1); place(right, 1); componentY += height + COMPONENT_GAP
  }
  return result
}
function boundsOf(nodes: PositionedNode[]): GraphBounds {
  if (!nodes.length) return { minX: 0, minY: 0, maxX: 1, maxY: 1, width: 1, height: 1 }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const node of nodes) { minX = Math.min(minX, node.x - node.width / 2); maxX = Math.max(maxX, node.x + node.width / 2); minY = Math.min(minY, node.y - node.height / 2); maxY = Math.max(maxY, node.y + node.height / 2) }
  return { minX, minY, maxX, maxY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) }
}
export function layoutStructure(model: GraphView, layout: StructureLayout): PositionedGraph {
  const forest = buildForest(model), nodes = layout === 'tree-vertical' ? layered(forest, false) : layout === 'tree-horizontal' ? layered(forest, true) : layout === 'radial' ? radial(forest) : mindMap(forest)
  return { nodes, edges: model.edges.map(edge => ({ ...edge })), bounds: boundsOf(nodes) }
}
