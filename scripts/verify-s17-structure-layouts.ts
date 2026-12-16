import type { GraphView } from '../main/graph/view-model'
import { layoutStructure, type StructureLayout } from '../main/graph/structure-layouts'

type Assert = (condition: unknown, message: string) => asserts condition
type Equal = <T>(actual: T, expected: T, message: string) => void

const layouts: StructureLayout[] = ['tree-vertical', 'tree-horizontal', 'radial', 'mind-map']

function fixture(): GraphView {
  const base = { locked: false, referenceCount: 0 }
  const nodes: GraphView['nodes'] = [
    { ...base, id: 'role:a', sourceId: 'a', kind: 'role', label: '角色 A', roleId: 'a', color: '#456', entryCount: 3 },
    { ...base, id: 'role:b', sourceId: 'b', kind: 'role', label: '角色 B', roleId: 'b', color: null, entryCount: 1 },
    { ...base, id: 'branch:a1', sourceId: 'a1', kind: 'branch', label: 'A1', roleId: 'a', parentId: null, security: 'public', entryCount: 2, sort: 1 },
    { ...base, id: 'branch:a2', sourceId: 'a2', kind: 'branch', label: 'A2', roleId: 'a', parentId: null, security: 'public', entryCount: 1, sort: 2 },
    { ...base, id: 'branch:a11', sourceId: 'a11', kind: 'branch', label: 'A11', roleId: 'a', parentId: 'a1', security: 'public', entryCount: 1, sort: 1 },
    { ...base, id: 'branch:b1', sourceId: 'b1', kind: 'branch', label: 'B1', roleId: 'b', parentId: null, security: 'public', entryCount: 1, sort: 1 },
    { ...base, id: 'entry:e1', sourceId: 'e1', kind: 'entry', label: '条目', roleId: 'a', branchId: 'a1', security: 'public' },
    { ...base, id: 'entry:locked', sourceId: 'locked', kind: 'entry', label: null, roleId: 'a', branchId: 'a11', security: 'encrypted', locked: true }
  ]
  const parent = (source: string, target: string): GraphView['edges'][number] => ({ id: `parent:${source}:${target}`, kind: 'parent', source, target, weight: null, note: null, entryId: null })
  return { nodes, edges: [parent('role:a', 'branch:a1'), parent('role:a', 'branch:a2'), parent('branch:a1', 'branch:a11'), parent('branch:a1', 'entry:e1'), parent('branch:a11', 'entry:locked'), parent('role:b', 'branch:b1'), { id: 'reference:r', kind: 'reference', source: 'entry:e1', target: 'branch:b1', weight: 2, note: '引用', entryId: 'e1' }], counts: { roles: 2, branches: 4, entries: 2, references: 1, visibleOnly: false, hasLocked: true, skippedDeletedReferences: 0 } }
}

export function verifyStructureLayouts(assert: Assert, equal: Equal): void {
  const graph = fixture()
  for (const layout of layouts) {
    const first = layoutStructure(graph, layout)
    const second = layoutStructure(structuredClone(graph), layout)
    equal(first, second, `${layout} 相同输入确定输出`)
    equal(first.edges, graph.edges, `${layout} 保留真实语义边`)
    equal(first.nodes.map(node => node.id).sort(), graph.nodes.map(node => node.id).sort(), `${layout} 不丢节点`)
    assert(first.nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y)), `${layout} 坐标均有限`)
    assert(first.bounds.width > 0 && first.bounds.height > 0 && [first.bounds.minX, first.bounds.minY, first.bounds.maxX, first.bounds.maxY].every(Number.isFinite), `${layout} 边界有效`)
    for (let i = 0; i < first.nodes.length; i += 1) for (let j = i + 1; j < first.nodes.length; j += 1) {
      const a = first.nodes[i]!, b = first.nodes[j]!
      assert(Math.abs(a.x - b.x) >= (a.width + b.width) / 2 || Math.abs(a.y - b.y) >= (a.height + b.height) / 2, `${layout} 节点盒不重叠：${a.id}/${b.id}`)
    }
    const positioned = new Set(first.nodes.map(node => node.id))
    assert(first.edges.filter(edge => edge.kind === 'parent').every(edge => positioned.has(edge.source) && positioned.has(edge.target)), `${layout} 每条父边端点均已布局`)
    const poisoned = layoutStructure({ ...graph, nodes: graph.nodes.map(node => ({ ...node, x: 9e8, y: -9e8, z: 4e8 })) as GraphView['nodes'] }, layout)
    equal(poisoned, first, `${layout} 忽略 3D 固定坐标`)
  }
  const mind = layoutStructure(graph, 'mind-map')
  const root = mind.nodes.find(node => node.id === 'role:a')!
  const sides = ['branch:a1', 'branch:a2'].map(id => Math.sign(mind.nodes.find(node => node.id === id)!.x - root.x))
  assert(sides.includes(-1) && sides.includes(1), 'mind-map 首层稳定分到左右两侧')
  const radial = layoutStructure(graph, 'radial')
  const radialRoot = radial.nodes.find(node => node.id === 'role:a')!
  const leafAngles = ['branch:a2', 'entry:e1', 'entry:locked'].map(id => { const node = radial.nodes.find(item => item.id === id)!; return Math.atan2(node.y - radialRoot.y, node.x - radialRoot.x) })
  assert(new Set(leafAngles.map(angle => angle.toFixed(5))).size === leafAngles.length, 'radial 叶节点按叶跨度获得不同角度')

  const deepNodes: GraphView['nodes'] = Array.from({ length: 20_000 }, (_, index) => ({ ...({ locked: false, referenceCount: 0, kind: 'branch', security: 'public', entryCount: 0 } as const), id: `branch:deep-${String(index).padStart(5, '0')}`, sourceId: `deep-${index}`, label: `深链${index}`, roleId: 'deep', parentId: index ? `deep-${index - 1}` : null, sort: index }))
  const deepEdges: GraphView['edges'] = deepNodes.slice(1).map((node, index) => ({ id: `deep-edge-${index}`, kind: 'parent', source: deepNodes[index]!.id, target: node.id, weight: null, note: null, entryId: null }))
  const deepGraph = { nodes: deepNodes, edges: deepEdges, counts: { roles: 0, branches: deepNodes.length, entries: 0, references: 0, visibleOnly: false, hasLocked: false, skippedDeletedReferences: 0 } } satisfies GraphView
  for (const layout of layouts) {
    const first = layoutStructure(deepGraph, layout), second = layoutStructure(deepGraph, layout)
    assert(first.nodes.length === 20_000 && first.nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y)), `${layout} 20000 单链迭代布局且坐标有限`)
    equal(first.bounds, second.bounds, `${layout} 20000 单链确定`)
  }

  const cycleGraph = structuredClone(graph)
  cycleGraph.nodes = cycleGraph.nodes.filter(node => ['branch:a1', 'branch:a2', 'branch:a11'].includes(node.id))
  cycleGraph.edges = [
    { id: 'cycle:1', kind: 'parent', source: 'branch:a1', target: 'branch:a2', weight: null, note: null, entryId: null },
    { id: 'cycle:2', kind: 'parent', source: 'branch:a2', target: 'branch:a11', weight: null, note: null, entryId: null },
    { id: 'cycle:3', kind: 'parent', source: 'branch:a11', target: 'branch:a1', weight: null, note: null, entryId: null },
    { id: 'orphan', kind: 'parent', source: 'branch:missing', target: 'branch:a1', weight: null, note: null, entryId: null }
  ]
  for (const layout of layouts) equal(layoutStructure(cycleGraph, layout), layoutStructure(structuredClone(cycleGraph), layout), `${layout} 环与孤儿父边稳定断环且不死循环`)

  const radialForest = (bigFirst: boolean): GraphView => {
    const big = bigFirst ? 'a-big' : 'z-big', small = bigFirst ? 'z-small' : 'a-small'
    const role = (id: string): GraphView['nodes'][number] => ({ locked: false, referenceCount: 0, id: `role:${id}`, sourceId: id, kind: 'role', label: id, roleId: id, color: null, entryCount: id === big ? 100 : 1 })
    const nodes: GraphView['nodes'] = [role(big), role(small)]
    const edges: GraphView['edges'] = []
    for (let index = 0; index < 100; index += 1) { const id = `branch:${big}-${index}`; nodes.push({ locked: false, referenceCount: 0, id, sourceId: id, kind: 'branch', label: `大组件${index}`, roleId: big, parentId: null, security: 'public', entryCount: 0, sort: index }); edges.push({ id: `p:${id}`, kind: 'parent', source: `role:${big}`, target: id, weight: null, note: null, entryId: null }) }
    nodes.push({ locked: false, referenceCount: 0, id: `branch:${small}`, sourceId: small, kind: 'branch', label: '小组件', roleId: small, parentId: null, security: 'public', entryCount: 0, sort: 0 }); edges.push({ id: `p:${small}`, kind: 'parent', source: `role:${small}`, target: `branch:${small}`, weight: null, note: null, entryId: null })
    return { nodes, edges, counts: { roles: 2, branches: 101, entries: 0, references: 0, visibleOnly: false, hasLocked: false, skippedDeletedReferences: 0 } }
  }
  for (const bigFirst of [true, false]) {
    const graph = radialForest(bigFirst), laid = layoutStructure(graph, 'radial'), roles = [...new Set(laid.nodes.map(node => node.roleId))]
    const extent = (roleId: string) => laid.nodes.filter(node => node.roleId === roleId).reduce((box, node) => ({ min: Math.min(box.min, node.x - node.width / 2), max: Math.max(box.max, node.x + node.width / 2) }), { min: Infinity, max: -Infinity })
    const [a, b] = roles.map(extent)
    assert(a!.max < b!.min || b!.max < a!.min, `radial 悬殊组件包围盒不重叠（bigFirst=${bigFirst}）`)
  }
  const long = layoutStructure({ nodes: [{ locked: false, referenceCount: 0, id: 'role:long', sourceId: 'long', kind: 'role', label: '超长标题'.repeat(100), roleId: 'long', color: null, entryCount: 0 }], edges: [] }, 'tree-vertical')
  assert(long.nodes[0]!.width <= 180 && long.bounds.width === long.nodes[0]!.width && long.bounds.height === long.nodes[0]!.height, 'bounds 纳入截断后的长标签盒与单节点 glyph')
}
