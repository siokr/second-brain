/**
 * S14b 验收 · #12 粘贴图片。
 *
 * ## 为什么不发合成 paste 事件
 *
 * Chromium 的 `ClipboardEvent` 构造器不可靠地传递 clipboardData，
 * 合成事件也不经过系统剪贴板。这里只验"这件事能不能成"：
 * 图片字节 → 附件（内容寻址）→ 读回一致 → 正文引用 → 渲染出图。
 *
 * ## 为什么用刷新而不是点卡片
 *
 * 点**同一张已选中的卡**是空操作（`editEntry` 只在切换时重读），
 * 而库里刚写的正文界面不会自动感知。手工实测时也是靠整页刷新才验通的。
 *
 * 依赖由调用方注入：ev / sleep / check / waitFor / reload。
 */
export async function runPasteImageChecks({ ev, sleep, check, waitFor, reload }) {
  /*
   * 先把界面恢复到"记忆栏 + 一个有内容的分支"。
   *
   * 粘贴必须挂在"已保存的条目"上（附件表要有 entryId），而前面几节跑完后
   * 界面可能停在别的导航项、或者停在空分支 —— 不先复原，这里取到的标题是空的。
   * 这一节会整页刷新，所以顺便把状态复位成这样最稳。
   */
  await reload()
  await sleep(600)

  /* 树里挑一个真的有条目的分支：种子里条目挂在深层分支上，根分支通常是空的 */
  const picked = await ev(`(async () => {
    const rows = [...document.querySelectorAll('.side .tree .row')]
    if (!rows.length) return { ok: false, reason: '树是折叠的' }
    for (const row of rows) {
      const name = row.querySelector('.name')?.textContent ?? ''
      if (name.includes('抽卡')) {
        row.click()
        return { ok: true, name }
      }
    }
    rows[0].click()
    return { ok: true, name: '第一个' }
  })()`)
  await sleep(700)

  /* 树可能是折叠的：展开再选 */
  if (!picked?.ok) {
    await ev(`document.querySelector('[data-test="tree-toggle"]')?.click()`)
    await sleep(500)
    await ev(`(() => {
      const rows = [...document.querySelectorAll('.side .tree .row')]
      rows.find((r) => (r.querySelector('.name')?.textContent ?? '').includes('抽卡'))?.click()
    })()`)
    await sleep(700)
  }

  const hasCards = await waitFor(`document.querySelectorAll('.side .card').length >= 1`, 6000)
  if (hasCards) {
    await ev(`document.querySelector('.side .card')?.click()`)
    await sleep(700)
  }
  check('能打开一条已保存的条目（粘贴的前提）', hasCards === true, picked?.name ?? '')

  /* ① 正文框是 textarea（粘贴事件才有地方挂） */
  const input = await ev(`(() => {
    const el = document.querySelector('.body-input')
    return el ? { tag: el.tagName, isTextarea: el.tagName === 'TEXTAREA' } : null
  })()`)
  check('正文框是 textarea（能接收粘贴）', input?.isTextarea === true, input?.tag ?? '缺失')

  /* 记住当前条目标题，后面只改这一条，避免验错对象 */
  const title = await ev(`document.querySelector('.title-input')?.value ?? ''`)
  check('当前打开了一条条目', title.length > 0, title || '空')

  /*
   * ② 存一张真实 PNG 作为附件，然后读回字节比对。
   * 用 canvas 现画一张，避免依赖外部文件。
   */
  const made = await ev(`(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 200
    canvas.height = 110
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#d8a657'
    ctx.fillRect(0, 0, 200, 110)
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'))
    const bytes = new Uint8Array(await blob.arrayBuffer())

    const roles = await window.bridge.listRoles()
    const all = await window.bridge.listBranches(roles[0].id)
    let target = null
    for (const branch of all) {
      const found = await window.bridge.listEntries(branch.id)
      const hit = found.find((item) => item.title === ${JSON.stringify(title)})
      if (hit) {
        target = hit
        break
      }
    }
    if (!target) return { error: '找不到当前打开的条目' }

    const added = await window.bridge.addAttachment({
      entryId: target.id,
      filename: 'pasted-verify.png',
      mime: 'image/png',
      bytes
    })
    const back = new Uint8Array(await window.bridge.readAttachment(added.attachment.sha256))

    return {
      sha: added.attachment.sha256,
      bytesSize: bytes.byteLength,
      backSize: back.byteLength,
      headMatches: back[0] === bytes[0] && back[1] === bytes[1],
      path: added.path
    }
  })()`)

  check('能把图片存成附件', (made?.sha ?? '').length === 64, made?.error ?? (made?.sha ?? '').slice(0, 8))
  check(
    '读回来的字节与写入一致（不是空壳）',
    made?.bytesSize === made?.backSize && made?.headMatches === true,
    `${made?.bytesSize} → ${made?.backSize}`
  )
  check(
    '按内容寻址落盘（路径里是 sha256）',
    typeof made?.path === 'string' && made.path.includes(made.sha.slice(0, 2)) && made.path.includes(made.sha),
    (made?.path ?? '').split(/[\\/]/).slice(-2).join('/')
  )

  /* ③ 把引用写进正文，库里应当立刻有这个标记 */
  const wrote = await ev(`(async () => {
    const roles = await window.bridge.listRoles()
    const all = await window.bridge.listBranches(roles[0].id)
    for (const branch of all) {
      const found = await window.bridge.listEntries(branch.id)
      const hit = found.find((item) => item.title === ${JSON.stringify(title)})
      if (!hit) continue
      await window.bridge.updateEntry({
        entryId: hit.id,
        bodyMd: '前\\n\\n![粘贴的图](attachment://' + ${JSON.stringify(made?.sha ?? '')} + ')\\n\\n后'
      })
      const again = await window.bridge.listEntries(branch.id)
      const after = again.find((item) => item.id === hit.id)
      return { body: (after?.bodyMd ?? '').slice(0, 50), hasRef: (after?.bodyMd ?? '').includes('attachment://') }
    }
    return { body: '', hasRef: false }
  })()`)
  check('正文里写进了 attachment:// 引用', wrote?.hasRef === true, wrote?.body ?? '空')

  /* ④ 刷新后渲染：预览里应当出现一张真的解码出来的图 */
  await reload()
  await sleep(900)
  /*
   * 刷新后界面会回到默认分支（第一个根），而上面改的条目在深层分支 ——
   * 所以这里要**重新走一遍"展开树 → 选抽卡 → 点卡片"**，
   * 否则验的是另一条条目的正文，看起来就像"渲染失败"（这已经是第三次栽在同一处）。
   */
  await ev(`(() => {
    const toggle = document.querySelector('[data-test="tree-toggle"]')
    if (toggle && !document.querySelector('.side .tree .row')) toggle.click()
  })()`)
  await sleep(500)
  await ev(`(() => {
    const rows = [...document.querySelectorAll('.side .tree .row')]
    rows.find((r) => (r.querySelector('.name')?.textContent ?? '').includes('抽卡'))?.click()
  })()`)
  await sleep(700)
  await ev(`(() => {
    const cards = [...document.querySelectorAll('.side .card')]
    const target = cards.find((c) => (c.textContent ?? '').includes(${JSON.stringify(title)}))
    ;(target ?? cards[0])?.click()
  })()`)
  await sleep(800)
  await ev(`document.querySelectorAll('.ed-head .segbtn')[1]?.click()`)

  const shown = await waitFor(`document.querySelectorAll('.preview img').length >= 1`, 8000)
  /*
   * 图片是 data URL，`<img>` 进 DOM 之后还要**解码**才拿得到 naturalWidth。
   * 只等"元素出现"就立刻读，会偶发读到 0x0（实测抖过一次）。
   * 所以这里等"真的解码出尺寸"，而不是等到元素存在就完事。
   */
  const decoded = await waitFor(`(() => {
    const el = document.querySelector('.preview img')
    return Boolean(el && el.naturalWidth > 0)
  })()`, 5000)
  const img = await ev(`(() => {
    const el = document.querySelector('.preview img')
    if (!el) return null
    return {
      count: document.querySelectorAll('.preview img').length,
      src: el.src.slice(0, 22),
      natural: el.naturalWidth + 'x' + el.naturalHeight
    }
  })()`)
  check('预览里渲染出了 <img>', shown === true && img?.count === 1, `${img?.count ?? 0} 张`)
  check('图片用 data URL 内联（不依赖 file:// 或外部协议）', (img?.src ?? '').startsWith('data:image/png'), img?.src ?? '')
  check('图片真的解码出来了（不是裂图）', decoded === true && img?.natural !== '0x0', img?.natural ?? '0x0')

  /* ⑤ 编辑态保留原始标记，用户能手工改 */
  await ev(`document.querySelectorAll('.ed-head .segbtn')[0]?.click()`)
  await sleep(300)
  const editing = await ev(`document.querySelector('.body-input')?.value ?? ''`)
  check(
    '编辑态保留 attachment:// 标记（可手工编辑）',
    String(editing).includes('attachment://'),
    String(editing).slice(0, 40)
  )
}
