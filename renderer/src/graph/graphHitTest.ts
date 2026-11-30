import * as THREE from 'three'

export function nearestScreenPoint<T extends { x: number; y: number; z: number }>(points: T[], camera: THREE.Camera, rect: DOMRect, clientX: number, clientY: number, radius = 20): T | undefined {
  const projected = new THREE.Vector3(); let nearest: T | undefined, distance = radius, depth = Infinity
  for (const point of points) {
    projected.set(point.x, point.y, point.z).project(camera)
    if (projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1.05 || Math.abs(projected.y) > 1.05) continue
    const dx = clientX - (rect.left + (projected.x + 1) * rect.width / 2)
    const dy = clientY - (rect.top + (1 - projected.y) * rect.height / 2), candidate = Math.hypot(dx, dy)
    if (candidate < distance - .01 || Math.abs(candidate - distance) <= .01 && projected.z < depth) { distance = candidate; depth = projected.z; nearest = point }
  }
  return nearest
}
