<script setup lang="ts">
/**
 * 关系视图（S12）：纯手写 SVG，不引第三方图形库（用户 2026-11-06 定）。
 *
 * ## 为什么这个组件几乎不含"业务判断"
 *
 * 坐标、层级、谁连谁，全在主进程 `main/graph` 里算好了（有验收脚本守着）。
 * 这里只做三件事：把数字画成图形、悬停时说明这条线是什么、点节点跳到记忆页。
 * 一旦在这里加"顺便算一下位置"，主进程那份测试就守不住真实渲染了。
 *
 * ## 加密分支怎么画
 *
 * 锁定时节点照画，右上角一个小锁 + 名字灰一档。**不隐藏节点**——
 * 分支名和父子关系是明文的（D31 只加密条目内容），藏起来只会让人以为分支被删了。
 *
 * ## 为什么点击节点要能跳走
 *
 * 一张只能看的图没有用。点节点 = 去那个分支的记忆列表，图才有"入口"的价值。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { GraphEdgeView, GraphNodeView } from '@shared/ipc'
import { clamp01 } from '@shared/weight'
import { roleColor } from '../lib/colors'
import NavIcon from './NavIcon.vue'

const emit = defineEmits<{
  (event: 'open-branch', branchId: string): void
}>()

const loading = ref(false)
const error = ref<string | null>(null)
const nodes = ref<GraphNodeView[]>([])
const edges = ref<GraphEdgeView[]>([])
const bounds = ref({ minX: 0, minY: 0, maxX: 0, maxY: 0 })
const nodeHeight = ref(34)
const vaultLocked = ref(false)
const lockedBranches = ref(0)
const skippedRefs = ref(0)
const message = ref('')
const hoveredEdgeId = ref<string | null>(null)

/** 画布四周留白（给锁标记、连线弧顶留位置） */
const PAD = 24

/**
 * 出图比例。
 *
 * 1:1 是基准：字必须是界面字号（12px），否则整张图字号乱掉。
 * 但小库（两三个角色、几个分支）只有 400px 宽，浮在 1200px 的画布里太空，
 * 所以**允许放大**，封顶 1.5 倍——再大就变成"放大镜"而不是"看结构"了。
 * 反过来，图比画布大时**不缩小**（缩小会让 12px 变成 8px 看不清），改成滚动。
 */
const MAX_SCALE = 1.5
const scale = ref(1)
const canvasEl = ref<HTMLElement | null>(null)
let resizeObserver: ResizeObserver | null = null

function fit(): void {
  const el = canvasEl.value
  if (!el) return
  const byWidth = (el.clientWidth - 10) / sheetW.value
  const byHeight = (el.clientHeight - 10) / sheetH.value
  scale.value = Math.min(MAX_SCALE, Math.max(1, Math.min(byWidth, byHeight)))
}

onMounted(() => {
  resizeObserver = new ResizeObserver(() => fit())
  watch(
    canvasEl,
    (el) => {
      resizeObserver?.disconnect()
      if (el) {
        resizeObserver?.observe(el)
        fit()
      }
    },
    { immediate: true, flush: 'post' }
  )
})

onBeforeUnmount(() => resizeObserver?.disconnect())

const sheetW = computed(() => Math.max(1, bounds.value.maxX - bounds.value.minX) + PAD * 2)
const sheetH = computed(() => Math.max(1, bounds.value.maxY - bounds.value.minY) + PAD * 2)
const viewBox = computed(
  () => `${bounds.value.minX - PAD} ${bounds.value.minY - PAD} ${sheetW.value} ${sheetH.value}`
)

watch([sheetW, sheetH], fit, { flush: 'post' })

/** 节点中心，画连线时用 */
const centerOf = computed(() => {
  const map = new Map<string, GraphNodeView>()
  for (const node of nodes.value) map.set(node.id, node)
  return map
})

function boxX(node: GraphNodeView): number {
  return node.x - node.width / 2
}

function colorOf(node: GraphNodeView): string {
  return roleColor({ name: node.roleName, color: node.color })
}

/** 父子连线：从父节点底边中点，拐一次到子节点顶边中点 */
function treePath(edge: GraphEdgeView): string {
  const from = centerOf.value.get(edge.from)
  const to = centerOf.value.get(edge.to)
  if (!from || !to) return ''
  const y1 = from.y + nodeHeight.value
  const midY = y1 + (to.y - y1) / 2
  return `M ${from.x} ${y1} L ${from.x} ${midY} L ${to.x} ${midY} L ${to.x} ${to.y}`
}

/**
 * 引用连线。
 *
 * 分两种走法，因为一种曲线画法救不了两种情况：
 * - **同一层（水平方向）**：向上拱一道弧，从两个节点上方绕过
 * - **跨层（纵向差得多）**：往侧面拱。竖着拱的话弧顶几乎还是垂直的，
 *   会从中间整棵树里穿过去（S12 第一版就是这样，两条长引用线盖住了四个节点）
 *
 * 侧拱方向按两端的相对位置定，位置相同（同一列）时按序号左右交替，
 * 这样两条长线不会重叠成一根。
 */
function refPath(edge: GraphEdgeView, index: number): string {
  const from = centerOf.value.get(edge.from)
  const to = centerOf.value.get(edge.to)
  if (!from || !to) return ''

  const half = nodeHeight.value / 2
  const y1Mid = from.y + half
  const y2Mid = to.y + half

  /* 同一层：上拱。端点落在**上边缘**，否则弧的前后两段被节点框盖住，
   * 看起来像"线从框里长出来"，箭头也丢了 */
  if (Math.abs(y2Mid - y1Mid) < nodeHeight.value) {
    const lift = Math.min(70, 26 + Math.abs(to.x - from.x) * 0.25)
    const cy = Math.min(from.y, to.y) - lift
    return `M ${from.x} ${from.y} Q ${(from.x + to.x) / 2} ${cy} ${to.x} ${to.y}`
  }

  /* 跨层：侧拱。跨度越大拱得越远，保证绕开中间那一列节点 */
  const side = to.x > from.x + 4 ? 1 : to.x < from.x - 4 ? -1 : index % 2 === 0 ? 1 : -1
  const bulge = 70 + Math.abs(y2Mid - y1Mid) * 0.28
  const x1 = from.x + (side * from.width) / 2
  const x2 = to.x - (side * to.width) / 2
  return `M ${x1} ${y1Mid} Q ${(x1 + x2) / 2 + side * bulge} ${(y1Mid + y2Mid) / 2} ${x2} ${y2Mid}`
}

/** 引用线粗细：权重 0–1 → 1–3px。看不出区别的线等于没画 */
function refWidth(edge: GraphEdgeView): number {
  return 1 + clamp01(edge.weight ?? 0.5) * 2
}

function edgeTitle(edge: GraphEdgeView): string {
  if (edge.kind !== 'ref') return ''
  const parts: string[] = []
  const from = centerOf.value.get(edge.from)
  const to = centerOf.value.get(edge.to)
  parts.push(`${from?.label ?? '?'} → ${to?.label ?? '?'}`)
  parts.push(edge.entryTitle ?? (vaultLocked.value ? '（标题已加密，解锁后显示）' : '（条目已删除）'))
  if (edge.note) parts.push(`备注：${edge.note}`)
  parts.push(`权重 ${(edge.weight ?? 0).toFixed(2)}`)
  return parts.join('\n')
}

function nodeTitle(node: GraphNodeView): string {
  const lines = [node.label]
  lines.push(node.kind === 'role' ? `角色 · ${node.entryCount} 条` : `${node.entryCount} 条`)
  if (node.locked) lines.push('加密分支：条目内容看不到（分支名不加密）')
  if (node.kind === 'branch') lines.push('点击跳到这个分支的记忆列表')
  return lines.join('\n')
}

function onNodeClick(node: GraphNodeView): void {
  if (node.kind === 'role') return
  emit('open-branch', node.id)
}

async function load(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    const res = await window.bridge.graphLayout()
    if (!res.ok) {
      error.value = `${res.message}${res.hint ? ` ${res.hint}` : ''}`
      nodes.value = []
      edges.value = []
      return
    }
    nodes.value = res.nodes.map((n) => ({ ...n }))
    edges.value = res.edges.map((e) => ({ ...e }))
    bounds.value = { ...res.bounds }
    nodeHeight.value = res.nodeHeight
    vaultLocked.value = res.vaultLocked
    lockedBranches.value = res.lockedBranches
    skippedRefs.value = res.skippedRefs
    message.value = res.message
  } catch (err) {
    error.value = err instanceof Error ? err.message : '关系图生成失败。'
  } finally {
    loading.value = false
  }
}

const treeEdges = computed(() => edges.value.filter((e) => e.kind === 'tree'))
const refEdges = computed(() => edges.value.filter((e) => e.kind === 'ref'))
const isEmpty = computed(() => !loading.value && nodes.value.length === 0)

onMounted(load)
/* 锁定 / 解锁后标题能不能看到会变，跟着刷一下 */
watch(vaultLocked, load)

defineExpose({ reload: load })
</script>

<template>
  <section class="graph">
    <header class="head">
      <h3>关系视图</h3>
      <span class="stat">{{ message }}</span>
      <div class="spacer" />
      <button class="btn-secondary" type="button" :disabled="loading" @click="load">
        <NavIcon name="graph" :size="12" />{{ loading ? '生成中…' : '重新生成' }}
      </button>
    </header>

    <p v-if="error" class="banner danger">{{ error }}</p>

    <!-- 锁定不是错误，但必须说明"你看不到什么" -->
    <p v-if="!error && vaultLocked && lockedBranches > 0" class="banner warn">
      保险库已锁定：{{ lockedBranches }} 个加密分支的条目标题看不到（节点和连线照画，分支名不加密）。
      去「保险库」解锁后可显示。
    </p>
    <p v-if="!error && skippedRefs > 0" class="banner warn">
      有 {{ skippedRefs }} 条引用指向已删除的条目，没有画线（删除条目时会一起清掉引用）。
    </p>

    <div v-if="isEmpty" class="empty">
      <p class="empty-title">还没有可以画的东西</p>
      <p class="empty-hint">{{ message }}</p>
    </div>

    <div v-else class="stage">
      <div ref="canvasEl" class="canvas">
        <div class="sheet" :style="{ width: sheetW * scale + 'px', height: sheetH * scale + 'px' }">
          <svg :viewBox="viewBox" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img">
        <!-- 父子连线先画，压在节点下面 -->
        <g class="layer-tree">
          <path v-for="edge in treeEdges" :key="edge.id" :d="treePath(edge)" />
        </g>

        <!-- 引用连线：虚线弧 + 箭头，权重决定粗细 -->
        <g class="layer-ref">
          <path
            v-for="(edge, index) in refEdges"
            :key="edge.id"
            :d="refPath(edge, index)"
            :stroke-width="refWidth(edge)"
            marker-end="url(#ref-arrow)"
            :class="{ 'is-hot': hoveredEdgeId === edge.id }"
            @mouseenter="hoveredEdgeId = edge.id"
            @mouseleave="hoveredEdgeId = null"
          >
            <title>{{ edgeTitle(edge) }}</title>
          </path>
        </g>

        <defs>
          <!-- markerUnits 必须是 userSpaceOnUse：默认会乘上线宽，
               权重 0.85 的引用（stroke 2.7）箭头跟着放大到 19px，比节点还抢眼 -->
          <marker
            id="ref-arrow"
            class="ref-head"
            viewBox="0 0 9 9"
            refX="8.2"
            refY="4.5"
            markerWidth="9"
            markerHeight="9"
            markerUnits="userSpaceOnUse"
            orient="auto-start-reverse"
          >
            <path d="M 0.5 1 L 8.2 4.5 L 0.5 8 z" />
          </marker>
        </defs>

        <!-- 节点 -->
        <g
          v-for="node in nodes"
          :key="node.id"
          class="node"
          :class="{ 'is-role': node.kind === 'role', 'is-locked': node.locked }"
          :style="{ color: colorOf(node) }"
          :transform="`translate(${boxX(node)}, ${node.y})`"
          @click="onNodeClick(node)"
        >
          <title>{{ nodeTitle(node) }}</title>
          <rect :width="node.width" :height="nodeHeight" rx="7" />
          <text :x="node.width / 2" :y="nodeHeight / 2" dominant-baseline="middle" text-anchor="middle">
            {{ node.label }}
          </text>
          <!-- 条目数：贴右下角，不挤名字 -->
          <text
            class="count"
            :x="node.width - 7"
            :y="nodeHeight - 6"
            text-anchor="end"
            dominant-baseline="auto"
          >
            {{ node.entryCount }}
          </text>
          <!-- 锁标：贴左上角，一眼看出这条看不到内容。
               画成「挂锁轮廓」而不是实心块：实心块在深色底上像个小黑点，看不出是锁 -->
          <g v-if="node.locked" class="lock-badge" :transform="`translate(8, ${nodeHeight / 2 + 2})`">
            <rect x="-4" y="-3" width="9" height="7" rx="1.5" />
            <path d="M -2.5 -3 v -2.5 a 2 2 0 0 1 4 0 v 2.5" fill="none" stroke-width="1.4" />
          </g>
        </g>
          </svg>
        </div>
      </div>

      <ul class="legend">
        <li><span class="swatch role" />角色</li>
        <li><span class="swatch branch" />分支</li>
        <li><span class="dash tree" />父子</li>
        <li><span class="dash ref" />引用</li>
        <li v-if="vaultLocked && lockedBranches > 0"><span class="swatch lock" />加密（内容看不到）</li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.graph {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 18px 14px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.head h3 {
  margin: 0;
  font-size: var(--fs-lg);
  font-weight: 600;
}

.stat {
  font-size: var(--fs-sm);
  color: var(--muted);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.spacer {
  flex: 1;
}

.btn-secondary {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.btn-secondary:disabled {
  opacity: 0.55;
  cursor: default;
}

.banner {
  margin: 0;
  padding: 8px 10px;
  border-radius: 5px;
  font-size: var(--fs-sm);
  line-height: 1.55;
  border: 1px solid var(--line-strong);
}

.banner.warn {
  border-color: var(--warn-line);
  background: var(--warn-bg);
  color: var(--warn-fg);
}

.banner.danger {
  border-color: var(--danger-line);
  background: var(--danger-bg);
  color: var(--danger-fg);
}

.empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px dashed var(--line-strong);
  border-radius: 8px;
}

.empty-title {
  margin: 0;
  font-size: var(--fs-lg);
  color: var(--muted);
}

.empty-hint {
  margin: 0;
  font-size: var(--fs-sm);
  color: var(--dim);
  max-width: 420px;
  text-align: center;
}

.stage {
  flex: 1;
  position: relative;
  display: flex;
  min-height: 0;
}

.canvas {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  border: 1px solid var(--line);
  border-radius: 8px;
  /* 纯色底：渐变的抖动噪点会让截图 PNG 膨胀四五倍，而且对"看清结构"没帮助 */
  background: var(--bg);
  overflow: auto;
}

/* margin:auto 而不是 align-items:center：图比容器大时居中对齐会把左边/上边裁掉，
 * 而 margin:auto 在 flex 里还能保持"放得下就居中、放不下就从左上开始滚" */
.sheet {
  margin: auto;
  flex: 0 0 auto;
}

.sheet svg {
  display: block;
}

/* ── 连线 ──────────────────────────────── */
.layer-tree path {
  fill: none;
  stroke: var(--line-strong);
  stroke-width: 1.2;
}

.layer-ref {
  color: var(--accent);
}

.layer-ref path {
  fill: none;
  stroke: currentColor;
  stroke-dasharray: 5 4;
  opacity: 0.62;
  cursor: help;
}

.layer-ref path.is-hot {
  opacity: 1;
  stroke-width: 2.6;
}

/* 箭头单独上色：marker 里的 currentColor 解析在 <defs> 上，
 * 不跟随引用它的那条线，会变成正文色（浅灰） */
.ref-head path {
  fill: var(--accent);
  stroke: none;
}

/* ── 节点 ──────────────────────────────── */
.node {
  cursor: pointer;
}

.node > rect {
  fill: var(--panel);
  stroke: currentColor;
  stroke-width: 1.2;
}

.node text {
  fill: var(--text);
  font-size: var(--fs-md);
  font-family: inherit;
  pointer-events: none;
}

.node .count,
.node.is-locked > text {
  fill: color-mix(in srgb, var(--muted) 75%, var(--text));
}

.node .count {
  font-size: var(--fs-xs);
  font-family: var(--font-mono);
}

.node.is-role > rect {
  fill: color-mix(in srgb, var(--panel) 92%, currentColor);
  stroke-width: 1.6;
}

.node.is-role text {
  font-weight: 600;
  font-size: var(--fs-md);
}

/* 锁定：框灰一档 + 虚线，和"普通节点"区分开，但仍然可见 */
.node.is-locked > rect {
  fill: var(--panel-2);
  stroke-dasharray: 4 3;
}

.node:hover > rect {
  fill: var(--ctl-bg-hover);
  stroke-width: 2;
}

.lock-badge rect {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  opacity: 0.95;
}

.lock-badge path {
  stroke: currentColor;
  opacity: 0.95;
}

/* ── 图例 ──────────────────────────────── */
.legend {
  position: absolute;
  left: 10px;
  bottom: 9px;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin: 0;
  padding: 5px 9px;
  list-style: none;
  border: 1px solid var(--line);
  border-radius: 5px;
  background: var(--panel);
  font-size: var(--fs-xs);
  color: var(--muted);
}

.legend li {
  display: flex;
  align-items: center;
  gap: 5px;
}

.swatch {
  width: 14px;
  height: 8px;
  border-radius: 2px;
  border: 1px solid var(--line-strong);
}

.swatch.role {
  background: var(--ctl-bg);
  border-color: var(--r1);
}

.swatch.branch {
  background: var(--panel);
  border-color: var(--line-strong);
}

.swatch.lock {
  background: var(--panel-2);
  border-style: dashed;
  border-color: var(--muted);
}

.dash {
  width: 18px;
  height: 0;
  border-top: 1px solid var(--line-strong);
}

.dash.ref {
  border-top-style: dashed;
  border-top-color: var(--accent);
}
</style>
