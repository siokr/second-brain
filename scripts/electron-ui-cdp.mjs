import { once } from 'node:events'

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function stopElectron(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  const exited = once(child, 'exit', { signal: AbortSignal.timeout(5000) })
  child.kill()
  await exited
}

export async function connectToElectron(port, options) {
  let url
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) })
      const targets = await response.json()
      url = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl)?.webSocketDebuggerUrl
      if (url) break
    } catch {
      /* Electron 仍在启动。 */
    }
    await sleep(250)
  }
  if (!url) throw new Error('连不上 Electron 的调试端口')

  return connectSocket(url, options)
}

export async function connectToChildElectron({ port, browserPath, pid }, options) {
  const browser = await connectSocket(`ws://127.0.0.1:${port}${browserPath}`)
  try {
    const { result } = await browser.send('SystemInfo.getProcessInfo')
    const browserPid = result.processInfo.find(info => info.type === 'browser')?.id
    if (browserPid !== pid) throw new Error(`拒绝连接其它 Electron 进程：本轮 PID ${pid}，调试端 PID ${browserPid}`)
    return await connectToElectron(port, options)
  } finally {
    browser.close()
  }
}

async function connectSocket(url, { acceptDialog } = {}) {
  const socket = new WebSocket(url)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })

  let sequence = 0
  const pending = new Map()
  const consoleErrors = []
  const consoleWarnings = []
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence
      const timeout = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`Electron 调试命令超时：${method}`))
      }, 10000)
      pending.set(id, { resolve, reject, timeout })
      socket.send(JSON.stringify({ id, method, params }))
    })
  }

  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    const request = pending.get(message.id)
    if (request) {
      pending.delete(message.id)
      clearTimeout(request.timeout)
      if (message.error) request.reject(new Error(message.error.message))
      else request.resolve(message)
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails
      consoleErrors.push(details.exception?.description ?? details.text)
    }
    if (message.method === 'Runtime.consoleAPICalled') {
      const { type, args } = message.params
      const line = args.map((arg) => arg.value ?? arg.description ?? arg.unserializableValue ?? '').join(' ')
      if (type === 'error') consoleErrors.push(line)
      if (type === 'warning' || type === 'warn') consoleWarnings.push(line)
    }
    if (message.method === 'Log.entryAdded') {
      const { level, source, text } = message.params.entry
      if (level === 'error' && source !== 'network') consoleErrors.push(`日志错误：${text}`)
    }
    if (message.method === 'Page.javascriptDialogOpening' && acceptDialog) {
      const accept = acceptDialog(message.params)
      void send('Page.handleJavaScriptDialog', { accept }).catch((error) => consoleErrors.push(error.message))
    }
  })

  async function evaluate(expression) {
    const { result } = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
    })
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    }
    return result.result.value
  }

  async function waitFor(expression, ms = 9000) {
    const deadline = Date.now() + ms
    while (Date.now() < deadline) {
      if (await evaluate(`(() => { try { return Boolean(${expression}) } catch { return false } })()`)) return true
      await sleep(90)
    }
    return false
  }

  return { close: () => socket.close(), consoleErrors, consoleWarnings, evaluate, send, waitFor }
}
