/**
 * S8.1 并发验收：两个进程同时「首次」为同一分支建密钥时，不能各生成一把、后写覆盖先写。
 *
 * 为什么这条必须单独跑、而且必须真的起两个进程：
 * `ensureBranchKey` 是同步方法，单进程内两次调用之间**没有交错点**，
 * 所以任何在单进程里写的测试都碰不到那个 bug——它会永远绿，等于没测。
 * 真实的交错形态是「两个 Electron 实例同时打开同一个库」
 * （`main/index.ts` 有单实例锁挡着，但锁不在加密层，且未来可能被绕过）。
 *
 * 确定性做法：子进程走完「读到 null」之后停在一个屏障文件上等，
 * 两个都读到 null 了再一起放行去写 —— 这一步把概率极小的竞争变成必现。
 *
 * 用法：node scripts/verify-s81-race.mjs
 */
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = pathToFileURL(join(ROOT, 'out/verify/main')).href

let checks = 0
function assert(cond, msg) {
  checks += 1
  if (!cond) throw new Error(`断言失败：${msg}`)
}
function equal(a, b, msg) {
  assert(JSON.stringify(a) === JSON.stringify(b), `${msg}（期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}）`)
}

const dir = mkdtempSync(join(tmpdir(), 'sb-race-'))
const dbPath = join(dir, 'db.sqlite')
const vaultDir = join(dir, 'vault')
const barrierPrefix = join(dir, 'ready-')
const goFile = join(dir, 'go')

/* ── 主进程侧：建库、建分支、初始化保险库 ───────────────── */
const { openAppDatabase } = await import(`${OUT}/db/index.js`)
const { Vault } = await import(`${OUT}/crypto/vault.js`)
const { VaultStore } = await import(`${OUT}/crypto/store.js`)

const app = openAppDatabase(dbPath)
const role = app.repos.roles.create({ name: 'r' })
const branch = app.repos.branches.create({
  roleId: role.id,
  name: '并发分支',
  securityOverride: 'encrypted'
})
const bootstrap = new Vault(new VaultStore(vaultDir), app.db)
await bootstrap.initialize('主密码')
assert(
  app.db.prepare('SELECT crypto_ref AS r FROM branch WHERE id = :id').get({ id: branch.id }).r === null,
  '起始状态：分支还没有密钥（否则测不到「首次并发」）'
)
app.close()

/* ── 子进程脚本：读 → 屏障 → 写 ──────────────────────── */
const childScript = join(dir, 'child.mjs')
writeFileSync(
  childScript,
  `
const [dbPath, vaultDir, branchId, tag, outFile, goFile] = process.argv.slice(2)
const { writeFileSync, existsSync } = await import('node:fs')
const { openAppDatabase } = await import(${JSON.stringify(`${OUT}/db/index.js`)})
const { Vault } = await import(${JSON.stringify(`${OUT}/crypto/vault.js`)})
const { VaultStore } = await import(${JSON.stringify(`${OUT}/crypto/store.js`)})

const app = openAppDatabase(dbPath)
const vault = new Vault(new VaultStore(vaultDir), app.db)
await vault.unlock('主密码')

// 读完 crypto_ref 之后先落一个标签，然后停在屏障上
const before = app.db.prepare('SELECT crypto_ref AS r FROM branch WHERE id = :id').get({ id: branchId }).r
writeFileSync(outFile, before === null ? 'null' : 'set')
writeFileSync(${JSON.stringify(barrierPrefix)} + tag, '1')
while (!existsSync(goFile)) {
  await new Promise((r) => setTimeout(r, 2))
}

let key
try {
  key = vault.ensureBranchKey(branchId)
  console.log('KEY:' + key.toString('hex'))
} catch (err) {
  console.log('ERR:' + (err && err.message ? err.message : String(err)))
} finally {
  app.close()
}
`,
  'utf8'
)

const tagFile = (tag) => join(dir, `before-${tag}`)

function spawnChild(tag) {
  const child = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', childScript, dbPath, vaultDir, branch.id, tag, tagFile(tag), goFile],
    { stdio: 'pipe' }
  )
  let out = ''
  child.stdout.on('data', (d) => (out += d))
  child.stderr.on('data', (d) => (out += d))
  const done = new Promise((r) => child.on('close', () => r(out)))
  return { child, done }
}

const a = spawnChild('A')
const b = spawnChild('B')

const waitFor = async (file, label) => {
  for (let i = 0; i < 3000; i += 1) {
    if (existsSync(file)) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error(`等不到 ${label}（${file}）`)
}

await Promise.all([waitFor(barrierPrefix + 'A', '进程A 就绪'), waitFor(barrierPrefix + 'B', '进程B 就绪')])

// 两个都确认「此刻库里还没有密钥」，这才是真正的并发首次
equal(readFileSync(tagFile('A'), 'utf8'), 'null', '进程A 读到的 crypto_ref 是空的')
equal(readFileSync(tagFile('B'), 'utf8'), 'null', '进程B 读到的 crypto_ref 是空的')

writeFileSync(goFile, '1') // 一起放行
const [outA, outB] = await Promise.all([a.done, b.done])

const keyOf = (out) => {
  const line = out.split('\n').find((l) => l.startsWith('KEY:'))
  return line ? line.slice(4).trim() : null
}
const errOf = (out) => {
  const line = out.split('\n').find((l) => l.startsWith('ERR:'))
  return line ? line.slice(4).trim() : null
}

const kA = keyOf(outA)
const kB = keyOf(outB)
assert(!errOf(outA), `进程A 不该报错：${errOf(outA)}`)
assert(!errOf(outB), `进程B 不该报错：${errOf(outB)}`)
assert(kA && kB, '两个进程都应拿到密钥')

/* ── 结论：两个进程必须拿到同一把密钥 ───────────────────
 * 修复前：各生成一把，各返回自己的 → 两边不一致，且落盘只剩后写的那把，
 *         先写那半边的条目永久解不开（静默数据丢失）。
 * 修复后：条件写让第二个进程写不进去，回头读第一个进程写下的那把 → 一致。
 */
assert(
  kA === kB,
  `两个进程必须拿到同一把密钥（A=${String(kA).slice(0, 16)}… B=${String(kB).slice(0, 16)}…）。` +
    '不一致说明后写覆盖了先写，先写那半边的条目会永久解不开。'
)

/* ── 落盘的密钥必须能被第三方解出并解开数据 ─────────────── */
const verify = openAppDatabase(dbPath)
const checkVault = new Vault(new VaultStore(vaultDir), verify.db)
await checkVault.unlock('主密码')
const ref = verify.db
  .prepare('SELECT crypto_ref AS r FROM branch WHERE id = :id')
  .get({ id: branch.id }).r
assert(typeof ref === 'string' && ref.length > 0, 'crypto_ref 已落盘')

// 第三方用落盘的密钥解一个字段，必须解得出正确内容
const sealed = checkVault.sealField(branch.id, 'entry-race', 'body_md', '并发下写下的内容')
equal(
  checkVault.openField(branch.id, 'entry-race', 'body_md', sealed),
  '并发下写下的内容',
  '落盘后的密钥能正常加解密'
)

verify.close()
rmSync(dir, { recursive: true, force: true })

console.log(`\n✅ S8.1 并发验收通过：${checks} 项断言`)
