import { app, BrowserWindow } from 'electron'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const mode = process.argv.find((arg) => arg.startsWith('--probe-mode='))?.split('=')[1] ?? 'normal'
const resultPath = process.argv.find((arg) => arg.startsWith('--result-file='))?.slice('--result-file='.length)
const suppliedProfilePath = process.argv.find((arg) => arg.startsWith('--profile-path='))?.slice('--profile-path='.length)
const profilePath = suppliedProfilePath ?? await mkdtemp(join(tmpdir(), 'second-brain-s17-graph-'))
app.setPath('userData', profilePath)
app.commandLine.appendSwitch('disable-http-cache')

const dependencyPaths = {
  three: require.resolve('three'),
  force: require.resolve('d3-force-3d'),
}

function pageSource() {
  return `<!doctype html><html><body style="margin:0"><canvas id="graph" width="640" height="480"></canvas><script>
  const { ipcRenderer } = require('electron')
  const THREE = require(${JSON.stringify(dependencyPaths.three)})
  const { forceSimulation, forceLink, forceManyBody, forceCenter } = require(${JSON.stringify(dependencyPaths.force)})
  const mode = ${JSON.stringify(mode)}
  const result = { webgl:false, renderedPixels:0, pickedNode:null, dragMovedNode:false,
    contextLostHandled:false, renderer:null, frameTimeMs:null, memoryEstimateBytes:0,
    pickResult:'not-run', fallback:'not-run' }
  let renderer, geometry, material, lineGeometry, lineMaterial, simulation
  const canvas = document.getElementById('graph')
  const loseContext = () => { result.contextLostHandled = true; result.fallback = mode === 'forced-fallback' ? 'forced' : 'context-lost' }
  canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); loseContext() }, { once:true })
  async function run() {
    if (mode === 'forced-fallback') { loseContext(); return result }
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias:false, preserveDrawingBuffer:true })
      renderer.setSize(640, 480, false)
      result.webgl = true
      result.renderer = renderer.getContext().getParameter(renderer.getContext().RENDERER)
      const scene = new THREE.Scene()
      scene.background = new THREE.Color(0xf7f7f5)
      const camera = new THREE.PerspectiveCamera(50, 640 / 480, 0.1, 1000)
      camera.position.set(0, 0, 180)
      camera.lookAt(0, 0, 0)
      camera.updateMatrixWorld()
      const nodes = Array.from({ length:100 }, (_, index) => ({
        id:'node-' + index,
        x: ((index * 37) % 101) - 50,
        y: ((index * 53) % 97) - 48,
        z: ((index * 29) % 89) - 44,
      }))
      const links = Array.from({ length:180 }, (_, index) => ({
        source: nodes[index % 100].id,
        target: nodes[(index * 17 + 11) % 100].id,
      }))
      simulation = forceSimulation(nodes, 3)
        .force('link', forceLink(links).id((node) => node.id).distance(18).strength(0.25))
        .force('charge', forceManyBody().strength(-18))
        .force('center', forceCenter(0, 0, 0))
        .stop()
      for (let index = 0; index < 300 && simulation.alpha() > simulation.alphaMin(); index += 1) simulation.tick()
      simulation.stop()
      nodes[0].x = 0; nodes[0].y = 0; nodes[0].z = 70
      geometry = new THREE.SphereGeometry(2.2, 8, 6)
      material = new THREE.MeshBasicMaterial({ color:0x20242b })
      const mesh = new THREE.InstancedMesh(geometry, material, nodes.length)
      const transform = new THREE.Object3D()
      nodes.forEach((node, index) => {
        transform.position.set(node.x, node.y, node.z); transform.updateMatrix(); mesh.setMatrixAt(index, transform.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
      scene.add(mesh)
      const points = []
      for (const link of links) {
        points.push(link.source.x, link.source.y, link.source.z, link.target.x, link.target.y, link.target.z)
      }
      lineGeometry = new THREE.BufferGeometry()
      lineGeometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
      lineMaterial = new THREE.LineBasicMaterial({ color:0x9aa1aa, transparent:true, opacity:0.45 })
      scene.add(new THREE.LineSegments(lineGeometry, lineMaterial))
      const started = performance.now(); renderer.render(scene, camera); result.frameTimeMs = +(performance.now() - started).toFixed(3)
      const pixels = new Uint8Array(640 * 480 * 4)
      renderer.getContext().readPixels(0, 0, 640, 480, renderer.getContext().RGBA, renderer.getContext().UNSIGNED_BYTE, pixels)
      for (let offset = 0; offset < pixels.length; offset += 4) {
        if (pixels[offset] < 240 || pixels[offset + 1] < 240 || pixels[offset + 2] < 240) result.renderedPixels += 1
      }
      const projected = new THREE.Vector3(nodes[0].x, nodes[0].y, nodes[0].z).project(camera)
      const raycaster = new THREE.Raycaster(); raycaster.setFromCamera({ x:projected.x, y:projected.y }, camera)
      const hit = raycaster.intersectObject(mesh, false)[0]
      result.pickedNode = hit?.instanceId == null ? null : nodes[hit.instanceId].id
      result.pickResult = result.pickedNode ?? 'miss'
      const before = [nodes[0].x, nodes[0].y, nodes[0].z]
      nodes[0].x += 12; nodes[0].y += 6
      result.dragMovedNode = nodes[0].x !== before[0] && nodes[0].y !== before[1]
      result.memoryEstimateBytes = geometry.attributes.position.array.byteLength + lineGeometry.attributes.position.array.byteLength + mesh.instanceMatrix.array.byteLength
      const extension = renderer.getContext().getExtension('WEBGL_lose_context')
      if (extension) { extension.loseContext(); await new Promise((resolve) => setTimeout(resolve, 50)) }
      else loseContext()
      return result
    } catch (error) {
      result.error = String(error?.stack ?? error)
      result.fallback = 'initialization-failed'
      return result
    } finally {
      simulation?.stop(); geometry?.dispose(); material?.dispose(); lineGeometry?.dispose(); lineMaterial?.dispose(); renderer?.dispose()
    }
  }
  run().then((value) => ipcRenderer.send('s17-graph-probe-result', value))
  </script></body></html>`
}

let window
try {
  await app.whenReady()
  window = new BrowserWindow({
    show: false,
    width: 640,
    height: 480,
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false },
  })
  const result = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('graph probe timed out')), 20000)
    const { ipcMain } = require('electron')
    ipcMain.once('s17-graph-probe-result', (_event, value) => { clearTimeout(timeout); resolve(value) })
    window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(pageSource())}`).catch(reject)
  })
  if (resultPath) await writeFile(resultPath, JSON.stringify(result), 'utf8')
  else process.stdout.write(`S17_GRAPH_PROBE=${JSON.stringify(result)}\n`)
} catch (error) {
  const failure = { webgl:false, renderedPixels:0, pickedNode:null, dragMovedNode:false, contextLostHandled:false, fallback:'probe-error', error:String(error?.stack ?? error) }
  if (resultPath) await writeFile(resultPath, JSON.stringify(failure), 'utf8')
  else process.stdout.write(`S17_GRAPH_PROBE=${JSON.stringify(failure)}\n`)
  process.exitCode = 1
} finally {
  if (window && !window.isDestroyed()) window.destroy()
  if (!suppliedProfilePath) await rm(profilePath, { recursive:true, force:true }).catch(() => {})
  app.exit(process.exitCode ?? 0)
}
