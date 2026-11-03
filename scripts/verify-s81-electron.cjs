/**
 * S8.1 的「在真实 Electron 里」验收：D31 的三个技术前提必须在实际运行环境成立。
 *
 * 为什么单独有这个文件：`verify-s81.ts` 跑在系统 Node 22.21.1 上，
 * 而应用跑在 Electron 45.2.1 / Node 24.22.1 上。两套 `node:crypto` 的实现
 * 理论上一致，但 D31 其中两条否决理由（Argon2id 不可用、XChaCha20 不可用）
 * 本身就是「实测才知道」的结论——那就必须在**真正会被运行的那个环境**里实测。
 *
 * 检查四件事：
 *   1. scrypt(N=2^15,r=8,p=3) 在 Electron 里能跑（参数不需要降级）
 *   2. AES-256-GCM 能正确往返 UTF-8 中文（本项目正文全是中文）
 *   3. chacha20-poly1305 不可用 —— D31 否决 XChaCha20 的依据
 *   4. argon2 不在 getHashes() 里 —— D31 否决 Argon2id 的依据
 *
 * 用法：npm run verify:s81:electron
 * 非零退出 = 前提不成立，D31 需要重议。
 */
const { app } = require('electron')
const { scrypt, createCipheriv, createDecipheriv, randomBytes, getHashes } = require('node:crypto')

let checks = 0
const failures = []
function check(cond, msg) {
  checks += 1
  if (!cond) failures.push(msg)
  console.log(`${cond ? '✓' : '✗'} ${msg}`)
}
function equal(actual, expected, msg) {
  check(JSON.stringify(actual) === JSON.stringify(expected), `${msg}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`)
}

function finish() {
  console.log('')
  if (failures.length) {
    console.log(`❌ S8.1 Electron 环境验收失败：${failures.length}/${checks} 项`)
    for (const f of failures) console.log(`   ✗ ${f}`)
    process.exit(1)
  }
  console.log(`✅ S8.1 Electron 环境验收通过：${checks} 项断言（Electron ${process.versions.electron} / Node ${process.versions.node}）`)
  process.exit(0)
}

app.whenReady().then(() => {
  console.log(`环境：Electron ${process.versions.electron} / Node ${process.versions.node}\n`)

  const salt = randomBytes(16)
  const started = Date.now()

  scrypt('测试主密码', salt, 32, { N: 32768, r: 8, p: 3, maxmem: 128 * 1024 * 1024 }, (err, key) => {
    const ms = Date.now() - started

    /* 1. D31 的参数必须在 Electron 里原样可跑，不能因为环境差异被迫降级 */
    if (err) {
      check(false, `scrypt(N=2^15,r=8,p=3) 在 Electron 里能跑 —— 实际失败：${err.message}`)
      finish()
      return
    }
    check(true, `scrypt(N=2^15,r=8,p=3) 在 Electron 里能跑（${ms}ms，D31 实测基准 307ms）`)
    equal(key.length, 32, '派生密钥 32 字节')

    /* 参数可复现：同样的输入必须得到同样的密钥，否则重启就解不开 */
    scrypt('测试主密码', salt, 32, { N: 32768, r: 8, p: 3, maxmem: 128 * 1024 * 1024 }, (err2, key2) => {
      if (err2) {
        check(false, `第二次派生失败：${err2.message}`)
        finish()
        return
      }
      check(key.equals(key2), '同一密码 + 同一 salt 在 Electron 里派生结果稳定')

      /* 2. AES-GCM 中文往返（本项目正文、标题全是中文） */
      const iv = randomBytes(12)
      const plain = '体检报告：血压 118/76，医生说三个月后复查 🩺'
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.from('aad-test', 'utf8'))
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      const tag = cipher.getAuthTag()

      const decipher = createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAAD(Buffer.from('aad-test', 'utf8'))
      decipher.setAuthTag(tag)
      const round = Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
      equal(round, plain, 'AES-256-GCM 往返中文 + emoji 无损')

      /* 篡改必须被发现——同一条性质在 Electron 里也要成立 */
      const flipped = Buffer.from(body)
      flipped[0] ^= 0x01
      let detected = false
      try {
        const d2 = createDecipheriv('aes-256-gcm', key, iv)
        d2.setAAD(Buffer.from('aad-test', 'utf8'))
        d2.setAuthTag(tag)
        Buffer.concat([d2.update(flipped), d2.final()])
      } catch {
        detected = true
      }
      check(detected, 'AES-GCM 在 Electron 里能发现字节篡改')

      /* 3. D31 否决 XChaCha20 的依据：这个 cipher 在本环境不可用 */
      let chachaUnavailable = false
      try {
        createCipheriv('chacha20-poly1305', key, randomBytes(12))
      } catch {
        chachaUnavailable = true
      }
      check(chachaUnavailable, 'chacha20-poly1305 在 Electron 里不可用（D31 否决 XChaCha20 的依据成立）')

      /* 4. D31 否决 Argon2id 的依据：node:crypto 不导出 argon2 */
      const hasArgon = getHashes().some((h) => /argon/i.test(h))
      check(!hasArgon, 'node:crypto 不提供 argon2（D31 否决 Argon2id 的依据成立）')

      finish()
    })
  })
})
