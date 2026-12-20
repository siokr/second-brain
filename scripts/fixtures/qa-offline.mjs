import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'

// 只改演示副本。主进程仍走正式预览、单次确认、取密钥、序列化及完整响应校验。
async function mockHttp(url, init) {
  if (url !== 'https://demo.invalid/v1/chat/completions' || init.method !== 'POST' ||
      !init.headers.authorization?.startsWith('Bearer ')) throw new Error('unexpected request')
  const payload = JSON.parse(init.body)
  const { question, sources } = JSON.parse(payload.messages[1].content)
  if (question.includes('等待')) {
    return new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
    })
  }
  if (question.includes('故障')) return new Response('PRIVATE_SERVICE_ERROR', { status: 503 })
  const answer = question.includes('数据库')
    ? { status: 'insufficient', claims: [] }
    : { status: 'answered', claims: [{ text: '阅读器后端端口为 8081。', refs: [sources[0].ref] }] }
  const usage = answer.status === 'answered' ? {
    prompt_tokens: 143, completion_tokens: 42, total_tokens: 185,
    prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 143
  } : undefined
  return Response.json({ usage, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }] })
}

export function installQaMock(app) {
  assert.equal(dirname(resolve(app)), resolve('tmp'))
  const file = join(app, 'main/index.js')
  const src = readFileSync(file, 'utf8')
  assert.match(src, /readApiKey: \(\) => aiStore\.readApiKey\(\)/)
  writeFileSync(file, 'globalThis.fetch = ' + mockHttp.toString() + ';\n' + src)
}
