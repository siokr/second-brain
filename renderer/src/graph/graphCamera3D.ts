import * as THREE from 'three'
import type { GraphCamera3D } from './types'
export function applyGraphCamera(camera:THREE.PerspectiveCamera,orbit:GraphCamera3D):void { const cp=Math.cos(orbit.pitch); camera.position.set(orbit.targetX+orbit.distance*Math.sin(orbit.yaw)*cp,orbit.targetY+orbit.distance*Math.sin(orbit.pitch),orbit.targetZ+orbit.distance*Math.cos(orbit.yaw)*cp); camera.lookAt(orbit.targetX,orbit.targetY,orbit.targetZ); camera.updateMatrixWorld() }
