import type { GraphAppearance, GraphContrast, GraphNodeSize, GraphNodeStyle } from './types'

export interface GraphVisualPreferences {
  nodeStyle: GraphNodeStyle
  contrast: GraphContrast
  nodeSize: GraphNodeSize
}

export interface GraphPalette {
  canvas: string
  parentEdge: string
  referenceEdge: string
  selectionRing: string
}

const NODE_RADII: Record<GraphNodeSize, number> = {
  compact: 3,
  normal: 4.5,
  large: 6.5
}

const PALETTES: Record<GraphAppearance, Record<GraphContrast, GraphPalette>> = {
  dark: {
    balanced: { canvas: '#10141d', parentEdge: '#67758b', referenceEdge: '#567d8a', selectionRing: '#8fc7ff' },
    high: { canvas: '#090b10', parentEdge: '#d6e2f2', referenceEdge: '#79e4ff', selectionRing: '#ffffff' }
  },
  paper: {
    balanced: { canvas: '#f4f0e8', parentEdge: '#8a8174', referenceEdge: '#66838b', selectionRing: '#245f91' },
    high: { canvas: '#fffdf7', parentEdge: '#322f2a', referenceEdge: '#075e73', selectionRing: '#003f73' }
  }
}

export function normalizeGraphVisuals(value: unknown): GraphVisualPreferences {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return {
    nodeStyle: raw.nodeStyle === 'outline' || raw.nodeStyle === 'shape' ? raw.nodeStyle : 'constellation',
    contrast: raw.contrast === 'high' ? 'high' : 'balanced',
    nodeSize: raw.nodeSize === 'compact' || raw.nodeSize === 'large' ? raw.nodeSize : 'normal'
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
