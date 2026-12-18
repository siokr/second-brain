import { existsSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { withElectronFixture } from './electron-ui-fixture.mjs'

/*
 * S24C 搜索入口界面的真实 Electron 验收（只碰 tmp 里的隔离库与 userData）。
 *
 * 三轮独立 Electron 进程（fixtures 在 scripts/fixtures/s24-search-ui-*.cjs）：
 *   main      6 条公开条目：关键词/语义、字段筛选、模式切换、排序、无结果、打开条目、
 *             纸白/中性暗色/760px 窄窗、明暗对比度、加载态文案
 *   locked    真 Vault 加密分支锁着：语义结果不含/不泄漏敏感内容，complete=false 警示条只给布尔
 *   notReady  SECOND_BRAIN_MODEL_CACHE 指向普通文件：界面显示「语义索引尚未就绪」+ 23MB 提示
 * 期望值来自 fixtures 顶部的人工核对表（以及真实嵌入模型探针的相似度），不从被测状态反推。
 * 证据图写 docs/assets/s24-search-*.jpg，每张都必须 <= 102400 字节。
 * 模型用 tmp/embed-probe/.cache 的本地缓存（不写仓库、不联网下载）；不碰真实 记忆库/ 或真实 userData。
 * 运行方式：npm run verify:s24:search-ui（tsc verify + build + 本脚本）。
 */
const require = createRequire(import.meta.url)
const kit = require('./fixtures/s24-search-ui-kit.cjs')
const { runMain } = require('./fixtures/s24-search-ui-main.cjs')
const { runLocked } = require('./fixtures/s24-search-ui-locked.cjs')
const { runNotReady } = require('./fixtures/s24-search-ui-notready.cjs')
const { state, ok, eq, ASSETS, MAX_SHOT, J, MODEL_CACHE, ROOT } = kit

const SHOTS = [
  's24-search-semantic.jpg',
  's24-search-keyword.jpg',
  's24-search-semantic-dark.jpg',
  's24-search-not-ready.jpg',
  's24-search-narrow.jpg'
]
const startedAt = Date.now()

/* 模型缓存：默认 tmp/embed-probe/.cache；可用 S24_MODEL_CACHE 指向别的已有缓存。 */
const modelCache = process.env.S24_MODEL_CACHE ? resolve(process.env.S24_MODEL_CACHE) : MODEL_CACHE
const modelFile = join(modelCache, 'Xenova', 'bge-small-zh-v1.5', 'onnx', 'model_quantized.onnx')
if (!existsSync(modelFile)) {
  console.error(`[s24c] 缺少本地嵌入模型缓存：${modelFile}`)
  console.error('       请先把 Xenova/bge-small-zh-v1.5 缓存放到 tmp/embed-probe/.cache，')
  console.error('       或设置 S24_MODEL_CACHE 指向已有缓存目录（本脚本不联网下载模型，也不写真实 userData）。')
  process.exit(1)
}

await runMain(withElectronFixture, modelCache)
await runLocked(withElectronFixture, modelCache)
await runNotReady(withElectronFixture)

eq(Object.keys(state.shots).sort(), [...SHOTS].sort(), 'ALL_FIVE_SCREENSHOTS_CAPTURED')
for (const name of SHOTS) {
  const size = statSync(join(ASSETS, name)).size
  ok(size > 4000 && size <= MAX_SHOT, `ASSET_${name}_SIZE: ${size}`)
}

console.log('PASS s24c search UI', J({
  checks: state.checks,
  screenshots: state.shots,
  main: state.main,
  locked: state.locked,
  notReady: state.notReady,
  elapsedMs: Date.now() - startedAt,
  consoleErrors: 0
}, null, 1))
