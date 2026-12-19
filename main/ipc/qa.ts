import type { WebContents } from 'electron'
import { IPC } from '../../shared/ipc'
import { createQaSession } from '../search/qa'

/** 每个窗口独占来源表。子框架和导航前的旧页面不能操作新页面的请求。 */
export function bindQaWindow(contents: WebContents, deps: Parameters<typeof createQaSession>[0]): () => void {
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
  contents.ipc.handle(IPC.QA_SEARCH, (event, payload) =>
    event.senderFrame === contents.mainFrame ? session.search(payload) : { ok: false, code: 'UNAVAILABLE' })
  contents.ipc.handle(IPC.QA_LOCATE, (event, payload) =>
    event.senderFrame === contents.mainFrame ? session.locate(payload) : { ok: false, code: 'UNAVAILABLE' })
  return clear
}
