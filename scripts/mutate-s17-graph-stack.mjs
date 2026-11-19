import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const relativePrototype = 'scripts/prototypes/s17-force-graph.mjs'
const protectedFiles = [resolve(ROOT, relativePrototype), resolve(ROOT, 'scripts/verify-s17-graph-stack.mjs')]
const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const before = new Map(protectedFiles.map((file) => [file, digest(file)]))
const workspace = mkdtempSync(join(tmpdir(), 'second-brain-s17-graph-mutate-'))
const linkedModules = join(workspace, 'node_modules')
let worktreeAdded = false, caught = 0, failed = false

function runSync(command, args, cwd = ROOT) {
  const result = spawnSync(command, args, { cwd, encoding:'utf8', shell:command === 'npm' })
  return { ok:result.status === 0, output:`${result.stdout??''}${result.stderr??''}${result.error??''}` }
}

function terminateTree(child) {
  if (!child.pid || child.exitCode !== null) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid',String(child.pid),'/T','/F'], { stdio:'ignore', windowsHide:true })
  else { try { process.kill(-child.pid,'SIGKILL') } catch { child.kill('SIGKILL') } }
}

function verifyMutation() {
  return new Promise((resolveResult) => {
    const child = spawn(process.execPath, ['scripts/verify-s17-graph-stack.mjs'], {
      cwd:workspace, encoding:'utf8', windowsHide:true, detached:process.platform !== 'win32', stdio:['ignore','pipe','pipe']
    })
    let output = '', finished = false
    child.stdout.on('data',(chunk)=>{output+=chunk}); child.stderr.on('data',(chunk)=>{output+=chunk})
    const timer = setTimeout(()=>{
      if (finished) return
      terminateTree(child); finished=true
      resolveResult({ok:false,output:`${output}\nMUTATION_OUTER_TIMEOUT: verifier process tree terminated`})
    },35000)
    child.on('error',(error)=>{if(finished)return;finished=true;clearTimeout(timer);resolveResult({ok:false,output:`${output}${error}`})})
    child.on('close',(code)=>{if(finished)return;finished=true;clearTimeout(timer);resolveResult({ok:code===0,output})})
  })
}

const mutations = [
  { id:'CHECK_NODE_COUNT', from:'Array.from({length:100}', to:'Array.from({length:99}' },
  { id:'CHECK_DRAG', from:"canvas.addEventListener('pointermove',onPointerMove)", to:"canvas.addEventListener('pointernoop',onPointerMove)" },
  { id:'CHECK_FALLBACK', from:"mode === 'forced-fallback'", to:'false' },
]

try {
  const added = runSync('git',['worktree','add','--detach',workspace,'HEAD'])
  if(!added.ok) throw new Error(`无法创建隔离 worktree：${added.output}`)
  worktreeAdded=true
  const changed = runSync('git',['status','--porcelain'])
  if(!changed.ok) throw new Error(`无法枚举当前改动：${changed.output}`)
  for(const line of changed.output.split(/\r?\n/).filter(Boolean)) {
    const relative=line.slice(3), source=resolve(ROOT,relative)
    if(!existsSync(source)) continue
    const target=resolve(workspace,relative);mkdirSync(dirname(target),{recursive:true});copyFileSync(source,target)
  }
  symlinkSync(resolve(ROOT,'node_modules'),linkedModules,'junction')
  console.log(`✓ 隔离 detached worktree 已创建并复用 node_modules：${workspace}`)
  const file=resolve(workspace,relativePrototype), original=readFileSync(file,'utf8')
  for(const mutation of mutations) {
    if(!original.includes(mutation.from)) throw new Error(`${mutation.id}: mutation target missing`)
    try {
      writeFileSync(file,original.replace(mutation.from,mutation.to),'utf8')
      const run=await verifyMutation(), detected=!run.ok && run.output.includes(mutation.id)
      console.log(`${detected?'✓':'✗'} ${mutation.id} ${detected?'如期变红':'未被守卫捕获'}`)
      if(detected){console.log(`  ${run.output.split(/\r?\n/).find((line)=>line.includes(mutation.id))?.trim()}`);caught+=1}
      else {console.log(run.output.slice(-1800));failed=true}
    } finally { writeFileSync(file,original,'utf8') }
  }
  const restored=await verifyMutation()
  if(!restored.ok){console.log(restored.output.slice(-2000));failed=true}
  console.log(`${!failed&&caught===mutations.length?'✅':'❌'} ${caught}/${mutations.length} 条变异如期变红，隔离源码恢复后${restored.ok?'通过':'未通过'}`)
} finally {
  try { if(existsSync(linkedModules)) unlinkSync(linkedModules) } catch(error) { console.error(`清理 node_modules junction 失败：${error}`) }
  try { if(worktreeAdded){const removed=runSync('git',['worktree','remove','--force',workspace]);if(!removed.ok)console.error(removed.output)} } catch(error) { console.error(`移除 worktree 失败：${error}`) }
  try { if(existsSync(workspace)) rmSync(workspace,{recursive:true,force:true,maxRetries:8,retryDelay:100}) } catch(error) { console.error(`清理临时目录失败：${error}`) }
}

const untouched=protectedFiles.every((file)=>digest(file)===before.get(file))
console.log(`${untouched?'✓':'✗'} 主工作树受保护源码哈希前后一致`)
if(!untouched||failed||caught!==mutations.length) process.exitCode=1
