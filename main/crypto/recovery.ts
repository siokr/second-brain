/**
 * 恢复码的编解码（D31 偏好 3：12 个词，256 词表）。
 *
 * ## 格式
 *
 * 12 个词 → 12 字节 → 前 11 字节是熵、最后 1 字节是校验：
 *
 *   word[0..10]  = 11 字节随机（88 bit 熵）
 *   word[11]     = sha256(word[0..10])[0]   ← 校验字节
 *
 * ## 为什么校验必须做、而且必须在这里做
 *
 * 用户原话：「恢复码一辈子可能只抄一次，抄错一次就永久丢数据」。
 * 没有校验时，抄错一个词的表现是「解不开」——用户**无法分辨**
 * 是自己抄错了，还是保险库损坏了，于是不知道该重抄还是该找备份。
 * 有校验时能直接说「第 7 个词对不上，请逐词核对」，这是行动指引。
 *
 * 8 bit 校验能挡住 255/256 的单词错误；抄错两个词时漏检率也很低
 * （两个错误恰好互相抵消的概率约 1/256）。
 *
 * ## 为什么不做「按词逐个校验」
 *
 * 有人会想给每个词加校验位提高检出率——那会让恢复码变长（12 → 18 个词），
 * 与偏好 3「不容易抄错」里的「短」冲突。整体校验 + 明确的第几个词定位提示
 * 是更好的权衡：校验位能告诉你「错了」，词表能告诉你「大概是哪个词」。
 */
import { createHash, hkdfSync, randomBytes } from 'node:crypto'
import { RECOVERY_WORDS, WORDS, WORD_INDEX } from './wordlist'
import { RecoveryError } from './errors'

/** 熵字节数：12 词 - 1 个校验词 = 11 字节 */
const ENTROPY_BYTES = RECOVERY_WORDS - 1

/** 校验字节：sha256(熵)[0] */
export function checksumByte(entropy: Buffer): number {
  return createHash('sha256').update(entropy).digest()[0]
}

/**
 * 规范化用户输入：大小写、多余空格、连字符、数字序号都要能容错。
 *
 * 用户抄的是「第 1 个词是 xxx」这种带序号的纸，粘贴时可能带 `1.` `1)` `1、`。
 * 这里全部剥掉——**不要求用户抄得跟程序一样整齐**。
 * 但**不做模糊匹配**：拼错的词绝不猜（猜错等于解错密钥，比报错更糟）。
 */
export function normalizeRecoveryInput(input: string): string[] {
  return input
    .normalize('NFKC') // 全角字母/空格 → 半角
    .toLowerCase()
    .split(/[\s,，、;；]+/)
    .map((token) => token.replace(/^\d+[.)、:：]?/, '')) // 去掉行首序号
    .filter((token) => token.length > 0)
}

/** 校验词表里的每个词，返回不认识的词（用于给出「第 n 个词不认识」的准确提示） */
export function unknownWords(words: readonly string[]): { index: number; word: string }[] {
  const bad: { index: number; word: string }[] = []
  words.forEach((word, index) => {
    if (!WORD_INDEX.has(word)) bad.push({ index: index + 1, word })
  })
  return bad
}

/** 生成一个新的恢复码，返回词数组与拼好的字符串（第 n 个词编好号，方便抄） */
export function generateRecoveryCode(): { words: string[]; text: string } {
  const entropy = randomBytes(ENTROPY_BYTES)
  const words: string[] = []
  for (const byte of entropy) words.push(WORDS[byte])
  words.push(WORDS[checksumByte(entropy)])
  return { words, text: formatRecoveryCode(words) }
}

/**
 * 编号格式：` 1. able`，**每行 2 个**。
 *
 * 为什么是 2 个而不是 4 个：这个字符串显示在 280px 宽的侧栏里（S8.3 实测）。
 * 每行 4 个时，第 3、4 个词会被切在可视区外——用户看到 12 个词里只有 6 个完整，
 * 抄下来必然缺词。而恢复码抄错等于永久丢数据。
 * 每行 2 个在 280px 里放得下，且上下排布更像「一张纸」，抄的时候不容易串行。
 */
export function formatRecoveryCode(words: readonly string[]): string {
  const SEPARATOR = '  '
  const lines: string[] = []
  for (let i = 0; i < words.length; i += 2) {
    const chunk = words.slice(i, i + 2)
    lines.push(
      chunk.map((w, j) => `${String(i + j + 1).padStart(2, ' ')}. ${w.padEnd(9, ' ')}`).join(SEPARATOR)
    )
  }
  return lines.join('\n')
}

export interface RecoveryParseResult {
  entropy: Buffer
  words: string[]
}

/**
 * 解析并校验恢复码。失败时抛 `VaultError`，且**说清是第几个词**。
 *
 * 三类错误分开报，因为它们对应完全不同的下一步：
 * - 词数不对 → 你少抄/多抄了
 * - 有不认识的词 → 你抄错了某个词（指出第几个）
 * - 校验位不符 → 词都认识但顺序或内容错了一个（提示逐词核对）
 */
export function parseRecoveryCode(input: string): RecoveryParseResult {
  const words = normalizeRecoveryInput(input)

  if (words.length !== RECOVERY_WORDS) {
    throw new RecoveryError(
      'BAD_FORMAT',
      `恢复码应该是 ${RECOVERY_WORDS} 个词，你输入了 ${words.length} 个。`
    )
  }

  const unknown = unknownWords(words)
  if (unknown.length > 0) {
    const detail = unknown.map((u) => `第 ${u.index} 个「${u.word}」`).join('、')
    throw new RecoveryError('BAD_FORMAT', `这些词不在恢复码词表里：${detail}。请对照原稿逐字检查。`)
  }

  // 词都在表里，转回字节
  const bytes = Buffer.from(words.map((word) => WORD_INDEX.get(word) as number))
  const entropy = bytes.subarray(0, ENTROPY_BYTES)
  const expected = checksumByte(entropy)
  const actual = bytes[ENTROPY_BYTES]

  if (expected !== actual) {
    throw new RecoveryError(
      'BAD_FORMAT',
      `恢复码校验位对不上（最后一个词应为「${WORDS[expected]}」，你写的是「${words[RECOVERY_WORDS - 1]}」）。` +
        '这通常意味着中间某个词抄错或顺序颠倒了，请逐词核对原稿。'
    )
  }

  return { entropy: Buffer.from(entropy), words }
}

/**
 * 恢复码 → 用于包裹主密钥的密钥。
 *
 * **注意这里不用 scrypt**：88 bit 熵本身已经足够抵抗暴力破解（2^88），
 * 再叠一层 307ms 的慢 KDF 只是让每次「用恢复码恢复」多等 0.3 秒，不增加实质安全性。
 * 主密码不同——用户选的密码可能只有 40 bit 熵，所以必须走 scrypt。
 * 这个区别是刻意的，不是漏了。
 *
 * 用 HKDF 而不是直接拿熵当密钥：把「恢复码的熵」和「包裹主密钥的密钥」
 * 在密码学上分开，即使熵泄露也不会直接等于 KEK 泄露（域分离）。
 */
export function recoveryKeyFromEntropy(entropy: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', entropy, Buffer.alloc(0), 'second-brain:recovery-kek:v1', 32))
}
