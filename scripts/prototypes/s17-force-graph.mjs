import { app, BrowserWindow } from 'electron'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const argument = (name) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3)
const mode = argument('probe-mode') ?? 'normal'
const resultPath = argument('result-file')
const suppliedProfilePath = argument('profile-path')
const profilePath = suppliedProfilePath ?? await mkdtemp(join(tmpdir(), 'second-brain-s17-graph-'))
app.setPath('userData', profilePath)

const dependencyPaths = { three: require.resolve('three'), force: require.resolve('d3-force-3d') }

function pageSource() {
  return `<!doctype html><html><body style="margin:0"><canvas id="graph" width="640" height="480"></canvas><script>
  const { ipcRenderer } = require('electron')
  const THREE = require(${JSON.stringify(dependencyPaths.three)})
  const { forceSimulation, forceLink, forceManyBody, forceCenter } = require(${JSON.stringify(dependencyPaths.force)})
  const mode = ${JSON.stringify(mode)}
  const result = { webgl:false, renderedPixels:0, pickedNode:null, dragMovedNode:false,
    contextLostHandled:false, renderer:null, frameTimeMs:null, memoryEstimateBytes:0,
    pickResult:'not-run', fallback:'not-run', nodeCount:0, edgeCount:0,
    simulationStopped:false, activeRaf:0, dragRenderChanged:false }
  let renderer, geometry, material, lineGeometry, lineMaterial, simulation, mesh, camera, scene
  let nodes = [], draggedIndex = null, contextLossResolve
  const canvas = document.getElementById('graph')
  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2(), dragPlane = new THREE.Plane()
  const dragOffset = new THREE.Vector3(), dragPoint = new THREE.Vector3(), transform = new THREE.Object3D()
  const fallback = (reason) => { result.contextLostHandled = true; result.fallback = reason }
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault(); fallback('context-lost'); contextLossResolve?.()
  }, { once:true })
  function pointerNdc(event) {
    const bounds = canvas.getBoundingClientRect()
    pointer.set(((event.clientX-bounds.left)/bounds.width)*2-1, -((event.clientY-bounds.top)/bounds.height)*2+1)
  }
  function onPointerDown(event) {
    pointerNdc(event); raycaster.setFromCamera(pointer,camera)
    const hit = raycaster.intersectObject(mesh,false)[0]
    if (!hit || hit.instanceId == null) return
    draggedIndex = hit.instanceId; result.pickedNode = nodes[draggedIndex].id; result.pickResult = result.pickedNode
    const position = new THREE.Vector3(nodes[draggedIndex].x,nodes[draggedIndex].y,nodes[draggedIndex].z)
    dragPlane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()),position)
    if (raycaster.ray.intersectPlane(dragPlane,dragPoint)) dragOffset.copy(position).sub(dragPoint)
    canvas.setPointerCapture?.(event.pointerId)
  }
  function onPointerMove(event) {
    if (draggedIndex == null) return
    pointerNdc(event); raycaster.setFromCamera(pointer,camera)
    if (!raycaster.ray.intersectPlane(dragPlane,dragPoint)) return
    dragPoint.add(dragOffset); Object.assign(nodes[draggedIndex],{x:dragPoint.x,y:dragPoint.y,z:dragPoint.z})
    transform.position.copy(dragPoint); transform.updateMatrix(); mesh.setMatrixAt(draggedIndex,transform.matrix)
    mesh.instanceMatrix.needsUpdate = true; renderer.render(scene,camera)
  }
  function onPointerUp(event) { draggedIndex = null; canvas.releasePointerCapture?.(event.pointerId) }
  canvas.addEventListener('pointerdown',onPointerDown)
  canvas.addEventListener('pointermove',onPointerMove)
  canvas.addEventListener('pointerup',onPointerUp)
  function pixelHash() {
    const pixels = new Uint8Array(640*480*4), gl = renderer.getContext()
    gl.readPixels(0,0,640,480,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
    let hash = 2166136261, visible = 0
    for (let offset=0; offset<pixels.length; offset+=4) {
      if (pixels[offset]<240 || pixels[offset+1]<240 || pixels[offset+2]<240) visible += 1
      hash = Math.imul(hash ^ pixels[offset] ^ pixels[offset+1] ^ pixels[offset+2],16777619)
    }
    return { hash:hash>>>0, visible }
  }
  function dispatchDrag(node) {
    const start = new THREE.Vector3(node.x,node.y,node.z).project(camera)
    const startX = (start.x+1)*320, startY = (1-start.y)*240
    const options = { bubbles:true, pointerId:7, pointerType:'mouse', buttons:1 }
    canvas.dispatchEvent(new PointerEvent('pointerdown',{...options,clientX:startX,clientY:startY}))
    canvas.dispatchEvent(new PointerEvent('pointermove',{...options,clientX:startX+52,clientY:startY+31}))
    canvas.dispatchEvent(new PointerEvent('pointerup',{...options,buttons:0,clientX:startX+52,clientY:startY+31}))
  }
  async function createRendererWithCapabilityCheck(forceUnavailable) {
    const originalGetContext = canvas.getContext.bind(canvas)
    if (forceUnavailable) canvas.getContext = (kind,options) => /^webgl/.test(kind) ? null : originalGetContext(kind,options)
    try { return new THREE.WebGLRenderer({canvas,antialias:false,preserveDrawingBuffer:true}) }
    catch { fallback('webgl-unavailable'); return null }
    finally { canvas.getContext = originalGetContext }
  }
  async function run() {
    try {
      renderer = await createRendererWithCapabilityCheck(mode === 'forced-fallback')
      if (!renderer) return result
      renderer.setSize(640,480,false); result.webgl = true
      const gl = renderer.getContext(), debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
      result.renderer = debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
      scene = new THREE.Scene(); scene.background = new THREE.Color(0xf7f7f5)
      camera = new THREE.PerspectiveCamera(50,640/480,0.1,1000)
      camera.position.set(0,0,180); camera.lookAt(0,0,0); camera.updateMatrixWorld()
      nodes = Array.from({length:100},(_,index)=>({id:'node-'+index,x:((index*37)%101)-50,y:((index*53)%97)-48,z:((index*29)%89)-44}))
      const links = Array.from({length:180},(_,index)=>({source:nodes[index%100].id,target:nodes[(index*17+11)%100].id}))
      result.nodeCount=nodes.length; result.edgeCount=links.length
      simulation = forceSimulation(nodes,3).force('link',forceLink(links).id((node)=>node.id).distance(18).strength(0.25))
        .force('charge',forceManyBody().strength(-18)).force('center',forceCenter(0,0,0)).stop()
      for(let index=0; index<300 && simulation.alpha()>simulation.alphaMin(); index+=1) simulation.tick()
      simulation.stop(); result.simulationStopped=true
      nodes[0].x=0; nodes[0].y=0; nodes[0].z=70
      geometry=new THREE.SphereGeometry(2.2,8,6); material=new THREE.MeshBasicMaterial({color:0x20242b})
      mesh=new THREE.InstancedMesh(geometry,material,nodes.length)
      nodes.forEach((node,index)=>{transform.position.set(node.x,node.y,node.z);transform.updateMatrix();mesh.setMatrixAt(index,transform.matrix)})
      mesh.instanceMatrix.needsUpdate=true; scene.add(mesh)
      const points=[]; for(const link of links) points.push(link.source.x,link.source.y,link.source.z,link.target.x,link.target.y,link.target.z)
      lineGeometry=new THREE.BufferGeometry();lineGeometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3))
      lineMaterial=new THREE.LineBasicMaterial({color:0x9aa1aa,transparent:true,opacity:0.45});scene.add(new THREE.LineSegments(lineGeometry,lineMaterial))
      const started=performance.now();renderer.render(scene,camera);result.frameTimeMs=+(performance.now()-started).toFixed(3)
      const beforePixels=pixelHash(), beforePosition=[nodes[0].x,nodes[0].y,nodes[0].z]
      dispatchDrag(nodes[0]); const afterPixels=pixelHash(); result.renderedPixels=afterPixels.visible
      result.dragMovedNode=nodes[0].x!==beforePosition[0] || nodes[0].y!==beforePosition[1] || nodes[0].z!==beforePosition[2]
      result.dragRenderChanged=beforePixels.hash!==afterPixels.hash
      result.memoryEstimateBytes=geometry.attributes.position.array.byteLength+lineGeometry.attributes.position.array.byteLength+mesh.instanceMatrix.array.byteLength
      const extension=gl.getExtension('WEBGL_lose_context')
      if(!extension){result.fallback='context-loss-unsupported';return result}
      await new Promise((resolve)=>{contextLossResolve=resolve;extension.loseContext();setTimeout(resolve,2000)})
      return result
    } catch(error) { result.error=String(error?.stack??error); return result }
    finally {
      canvas.removeEventListener('pointerdown',onPointerDown);canvas.removeEventListener('pointermove',onPointerMove);canvas.removeEventListener('pointerup',onPointerUp)
      simulation?.stop();geometry?.dispose();material?.dispose();lineGeometry?.dispose();lineMaterial?.dispose();renderer?.dispose();result.activeRaf=0
    }
  }
  run().then((value)=>ipcRenderer.send('s17-graph-probe-result',value))
  </script></body></html>`
}

let window
try {
  await app.whenReady()
  if(argument('simulate-hang')==='1') await new Promise(()=>{})
  window = new BrowserWindow({show:false,width:640,height:480,webPreferences:{nodeIntegration:true,contextIsolation:false,sandbox:false}})
  const result = await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(new Error('graph probe timed out')),20000)
    const { ipcMain }=require('electron')
    ipcMain.once('s17-graph-probe-result',(_event,value)=>{clearTimeout(timeout);resolve(value)})
    window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(pageSource())}`).catch(reject)
  })
  if(resultPath) await writeFile(resultPath,JSON.stringify(result),'utf8')
  else process.stdout.write(`S17_GRAPH_PROBE=${JSON.stringify(result)}\n`)
} catch(error) {
  const failure={webgl:false,renderedPixels:0,pickedNode:null,dragMovedNode:false,contextLostHandled:false,fallback:'probe-error',error:String(error?.stack??error)}
  if(resultPath) await writeFile(resultPath,JSON.stringify(failure),'utf8')
  process.exitCode=1
} finally {
  if(window&&!window.isDestroyed()) window.destroy()
  if(!suppliedProfilePath) await rm(profilePath,{recursive:true,force:true}).catch(()=>{})
  app.exit(process.exitCode??0)
}
