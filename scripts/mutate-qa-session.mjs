import { mutateQaSend } from './lib/mutate-qa-send.mjs'

mutateQaSend('verify-qa-session', 'DELIVERY', [
  ['DATABASE', 'deps.getDb() !== db ||', '', 'qa'],
  ['ANSWER', 'simulated: false, answer', 'simulated: true, answer'],
  ['EXACT', 'requestQa)(body, apiKey', "requestQa)({ ...body, question: 'changed' }, apiKey"],
  ['KEY', 'if (!apiKey.trim())', 'if (false)'],
  ['CONFIG', 'latest.model !== body.model', 'false'],
  ['INVALID_RESPONSE', "case 'INVALID_RESPONSE':", ''],
  ['NETWORK', "case 'NETWORK':", ''],
  ['TIMEOUT', "case 'TIMEOUT':", ''],
  ['CANCEL_WAIT', 'running?.abort();', ''],
  ['DELETE', 'if (epoch !== generation || !matches(requestId, current.body.sources))\n                        return stale;\n                    return { ok: true', 'return { ok: true']
])
