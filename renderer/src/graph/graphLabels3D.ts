import * as THREE from 'three'
import type { GraphPoint3D, GraphSelection } from './types'

export function projectGraphLabels(points:GraphPoint3D[],camera:THREE.Camera,width:number,height:number,selection:GraphSelection,degraded:boolean,distance:number) {
  const projected=new THREE.Vector3()
  return points.filter(point=>selection?.kind==='node'&&selection.id===point.id||!degraded&&(points.length<=24||distance<130)).map(point=>{
    projected.set(point.x,point.y,point.z).project(camera)
    /* 标签是 DOM 文字：落到整数像素，避免半像素坐标把字渲染得发虚。 */
    return {id:point.id,text:point.locked&&point.kind==='entry'?'匿名加密条目':(point.label??point.kind),x:Math.round((projected.x+1)*width/2),y:Math.round((1-projected.y)*height/2),node:point}
  }).filter(label=>label.x>=0&&label.x<=width&&label.y>=0&&label.y<=height)
}
