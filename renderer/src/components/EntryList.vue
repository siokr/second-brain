<script setup lang="ts">
/**
 * 条目列表（U14：记忆面板，280px 侧栏）。
 *
 * S4.5 时它是中间区上半部分的四列宽表（会撑到 42% 高，只有 2 条也一样）；
 * S4.6 改成侧栏里的两行卡片：第一行标题、第二行「日期 · N 字段 · 密级」。
 * 宽表样式仍以 variant="wide" 保留在浮层/窄窗口场景可用。
 */
import type { Branch, Entry } from '@shared/domain'
import { SECURITY_CLASS, SECURITY_LABEL, fieldCount, formatShortDate } from '../lib/format'
import NavIcon from './NavIcon.vue'

const props = defineProps<{
  entries: Entry[]
  activeEntryId: string | null
  path: Branch[]
  sortKey: 'title' | 'updated' | 'fields'
  sortDir: 'asc' | 'desc'
  accent: string
  /**
   * panel = 侧栏两行卡片（默认，280px）
   * wide  = 原来的四列宽表
   */
  variant?: 'panel' | 'wide'
  /**
   * 这个角色下有几个分支（S13）。
   * 0 个时列表里不该只写「还没有条目」——用户真正卡住的是「还没建分支」，
   * 得给他两个能点的下一步：用 AI 起一棵树 / 手动建第一个。
   */
  branchCount?: number
  /** 分支树是否展开（#9：合并后由这里控制折叠态） */
  treeOpen?: boolean
}>()

const emit = defineEmits<{
  (event: 'select', entry: Entry): void
  (event: 'sort', key: 'title' | 'updated' | 'fields'): void
  (event: 'new'): void
  (event: 'ai'): void
  (event: 'import'): void
  (event: 'select-branch', branchId: string): void
  (event: 'suggest-tree'): void
  (event: 'create-branch'): void
  (event: 'toggle-tree'): void
}>()

const SORT_LABEL: Record<'title' | 'updated' | 'fields', string> = {
  title: '标题',
  updated: '修改时间',
  fields: '字段数'
}

function isActive(key: 'title' | 'updated' | 'fields'): boolean {
  return props.sortKey === key
}

function cycleSort(): void {
  const order: ('updated' | 'title' | 'fields')[] = ['updated', 'title', 'fields']
  const index = order.indexOf(props.sortKey as 'updated' | 'title' | 'fields')
  emit('sort', order[(index + 1) % order.length] ?? 'updated')
}
</script>

<template>
  <div class="list-area" :class="variant ?? 'panel'">
    <!--
      面包屑 + 条数 + 展开分支树的箭头（#9 合并后）。
      路径本身可点：点任意上级直接跳过去，不用展开树 —— 这是"少点两下"的关键。
    -->
    <nav class="crumbs" :style="{ '--role-accent': accent }">
      <template v-for="(crumb, index) in path" :key="crumb.id">
        <a v-if="index < path.length - 1" href="#" @click.prevent="emit('select-branch', crumb.id)">
          {{ crumb.name }}
        </a>
        <span v-if="index < path.length - 1" class="sep">/</span>
      </template>
      <span class="cur">{{ path[path.length - 1]?.name ?? '未选分支' }}</span>
      <span class="spacer" />
      <span class="count">{{ entries.length }} 条</span>
      <button
        type="button"
        class="ctl-btn tree-toggle"
        :class="{ on: treeOpen }"
        data-test="tree-toggle"
        :title="treeOpen ? '收起分支树' : '展开分支树（整理结构）'"
        :aria-expanded="treeOpen"
        @click="emit('toggle-tree')"
      >
        <NavIcon name="chevron" :size="10" class="chev" />
      </button>
    </nav>

    <!--
      工具条（#6）：用户说导入和 AI 提取「不明显」——
      原来三个 icon-only 按钮挤在排序后面，只能靠 tooltip 分辨谁是谁。
      现在分两行：第一行只剩排序，第二行三个带文字的按钮各占一份宽度。
      （展开分支树的入口只在面包屑行那个箭头上，不要在这里再放一个——
      两个入口会让人不知道该点哪个。）
    -->
    <div class="tools-row">
      <button type="button" class="sort-btn" :title="`当前按${SORT_LABEL[sortKey]}，点击切换`" @click="cycleSort">
        按{{ SORT_LABEL[sortKey] }}{{ sortDir === 'desc' ? '↓' : '↑' }}
      </button>
    </div>

    <div class="action-row">
      <button type="button" class="ctl-btn action-btn" data-test="act-import" @click="emit('import')">
        <NavIcon name="import" :size="13" />
        <span>导入</span>
      </button>
      <button type="button" class="ctl-btn action-btn" data-test="act-ai" @click="emit('ai')">
        <NavIcon name="ai" :size="13" />
        <span>AI 提取</span>
      </button>
      <button type="button" class="ctl-btn action-btn accent" data-test="act-new" @click="emit('new')">
        <NavIcon name="plus" :size="13" />
        <span>新建</span>
      </button>
    </div>

    <!-- 两行卡片（侧栏） -->
    <div v-if="(variant ?? 'panel') === 'panel'" class="cards">
      <button
        v-for="entry in entries"
        :key="entry.id"
        type="button"
        class="card"
        :class="{ on: entry.id === activeEntryId }"
        :style="{ '--role-accent': accent }"
        @click="emit('select', entry)"
      >
        <span class="ct" :title="entry.title">{{ entry.title }}</span>
        <span class="cm">
          <span class="mono">{{ formatShortDate(entry.updatedAt) }}</span>
          <span class="sepdot" />
          <span>{{ fieldCount(entry) || 0 }} 字段</span>
          <span class="sec" :class="SECURITY_CLASS[entry.security]">{{ SECURITY_LABEL[entry.security] }}</span>
        </span>
      </button>
      <p v-if="!entries.length && branchCount === 0" class="empty first-run">
        <span class="first-run-title">这个角色还没有分支</span>
        <span class="first-run-hint">分支是放记忆的抽屉，先建一个才能记东西。</span>
        <button type="button" class="btn-primary" @click="emit('suggest-tree')">
          用 AI 起一棵树
        </button>
        <button type="button" class="btn-secondary" @click="emit('create-branch')">
          手动建第一个
        </button>
      </p>
      <p v-else-if="!entries.length" class="empty empty-branch">
        <span class="first-run-title">这个分支还没有条目</span>
        <!-- 原来这里还有一句"可以直接写一条，也可以把现有的东西导进来"——下面两个按钮就是这句话，删掉 -->
        <button type="button" class="btn-primary" @click="emit('new')">写第一条</button>
        <button type="button" class="btn-secondary" data-test="empty-import" @click="emit('import')">
          从别处导入
        </button>
      </p>
    </div>

    <!-- 四列宽表 -->
    <template v-else>
      <div class="thead">
        <span :class="{ active: isActive('title') }" class="sortable" @click="emit('sort', 'title')">标题</span>
        <span :class="{ active: isActive('updated') }" class="sortable" @click="emit('sort', 'updated')">修改</span>
        <span :class="{ active: isActive('fields') }" class="sortable" @click="emit('sort', 'fields')">字段</span>
        <span>密级</span>
      </div>
      <div class="lbody">
        <div
          v-for="entry in entries"
          :key="entry.id"
          class="lrow"
          :class="{ on: entry.id === activeEntryId }"
          :style="{ '--role-accent': accent }"
          @click="emit('select', entry)"
        >
          <span class="t">{{ entry.title }}</span>
          <span class="m">{{ formatShortDate(entry.updatedAt) }}</span>
          <span class="f">{{ fieldCount(entry) || '—' }}</span>
          <span class="s" :class="SECURITY_CLASS[entry.security]">{{ SECURITY_LABEL[entry.security] }}</span>
        </div>
        <div v-if="!entries.length" class="empty">这个分支还没有条目</div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.list-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.crumbs {
  height: 32px;
  flex: 0 0 32px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-md);
  color: var(--dim);
  background: var(--panel);
  overflow: hidden;
  white-space: nowrap;
}

.crumbs a {
  color: var(--muted);
  text-decoration: none;
  overflow: hidden;
  text-overflow: ellipsis;
}

.crumbs a:hover {
  color: var(--text);
}

.crumbs .sep {
  color: var(--line-strong);
}

.crumbs .cur {
  color: var(--role-accent, var(--text));
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 条数：面包屑行右端，比分支名暗一档 */
.crumbs .count {
  flex: 0 0 auto;
  font-size: var(--fs-sm);
  color: var(--dim);
}

/* 展开/收起分支树：默认指向上方（展开 = 树从上面下来），展开后翻转 */
.crumbs .tree-toggle {
  width: 22px;
  height: 22px;
  flex: 0 0 22px;
}

.crumbs .tree-toggle .chev {
  transform: rotate(-90deg);
  transition: transform 140ms;
}

.crumbs .tree-toggle.on .chev {
  transform: rotate(90deg);
}

.crumbs .tree-toggle.on {
  color: var(--accent);
  background: var(--opt-on-bg);
}

.tools-row {
  height: 30px;
  flex: 0 0 30px;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 0 6px 0 10px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}

.sort-btn {
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--dim);
}

.sort-btn:hover {
  color: var(--text);
}

.spacer {
  flex: 1;
}

/*
/*
 * 操作行（#6）：三个带文字的按钮平分宽度。
 * 之前是 28px 纯图标，用户原话「太小太不明显」——
 * 图标本身没问题，问题是没有任何文字，只能靠 tooltip 才知道是什么。
 */
.action-row {
  flex: 0 0 auto;
  display: flex;
  gap: 5px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}

.action-btn {
  flex: 1;
  min-width: 0;
  height: 28px;
  gap: 4px;
  font-size: var(--fs-sm);
  border-color: var(--line-strong);
}

.action-btn span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.action-btn.accent {
  color: var(--accent);
  border-color: var(--accent-line);
  background: var(--opt-on-bg);
}

.action-btn.accent:hover:not(:disabled) {
  background: var(--accent-soft);
}
.cards {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.card {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 7px 10px 7px 12px;
  border-bottom: 1px solid var(--line);
  border-left: 2px solid transparent;
  text-align: left;
}

.card:hover {
  background: rgba(255, 255, 255, 0.03);
}

.card.on {
  background: color-mix(in srgb, var(--role-accent, var(--accent)) 12%, transparent);
  border-left-color: var(--role-accent, var(--accent));
}

.ct {
  font-size: var(--fs-lg);
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card.on .ct {
  color: var(--text);
}

.cm {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-sm);
  color: var(--dim);
}

.sepdot {
  width: 2px;
  height: 2px;
  border-radius: 50%;
  background: var(--line-strong);
}

.cm .sec {
  margin-left: auto;
  font-size: var(--fs-xs);
}

/* ── 四列宽表 ── */
.thead,
.lrow {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 78px 62px 52px;
  gap: 8px;
  align-items: center;
  padding: 0 14px;
}

.thead {
  height: 26px;
  flex: 0 0 26px;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-xs);
  letter-spacing: 0.06em;
  color: var(--dim);
  background: var(--panel);
}

.sortable {
  cursor: pointer;
}

.sortable::after {
  content: ' ↕';
  opacity: 0.5;
}

.sortable.active {
  color: var(--text);
}

.sortable.active::after {
  content: ' ↓';
  color: var(--accent);
}

.lbody {
  flex: 1;
  overflow: auto;
}

.lrow {
  height: 28px;
  font-size: var(--fs-md);
  color: var(--muted);
  cursor: pointer;
}

.lrow:hover {
  background: rgba(255, 255, 255, 0.03);
}

.lrow.on {
  background: color-mix(in srgb, var(--role-accent, var(--accent)) 12%, transparent);
  color: var(--text);
}

.t {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.m,
.f {
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--dim);
}

.s {
  font-size: var(--fs-xs);
}

.s-public {
  color: var(--dim);
}

.s-shared {
  color: var(--muted);
}

.s-enc {
  color: var(--warn);
}

.s-strict {
  color: var(--danger);
}

.empty {
  padding: 16px 14px;
  font-size: var(--fs-sm);
  color: var(--dim);
}

/*
 * 首次使用的空状态（S13）：不是一句话，是两个能点的下一步。
 *
 * de-slop：原来外面套了一圈虚线圆角框，而里面的按钮是 8px 圆角 ——
 * 外框 6px 装 8px 的按钮，嵌套圆角是反的（内 > 外）。
 * 而且标题已经说了"这个分支还没有条目"，框不提供任何额外信息，所以去掉。
 */
.empty.first-run,
.empty.empty-branch {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  margin: 10px;
  padding: 14px;
}

.first-run-title {
  font-size: var(--fs-md);
  color: var(--muted);
}

.first-run-hint {
  font-size: var(--fs-xs);
  line-height: 1.6;
  color: var(--dim);
}
</style>
