window.__calls=[]; window.__activeRaf=new Set(); window.__graphRaf=new Set(); window.__rafCalls=0; window.__observers=0; window.__pointerListeners=0
window.__errors=[]; window.addEventListener('error',event=>window.__errors.push(String(event.error||event.message))); window.addEventListener('unhandledrejection',event=>window.__errors.push(String(event.reason)))
localStorage.clear()
const oldGet=HTMLCanvasElement.prototype.getContext
const force2d=process.argv.includes('--renderer=2d')
HTMLCanvasElement.prototype.getContext=function(kind,...args){ if(force2d&&(kind==='webgl'||kind==='webgl2')) return null; return oldGet.call(this,kind,...args) }
const oldRaf=requestAnimationFrame, oldCancel=cancelAnimationFrame
window.requestAnimationFrame=(fn)=>{ window.__rafCalls++;let id=0,isGraph=fn.name==='tick'; id=oldRaf((t)=>{window.__activeRaf.delete(id);window.__graphRaf.delete(id);fn(t)}); window.__activeRaf.add(id);if(isGraph)window.__graphRaf.add(id);return id }
window.cancelAnimationFrame=(id)=>{window.__activeRaf.delete(id);window.__graphRaf.delete(id);return oldCancel(id)}
const NativeRO=ResizeObserver
window.ResizeObserver=class extends NativeRO{constructor(fn){super(fn);window.__observers++}disconnect(){window.__observers--;return super.disconnect()}}
const add=window.addEventListener.bind(window), remove=window.removeEventListener.bind(window)
window.addEventListener=(type,fn,opt)=>{if(type==='pointerup')window.__pointerListeners++;return add(type,fn,opt)}
window.removeEventListener=(type,fn,opt)=>{if(type==='pointerup')window.__pointerListeners--;return remove(type,fn,opt)}
window.__locked=false; window.__pinned=new Set(); window.__rejectNext=false; window.__rejectPinNext=false; window.__largeCount=0
const graphFor=(input)=>{const expanded=window.__pinned.has('b1')||(input.expandedBranchIds||[]).includes('b1');let nodes=[
  {id:'role:r1',sourceId:'r1',kind:'role',label:'角色甲',roleId:'r1',locked:false,referenceCount:0,color:'#5588cc',entryCount:1},
  {id:'branch:b1',sourceId:'b1',kind:'branch',label:'分支甲',roleId:'r1',locked:false,referenceCount:1,parentId:null,security:'public',entryCount:1,sort:0}]
  if(expanded)nodes.push({id:'entry:e1',sourceId:'e1',kind:'entry',label:window.__locked?null:'秘密标题',roleId:'r1',locked:window.__locked,referenceCount:1,branchId:'b1',security:'encrypted'})
  if(window.__largeCount)nodes=[{id:'branch:b1',sourceId:'b1',kind:'branch',label:'分支甲',roleId:'r1',locked:false,referenceCount:0,parentId:null,security:'public',entryCount:window.__largeCount-1,sort:0},...Array.from({length:window.__largeCount-1},(_,i)=>({id:'entry:large-'+i,sourceId:'large-'+i,kind:'entry',label:'大图节点'+i,roleId:'r1',locked:false,referenceCount:0,branchId:'b1',security:'public'}))]
  if(input.query)nodes=nodes.filter(n=>(n.label||'').includes(input.query))
  const ids=new Set(nodes.map(n=>n.id));const allEdges=[{id:'p1',kind:'parent',source:'role:r1',target:'branch:b1',weight:null,note:null,entryId:null},{id:'x1',kind:'reference',source:'entry:e1',target:'branch:b1',weight:.8,note:'可读备注',entryId:'e1'}]
  const edges=allEdges.filter(e=>ids.has(e.source)&&ids.has(e.target)&&(e.kind==='parent'?input.showParentEdges:input.showReferenceEdges))
  return {nodes,edges,counts:{roles:1,branches:1,entries:expanded?1:0,references:edges.filter(e=>e.kind==='reference').length,lockedEntries:window.__locked&&expanded?1:0,skippedDeletedReferences:0}}}
const values={getAppInfo:{name:'Second Brain',version:'test',platform:'win32'},listRoles:[{id:'r1',name:'角色甲',color:'#5588cc',createdAt:1,updatedAt:1}],listBranches:[{id:'b1',roleId:'r1',parentId:null,name:'分支甲',security:'public',sort:0,createdAt:1,updatedAt:1}],branchWeights:{},listEntries:[],listSideEntries:[],listTemplates:[],roleStats:[],aiStatus:{configured:false},mirrorStatus:{enabled:false},vaultStatus:{initialized:false,unlocked:false,encryptedBranchCount:0,session:null}}
window.bridge=new Proxy({}, {get(_t,key){return async (...args)=>{window.__calls.push([key,...args]);if(key==='graphQuery'){if(window.__rejectNext){window.__rejectNext=false;throw new Error('fixture rejection')}return {ok:true,graph:graphFor(args[0]),positions:[],pinnedBranchIds:[...window.__pinned]}}if(key==='graphSetExpanded'){if(window.__rejectPinNext){window.__rejectPinNext=false;throw new Error('pin rejection')}args[0].pinned?window.__pinned.add(args[0].branchId):window.__pinned.delete(args[0].branchId);return {ok:true,changed:1}}return values[key]??[]}}})
