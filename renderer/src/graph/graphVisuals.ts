import type { SemanticGraphNodeView } from '@shared/graph-semantic'
import type { GraphAppearance, GraphContrast, GraphNodeSize, GraphNodeStyle, GraphTheme, GraphUiPreferences } from './types'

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
  readonly label: string
  readonly labelBackdrop: string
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
    balanced: frozenPalette({ canvas: '#10141d', parentEdge: '#67758b', referenceEdge: '#567d8a', selectionRing: '#8fc7ff', label: '#e8edf5', labelBackdrop: '#10141dcc' }),
    high: frozenPalette({ canvas: '#090b10', parentEdge: '#d6e2f2', referenceEdge: '#79e4ff', selectionRing: '#ffffff', label: '#ffffff', labelBackdrop: '#090b10e8' })
  }),
  paper: Object.freeze({
    balanced: frozenPalette({ canvas: '#f4f0e8', parentEdge: '#8a8174', referenceEdge: '#66838b', selectionRing: '#245f91', label: '#25272c', labelBackdrop: '#f4f0e8d9' }),
    high: frozenPalette({ canvas: '#fffdf7', parentEdge: '#322f2a', referenceEdge: '#075e73', selectionRing: '#003f73', label: '#111318', labelBackdrop: '#fffdf7f2' })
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

function roleHue(roleId: string): number {
  return [...roleId].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360
}

function readableRoleColor(value: string, appearance: GraphAppearance): string {
  const match = /^#([0-9a-f]{6})$/i.exec(value)
  if (!match) return value
  const raw = Number.parseInt(match[1]!, 16)
  let red = raw >> 16, green = raw >> 8 & 255, blue = raw & 255
  const luminance = (red * 299 + green * 587 + blue * 114) / 255000
  const target = appearance === 'dark' ? 230 : 28
  const needsMix = appearance === 'dark' ? luminance < .48 : luminance > .72
  if (needsMix) {
    const amount = appearance === 'dark' ? .52 : .46
    red = Math.round(red + (target - red) * amount)
    green = Math.round(green + (target - green) * amount)
    blue = Math.round(blue + (target - blue) * amount)
  }
  return `#${[red, green, blue].map(channel => channel.toString(16).padStart(2, '0')).join('')}`
}

/** Canvas, SVG and Three.js must all consume this semantic node palette. */
export function graphNodeColorCss(node: SemanticGraphNodeView, theme: GraphTheme, appearance: GraphAppearance, roleColor?: string | null): string {
  if (node.locked) return appearance === 'dark' ? '#aab2bf' : '#68717d'
  if (theme === 'kind') {
    if (node.kind === 'role') return appearance === 'dark' ? '#f0c96b' : '#8c6211'
    if (node.kind === 'branch') return appearance === 'dark' ? '#7fbcff' : '#2868a8'
    return appearance === 'dark' ? '#7ed9aa' : '#267a52'
  }
  if (node.kind === 'entry') return appearance === 'dark' ? '#b6c0ce' : '#566170'
  if (roleColor) return readableRoleColor(roleColor, appearance)
  const lightness = appearance === 'dark' ? (node.kind === 'role' ? 72 : 64) : (node.kind === 'role' ? 38 : 46)
  return `hsl(${roleHue(node.roleId)}, 62%, ${lightness}%)`
}
