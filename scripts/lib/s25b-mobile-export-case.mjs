import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from '../electron-ui-fixture.mjs'

/*
 * S25B 导出入口的真应用验收（从 verify-s25b-mobile-ui.mjs 拆出来，单文件 20KB 上限）：
 * 导出面板选「手机只读」→ 明文二次确认 → 主进程写 HTML → 回填提示 → 读回文件核对。
 */
const require = createRequire(import.meta.url)
const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const seed = require('../fixtures/s25b-phone-seed.cjs')

export async function runExportCase({ ok, eq, shot }) {
  await withElectronFixture({
    root: ROOT,
    label: 's25b-mobile-export',
    app: join(ROOT, 'scripts/fixtures/s25b-export-electron.cjs'),
    seed: seed.seedApp,
    env: ({ workspace }) => ({ S25B_SAVE_DIR: workspace })
  }, async (cdp, paths) => {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 780, deviceScaleFactor: 1, mobile: false })
    await cdp.evaluate(`Object.assign(window, { __q: (s) => document.querySelector(s), __qa: (s) => [...document.querySelectorAll(s)] }); true`)
    ok(await cdp.waitFor(`!!__q('[data-nav="export"]')`, 15000), 'APP_READY_EXPORT')
    await cdp.evaluate(`__q('[data-nav="export"]').click()`)
    ok(await cdp.waitFor(`!!__q('.export .btn-primary') && !!__q('[data-test="export-format-phone"]')`, 8000), 'EXPORT_PANEL_OPEN')

    const initial = await cdp.evaluate(`(() => ({
      formats: __qa('.export .formats button').map((el) => el.textContent.replace(/\\s+/g, ' ').trim()),
      fields: __qa('.export .field > span').map((el) => el.textContent.trim())
    }))()`)
    eq(initial.formats, ['Markdown 明文', 'JSON 明文', '加密包 需密码', '手机只读 明文'], 'EXPORT_FORMAT_BUTTONS')
    eq(initial.fields, ['导出范围', '格式'], 'EXPORT_KEYWORD_FIELDS_FIRST')

    await cdp.evaluate(`__q('[data-test="export-format-phone"]').click()`)
    ok(await cdp.waitFor(`__q('[data-test="export-format-phone"]').className.includes('is-active')`, 4000), 'PHONE_FORMAT_SELECTED')
    const phoneUi = await cdp.evaluate(`(() => ({
      fields: __qa('.export .field > span').map((el) => el.textContent.trim()),
      lede: __q('.export .lede').textContent.replace(/\\s+/g, ' ').trim(),
      submit: __q('.export .btn-primary').textContent.trim()
    }))()`)
    ok(await cdp.evaluate(`!__q('.export .warn-box') && __q('[data-test="export-format-phone"]').getAttribute('aria-pressed') === 'true'`), 'PHONE_FIXED_SCOPE')
    eq(phoneUi.fields, ['格式'], 'PHONE_FORMAT_HIDES_SCOPE')
    ok(phoneUi.lede.includes('手机只读包') && phoneUi.lede.includes('公开 / 可共享') && phoneUi.lede.includes('不含附件'), `PHONE_LEDE: ${phoneUi.lede}`)
    eq(phoneUi.submit, '导出', 'PHONE_SUBMIT_LABEL')

    await cdp.evaluate(`__q('.export .btn-primary').click()`)
    ok(await cdp.waitFor(`!!__q('.export .confirm-box .btn-danger')`, 4000), 'PHONE_CONFIRM_BOX')
    const confirm = await cdp.evaluate(`__q('.export .confirm-box .danger-lede').textContent.replace(/\\s+/g, ' ').trim()`)
    ok(confirm.includes('手机只读包') && confirm.includes('明文'), `PHONE_CONFIRM_TEXT: ${confirm}`)
    await shot(cdp, 's25b-export-phone.jpg')

    await cdp.evaluate(`__q('.export .confirm-box .btn-danger').click()`)
    ok(await cdp.waitFor(`!!__q('.export .result .warn-text, .export .result .ok-text')`, 20000), 'PHONE_EXPORT_RESULT')
    const result = await cdp.evaluate(`(() => ({
      message: __q('.export .result .warn-text, .export .result .ok-text').textContent.replace(/\\s+/g, ' ').trim(),
      reason: __q('.export .result .error') ? __q('.export .result .error').textContent.replace(/\\s+/g, ' ').trim() : null,
      path: __q('.export .result .hint') ? __q('.export .result .hint').textContent.trim() : null
    }))()`)
    eq(result.message, '已导出 3 条（手机只读包）', 'PHONE_EXPORT_MESSAGE')
    ok(result.reason && result.reason.includes('解锁保险库不会扩大手机包范围'), `PHONE_EXPORT_REASON: ${result.reason}`)
    ok(result.path && result.path.includes('export-1.html'), `PHONE_EXPORT_PATH: ${result.path}`)

    const file = join(paths.workspace, 'export-1.html')
    ok(existsSync(file), 'PHONE_FILE_WRITTEN')
    const exported = readFileSync(file, 'utf8')
    ok(exported.includes('id="phone-data"') && exported.includes('data-test="phone-app"'), 'PHONE_FILE_IS_PACKAGE')
    for (const item of seed.APP_PUBLIC) ok(exported.includes(item.title), `PHONE_FILE_HAS_${item.title}`)
    ok(!exported.includes(seed.APP_SECRET_TITLE) && !exported.includes(seed.APP_SECRET_BODY), 'PHONE_FILE_NO_SECRET')
    ok(exported.includes('"hasHidden":true'), 'PHONE_FILE_HAS_HIDDEN_FLAG')
    ok(!exported.includes('http://') && !exported.includes('https://'), 'PHONE_FILE_NO_EXTERNAL_URL')
    eq(cdp.consoleErrors, [], `EXPORT_CONSOLE_ERRORS: ${cdp.consoleErrors.join(' / ')}`)
  })

}
