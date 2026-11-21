declare module 'd3-force-3d' {
  export interface Simulation<N, L = undefined> {
    stop(): this
    tick(iterations?: number): this
    alpha(): number
    alpha(value: number): this
    alphaDecay(value: number): this
    force(name: string, force: unknown): this
  }
  interface Force<N> {
    strength(value: number): this
    theta(value: number): this
  }
  interface LinkForce<N, L> extends Force<N> {
    id(accessor: (node: N) => string): this
    distance(value: number): this
  }
  export function forceSimulation<N>(nodes: N[], dimensions?: number): Simulation<N>
  export function forceManyBody<N>(): Force<N>
  export function forceLink<N, L>(links: L[]): LinkForce<N, L>
  export function forceCenter(x?: number, y?: number): Force<unknown>
}
