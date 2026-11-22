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
  return { nodes, edges: [parent('role:a', 'branch:a1'), parent('role:a', 'branch:a2'), parent('branch:a1', 'branch:a11'), parent('branch:a1', 'entry:e1'), parent('branch:a11', 'entry:locked'), parent('role:b', 'branch:b1'), { id: 'reference:r', kind: 'reference', source: 'entry:e1', target: 'branch:b1', weight: 2, note: '引用', entryId: 'e1' }], counts: { roles: 2, branches: 4, entries: 2, references: 1, lockedEntries: 1, skippedDeletedReferences: 0 } }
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
      assert(Math.abs(a.x - b.x) >= 72 || Math.abs(a.y - b.y) >= 40, `${layout} 节点盒不重叠：${a.id}/${b.id}`)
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
}
