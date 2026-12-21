import type { WebContents } from 'electron'
import { QA_SEND_IPC, QA_LOCAL_IPC } from '../../shared/qa'
import type { OfflineModel } from '../search/qa-semantic'
import { IPC } from '../../shared/ipc'
import { createQaSession } from '../search/qa'

/** 每个窗口独占来源表。子框架和导航前的旧页面不能操作新页面的请求。 */
export function bindQaWindow(contents: WebContents, deps: Parameters<typeof createQaSession>[0] & {
  offlineModel: OfflineModel
  downloadModel(): Promise<void>
}): () => void {
  const session = createQaSession(deps)
  const reset = () => session.setRole('')
  const clear = () => session.clear()
  contents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) reset()
  })
  contents.on('render-process-gone', reset)
  contents.once('destroyed', reset)
  contents.ipc.on(IPC.QA_ROLE, (event, roleId) => {
    if (event.senderFrame === contents.mainFrame) session.setRole(typeof roleId === 'string' ? roleId : '')
  })
  contents.ipc.on(IPC.QA_CLEAR, (event) => {
    if (event.senderFrame === contents.mainFrame) clear()
  })
  contents.ipc.handle(QA_SEND_IPC.PREVIEW, (event, payload) =>
    event.senderFrame === contents.mainFrame ? session.preview(payload) : { ok: false, code: 'UNAVAILABLE' })
  contents.ipc.handle(QA_SEND_IPC.CONFIRM, (event, previewId) =>
    event.senderFrame === contents.mainFrame ? session.confirm(previewId) : { ok: false, code: 'UNAVAILABLE' })
  contents.ipc.on(QA_SEND_IPC.CANCEL, event => {
    if (event.senderFrame === contents.mainFrame) session.cancel()
  })
  contents.ipc.handle(IPC.QA_BRANCHES, event =>
    event.senderFrame === contents.mainFrame ? session.branches() : [])
  contents.ipc.handle(QA_LOCAL_IPC.HYBRID, (event, payload, question) =>
    event.senderFrame === contents.mainFrame
      ? session.searchHybrid(payload, question, deps.offlineModel)
      : { ok: false, code: 'UNAVAILABLE' })
  contents.ipc.handle(QA_LOCAL_IPC.DOWNLOAD, async event => {
    if (event.senderFrame !== contents.mainFrame || deps.isVaultLocked()) return false
    try {
      await deps.downloadModel()
      return true
    } catch {
      return false
    }
  })
  contents.ipc.handle(IPC.QA_SEARCH, (event, payload) =>
    event.senderFrame === contents.mainFrame ? session.search(payload) : { ok: false, code: 'UNAVAILABLE' })
  contents.ipc.handle(IPC.QA_LOCATE, (event, payload) =>
    event.senderFrame === contents.mainFrame ? session.locate(payload) : { ok: false, code: 'UNAVAILABLE' })
  // 只有主进程的锁库和数据变更需要通知界面。用户主动清空时不回送事件。
  return () => {
    clear()
    if (!contents.isDestroyed()) contents.send(IPC.QA_INVALIDATED)
  }
}
