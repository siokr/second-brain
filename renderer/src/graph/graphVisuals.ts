import type { GraphAppearance, GraphContrast, GraphNodeSize, GraphNodeStyle, GraphUiPreferences } from './types'

export interface GraphVisualPreferences {
  nodeStyle: GraphNodeStyle
  contrast: GraphContrast
  nodeSize: GraphNodeSize
}

export interface GraphPalette {
  readonly canvas: string
  readonly parentEdge: string
  readonly referenceEdge: string
  readonly selectionRing: string
}

const NODE_RADII: Record<GraphNodeSize, number> = {
  compact: 3,
  normal: 4.5,
  large: 6.5
}

function frozenPalette(palette: GraphPalette): GraphPalette {
  return Object.freeze(palette)
}

const PALETTES: Readonly<Record<GraphAppearance, Readonly<Record<GraphContrast, GraphPalette>>>> = Object.freeze({
  dark: Object.freeze({
    balanced: frozenPalette({ canvas: '#10141d', parentEdge: '#67758b', referenceEdge: '#567d8a', selectionRing: '#8fc7ff' }),
    high: frozenPalette({ canvas: '#090b10', parentEdge: '#d6e2f2', referenceEdge: '#79e4ff', selectionRing: '#ffffff' })
  }),
  paper: Object.freeze({
    balanced: frozenPalette({ canvas: '#f4f0e8', parentEdge: '#8a8174', referenceEdge: '#66838b', selectionRing: '#245f91' }),
    high: frozenPalette({ canvas: '#fffdf7', parentEdge: '#322f2a', referenceEdge: '#075e73', selectionRing: '#003f73' })
  })
})

const DEFAULT_CAMERA = { x: 0, y: 0, k: 1 }
const DEFAULT_CAMERA_3D = { yaw: 0, pitch: 0, distance: 180, targetX: 0, targetY: 0, targetZ: 0 }

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object'
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function normalizeGraphVisuals(value: unknown): GraphVisualPreferences {
  const raw = isRecord(value) ? value : {}
  return {
    nodeStyle: raw.nodeStyle === 'outline' || raw.nodeStyle === 'shape' ? raw.nodeStyle : 'constellation',
    contrast: raw.contrast === 'high' ? 'high' : 'balanced',
    nodeSize: raw.nodeSize === 'compact' || raw.nodeSize === 'large' ? raw.nodeSize : 'normal'
  }
}

export function normalizeGraphUiPreferences(value: unknown): GraphUiPreferences {
  const raw = isRecord(value) ? value : {}
  const visuals = normalizeGraphVisuals(raw)
  const camera = isRecord(raw.camera)
    && finiteNumber(raw.camera.x) && finiteNumber(raw.camera.y) && finiteNumber(raw.camera.k)
    ? { x: raw.camera.x, y: raw.camera.y, k: Math.max(.25, Math.min(4, raw.camera.k)) }
    : { ...DEFAULT_CAMERA }
  const camera3d = isRecord(raw.camera3d)
    && finiteNumber(raw.camera3d.yaw) && finiteNumber(raw.camera3d.pitch)
    && finiteNumber(raw.camera3d.distance) && finiteNumber(raw.camera3d.targetX)
    && finiteNumber(raw.camera3d.targetY) && finiteNumber(raw.camera3d.targetZ)
    ? {
        yaw: raw.camera3d.yaw,
        pitch: Math.max(-1.45, Math.min(1.45, raw.camera3d.pitch)),
        distance: Math.max(30, Math.min(900, raw.camera3d.distance)),
        targetX: raw.camera3d.targetX,
        targetY: raw.camera3d.targetY,
        targetZ: raw.camera3d.targetZ
      }
    : { ...DEFAULT_CAMERA_3D }
  return {
    scope: raw.scope === 'all' ? 'all' : 'current',
    query: '',
    hops: raw.hops === 1 || raw.hops === 2 ? raw.hops : 0,
    showParentEdges: typeof raw.showParentEdges === 'boolean' ? raw.showParentEdges : true,
    showReferenceEdges: typeof raw.showReferenceEdges === 'boolean' ? raw.showReferenceEdges : true,
    ...visuals,
    theme: raw.theme === 'kind' ? 'kind' : 'role',
    rendererPreference: raw.rendererPreference === '2d' || raw.rendererPreference === '3d' ? raw.rendererPreference : 'auto',
    camera,
    camera3d,
    appearance: raw.appearance === 'paper' ? 'paper' : 'dark',
    mode: raw.mode === 'tree-vertical' || raw.mode === 'tree-horizontal' || raw.mode === 'radial' || raw.mode === 'mind-map' ? raw.mode : 'force',
    workbenchTab: raw.workbenchTab === 'settings' ? 'settings' : 'details'
  }
}

export function nodeRadiusPx(size: GraphNodeSize): number {
  return NODE_RADII[size]
}

export function nodeHitRadiusPx(_size: GraphNodeSize): number {
  return 20
}

export function graphPalette(appearance: GraphAppearance, contrast: GraphContrast): GraphPalette {
  return PALETTES[appearance][contrast]
}
