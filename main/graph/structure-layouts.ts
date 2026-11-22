import type { SemanticGraphEdgeView, SemanticGraphNodeView } from '../../shared/graph-semantic'

type GraphViewNode = SemanticGraphNodeView
type GraphViewEdge = SemanticGraphEdgeView
interface GraphView { nodes: GraphViewNode[]; edges: GraphViewEdge[] }

export type StructureLayout = 'tree-vertical' | 'tree-horizontal' | 'radial' | 'mind-map'
export type PositionedNode = GraphViewNode & { x: number; y: number }
export interface GraphBounds { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number }
export interface PositionedGraph { nodes: PositionedNode[]; edges: GraphViewEdge[]; bounds: GraphBounds }

interface Tree {
  node: GraphViewNode
  children: Tree[]
  depth: number
  leaves: number
  start: number
  end: number
}

const LEAF_GAP = 128
const LEVEL_GAP = 112
const COMPONENT_GAP = 224

function positioned(node: GraphViewNode, x: number, y: number): PositionedNode {
  const { x: _x, y: _y, z: _z, fx: _fx, fy: _fy, fz: _fz, ...semantic } = node as GraphViewNode & Record<string, unknown>
  return { ...semantic, x, y } as PositionedNode
}

function nodeOrder(a: GraphViewNode, b: GraphViewNode): number {
  const kinds = { role: 0, branch: 1, entry: 2 }
  const kind = kinds[a.kind] - kinds[b.kind]
  if (kind) return kind
  const sort = (a.kind === 'branch' ? a.sort : 0) - (b.kind === 'branch' ? b.sort : 0)
  return sort || a.id.localeCompare(b.id)
}

function buildForest(model: GraphView): Tree[] {
  const byId = new Map(model.nodes.map(node => [node.id, node]))
  const parent = new Map<string, string>()
  for (const edge of [...model.edges].filter(edge => edge.kind === 'parent').sort((a, b) => a.id.localeCompare(b.id))) {
    if (byId.has(edge.source) && byId.has(edge.target) && edge.source !== edge.target && !parent.has(edge.target)) parent.set(edge.target, edge.source)
  }
  const children = new Map<string, GraphViewNode[]>()
  for (const node of model.nodes) {
    const parentId = parent.get(node.id)
    if (parentId) children.set(parentId, [...(children.get(parentId) ?? []), node])
  }
  for (const values of children.values()) values.sort(nodeOrder)
  const visited = new Set<string>()
  const make = (node: GraphViewNode, depth: number, path: Set<string>): Tree => {
    visited.add(node.id)
    const nextPath = new Set(path).add(node.id)
    const descendants = (children.get(node.id) ?? []).filter(child => !nextPath.has(child.id)).map(child => make(child, depth + 1, nextPath))
    return { node, children: descendants, depth, leaves: 1, start: 0, end: 0 }
  }
  const roots = model.nodes.filter(node => !parent.has(node.id)).sort(nodeOrder).map(node => make(node, 0, new Set()))
  for (const node of [...model.nodes].sort(nodeOrder)) if (!visited.has(node.id)) roots.push(make(node, 0, new Set()))
  return roots
}

function measure(tree: Tree, cursor: { value: number }): void {
  if (!tree.children.length) {
    tree.start = cursor.value
    tree.end = cursor.value
    tree.leaves = 1
    cursor.value += 1
    return
  }
  for (const child of tree.children) measure(child, cursor)
  tree.start = tree.children[0]!.start
  tree.end = tree.children[tree.children.length - 1]!.end
  tree.leaves = tree.children.reduce((sum, child) => sum + child.leaves, 0)
}

function layered(forest: Tree[], horizontal: boolean): PositionedNode[] {
  const cursor = { value: 0 }
  for (const root of forest) { measure(root, cursor); cursor.value += 1 }
  const result: PositionedNode[] = []
  const visit = (tree: Tree): void => {
    const cross = ((tree.start + tree.end) / 2) * LEAF_GAP
    const along = tree.depth * LEVEL_GAP
    result.push(positioned(tree.node, horizontal ? along : cross, horizontal ? cross : along))
    tree.children.forEach(visit)
  }
  forest.forEach(visit)
  return result
}

function radial(forest: Tree[]): PositionedNode[] {
  const result: PositionedNode[] = []
  let centerX = 0
  for (const root of forest) {
    const cursor = { value: 0 }
    measure(root, cursor)
    const slots = Math.max(1, root.leaves)
    const radiusStep = Math.max(LEVEL_GAP, slots * LEAF_GAP / (Math.PI * 2))
    let maxDepth = 0
    const visit = (tree: Tree): void => {
      maxDepth = Math.max(maxDepth, tree.depth)
      const angle = ((tree.start + tree.end + 1) / (2 * slots)) * Math.PI * 2 - Math.PI / 2
      const radius = tree.depth * radiusStep
      result.push(positioned(tree.node, centerX + Math.cos(angle) * radius, Math.sin(angle) * radius))
      tree.children.forEach(visit)
    }
    visit(root)
    centerX += Math.max(COMPONENT_GAP, maxDepth * radiusStep * 2 + COMPONENT_GAP)
  }
  return result
}

function mindMap(forest: Tree[]): PositionedNode[] {
  const result: PositionedNode[] = []
  let componentY = 0
  for (const root of forest) {
    const left = root.children.filter((_, index) => index % 2 === 0)
    const right = root.children.filter((_, index) => index % 2 === 1)
    const sideHeight = (trees: Tree[]): number => trees.reduce((sum, tree) => sum + tree.leaves, 0)
    const measureSide = (trees: Tree[]): void => { const cursor = { value: 0 }; trees.forEach(tree => measure(tree, cursor)) }
    measureSide(left); measureSide(right)
    const height = Math.max(1, sideHeight(left), sideHeight(right)) * LEAF_GAP
    result.push(positioned(root.node, 0, componentY + height / 2))
    const place = (tree: Tree, side: -1 | 1, baseDepth: number): void => {
      const cross = ((tree.start + tree.end + 1) / 2) * LEAF_GAP
      result.push(positioned(tree.node, side * (tree.depth - baseDepth + 1) * LEVEL_GAP, componentY + cross))
      tree.children.forEach(child => place(child, side, baseDepth))
    }
    left.forEach(tree => place(tree, -1, root.depth)); right.forEach(tree => place(tree, 1, root.depth))
    componentY += height + COMPONENT_GAP
  }
  return result
}

function boundsOf(nodes: PositionedNode[]): GraphBounds {
  if (!nodes.length) return { minX: 0, minY: 0, maxX: 1, maxY: 1, width: 1, height: 1 }
  const xs = nodes.map(node => node.x), ys = nodes.map(node => node.y)
  const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs), maxY = Math.max(...ys)
  return { minX, minY, maxX, maxY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) }
}

export function layoutStructure(model: GraphView, layout: StructureLayout): PositionedGraph {
  const forest = buildForest(model)
  const nodes = layout === 'tree-vertical' ? layered(forest, false)
    : layout === 'tree-horizontal' ? layered(forest, true)
      : layout === 'radial' ? radial(forest) : mindMap(forest)
  return { nodes, edges: model.edges.map(edge => ({ ...edge })), bounds: boundsOf(nodes) }
}
