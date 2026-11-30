import assert from 'node:assert/strict'
import * as THREE from 'three'
import { nearestScreenPoint } from '../renderer/src/graph/graphHitTest.ts'
import { canStartGraphPointer, ownsGraphPointer } from '../renderer/src/graph/graphPointerOwnership.ts'
import { clearMissingSessionNodes } from '../renderer/src/graph/useGraphSessionPositions.ts'

const camera = new THREE.PerspectiveCamera(50, 1, .1, 1000)
camera.position.set(0, 0, 100); camera.lookAt(0, 0, 0); camera.updateMatrixWorld(); camera.updateProjectionMatrix()
const rect = { left: 0, top: 0, width: 200, height: 200 }
assert.equal(nearestScreenPoint([{ id: 'behind', x: 0, y: 0, z: 150 }], camera, rect, 100, 100), undefined, 'CHECK_3D_HIT_CLIP: behind-camera node must not hit')
assert.equal(nearestScreenPoint([{ id: 'offscreen', x: 1000, y: 0, z: 0 }], camera, rect, 100, 100), undefined, 'CHECK_3D_HIT_CLIP: offscreen node must not hit')
assert.equal(nearestScreenPoint([{ id: 'visible', x: 0, y: 0, z: 0 }], camera, rect, 100, 100)?.id, 'visible', 'CHECK_3D_HIT_CLIP: visible node center must hit')
const overlap = [{ id:'far',x:0,y:0,z:0 },{ id:'near',x:0,y:0,z:50 }]
assert.equal(nearestScreenPoint(overlap,camera,rect,100,100)?.id,'near','CHECK_3D_HIT_DEPTH: nearest overlapping node must win')
assert.equal(nearestScreenPoint([...overlap].reverse(),camera,rect,100,100)?.id,'near','CHECK_3D_HIT_DEPTH: overlap result must ignore input order')
assert.equal(canStartGraphPointer({button:2,isPrimary:true}),false,'CHECK_3D_POINTER_OWNER: right click must not start')
assert.equal(canStartGraphPointer({button:0,isPrimary:false}),false,'CHECK_3D_POINTER_OWNER: secondary touch must not start')
assert.equal(canStartGraphPointer({button:0,isPrimary:true}),true,'CHECK_3D_POINTER_OWNER: primary pointer must start')
const owner={pointerId:1,captureTarget:{}}
assert.equal(ownsGraphPointer(owner,{pointerId:2}),false,'CHECK_3D_POINTER_OWNER: pointer2 must not mutate pointer1 action')
assert.equal(ownsGraphPointer(owner,{pointerId:1}),true,'CHECK_3D_POINTER_OWNER: owning pointer must finish action')
const sessionStore=new Map([['A\0force-3d\0a',{x:1,y:2,z:3}],['B\0force-3d\0b',{x:4,y:5,z:6}]]),cleaned=clearMissingSessionNodes(sessionStore,'A','force-3d',['a']); assert.equal(cleaned.has('B\0force-3d\0b'),true,'CHECK_3D_SESSION_SCOPE: stale A cleanup must not delete B'); assert.equal(cleaned.has('A\0force-3d\0a'),true,'CHECK_3D_SESSION_SCOPE: A-B-A must preserve each committed scope')
console.log('PASS s18 graph hit clipping')
