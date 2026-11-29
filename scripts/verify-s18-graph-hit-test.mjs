import assert from 'node:assert/strict'
import * as THREE from 'three'
import { nearestScreenPoint } from '../renderer/src/graph/graphHitTest.ts'

const camera = new THREE.PerspectiveCamera(50, 1, .1, 1000)
camera.position.set(0, 0, 100); camera.lookAt(0, 0, 0); camera.updateMatrixWorld(); camera.updateProjectionMatrix()
const rect = { left: 0, top: 0, width: 200, height: 200 }
assert.equal(nearestScreenPoint([{ id: 'behind', x: 0, y: 0, z: 150 }], camera, rect, 100, 100), undefined, 'CHECK_3D_HIT_CLIP: behind-camera node must not hit')
assert.equal(nearestScreenPoint([{ id: 'offscreen', x: 1000, y: 0, z: 0 }], camera, rect, 100, 100), undefined, 'CHECK_3D_HIT_CLIP: offscreen node must not hit')
assert.equal(nearestScreenPoint([{ id: 'visible', x: 0, y: 0, z: 0 }], camera, rect, 100, 100)?.id, 'visible', 'CHECK_3D_HIT_CLIP: visible node center must hit')
console.log('PASS s18 graph hit clipping')
