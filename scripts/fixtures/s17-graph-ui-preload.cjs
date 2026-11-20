window.__calls=[]; window.__activeRaf=new Set(); window.__observers=0; window.__pointerListeners=0
localStorage.clear()
const oldGet=HTMLCanvasElement.prototype.getContext
HTMLCanvasElement.prototype.getContext=function(kind,...args){ if(kind==='webgl'||kind==='webgl2') return null; return oldGet.call(this,kind,...args) }
const oldRaf=requestAnimationFrame, oldCancel=cancelAnimationFrame
window.requestAnimationFrame=(fn)=>{ let id=0; id=oldRaf((t)=>{window.__activeRaf.delete(id);fn(t)}); window.__activeRaf.add(id); return id }
window.cancelAnimationFrame=(id)=>{window.__activeRaf.delete(id);return oldCancel(id)}
const NativeRO=ResizeObserver
window.ResizeObserver=class extends NativeRO{constructor(fn){super(fn);window.__observers++}disconnect(){window.__observers--;return super.disconnect()}}
const add=window.addEventListener.bind(window), remove=window.removeEventListener.bind(window)
window.addEventListener=(type,fn,opt)=>{if(type==='pointerup')window.__pointerListeners++;return add(type,fn,opt)}
window.removeEventListener=(type,fn,opt)=>{if(type==='pointerup')window.__pointerListeners--;return remove(type,fn,opt)}
const graph={nodes:[
  {id:'role:r1',sourceId:'r1',kind:'role',label:'角色甲',roleId:'r1',locked:false,referenceCount:0,color:'#5588cc',entryCount:1},
  {id:'branch:b1',sourceId:'b1',kind:'branch',label:'分支甲',roleId:'r1',locked:false,referenceCount:1,parentId:null,security:'public',entryCount:1,sort:0},
  {id:'entry:e1',sourceId:'e1',kind:'entry',label:null,roleId:'r1',locked:true,referenceCount:1,branchId:'b1',security:'encrypted'}],
  edges:[{id:'p1',kind:'parent',source:'role:r1',target:'branch:b1',weight:null,note:null,entryId:null},{id:'x1',kind:'reference',source:'entry:e1',target:'branch:b1',weight:.8,note:'备注',entryId:'e1'}],
  counts:{roles:1,branches:1,entries:1,references:1,lockedEntries:1,skippedDeletedReferences:0}}
const values={getAppInfo:{name:'Second Brain',version:'test',platform:'win32'},listRoles:[{id:'r1',name:'角色甲',color:'#5588cc',createdAt:1,updatedAt:1}],listBranches:[{id:'b1',roleId:'r1',parentId:null,name:'分支甲',security:'public',sort:0,createdAt:1,updatedAt:1}],branchWeights:{},listEntries:[],listSideEntries:[],listTemplates:[],roleStats:[],aiStatus:{configured:false},mirrorStatus:{enabled:false},vaultStatus:{initialized:false,unlocked:false,encryptedBranchCount:0,session:null}}
window.bridge=new Proxy({}, {get(_t,key){return async (...args)=>{window.__calls.push([key,...args]);if(key==='graphQuery')return {ok:true,graph,positions:[],pinnedBranchIds:[]};if(key==='graphSetExpanded')return {ok:true,changed:1};return values[key]??[]}}})
