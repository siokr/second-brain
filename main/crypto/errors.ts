/**
 * 加密层的错误（D31「报错必须说人话」）。
 *
 * 为什么不直接抛 OpenSSL 的原文：用户在界面上看到
 * `unable to authenticate data` / `Unsupported state or unable to authenticate data`
 * 是没有任何行动指引的。所以对外一律走这里：
 * - `code` 给程序判断（要不要弹解锁框、要不要提示换恢复码）
 * - `message` 给人看，中文，说清「发生了什么 + 下一步做什么」
 * - `hint` 补一句具体动作，界面可以显示在第二行
 *
 * **诚实的边界**：密码错、位置挪了、内容被改了，在 AES-GCM 里是**同一个认证失败**，
 * 密码学上无法区分。所以 `DECRYPT_FAILED` 的文案必须把三种可能都说到，
 * 不许假装能分辨——那会让用户排错方向。
 */
export type VaultErrorCode =
  /** 主密码不对。只有密码这一个变量时才能这么确定（解包分支密钥） */
  | 'BAD_PASSWORD'
  /** 解不开：密码 / 位置 / 内容三者之一有问题，无法区分 */
  | 'DECRYPT_FAILED'
  /** 不是本系统认识的密文格式（前缀不对、base64 坏了、长度不足） */
  | 'BAD_FORMAT'
  /** 这个分支还没有密钥 */
  | 'NO_KEY'
  /** 内部用法错误（密钥长度不对等），属 bug 不是用户问题 */
  | 'INTERNAL'

const HINTS: Record<VaultErrorCode, string> = {
  BAD_PASSWORD: '再输一次；如果确实忘了，用恢复码重新设置主密码。',
  DECRYPT_FAILED: '先确认解锁的是同一个保险库；如果还失败，这段内容可能已损坏，不要覆盖它，先备份数据库。',
  BAD_FORMAT: '这段内容不是本系统写的密文。不要覆盖原值，先备份数据库再排查。',
  NO_KEY: '在保险库里为这个分支解锁一次即可。',
  INTERNAL: '这是程序内部的问题，不是你的操作错误。'
}

export class VaultError extends Error {
  readonly code: VaultErrorCode
  readonly hint: string

  constructor(code: VaultErrorCode, message: string) {
    super(message)
    this.name = 'VaultError'
    this.code = code
    this.hint = HINTS[code]
  }
}

/**
 * 给界面用的一句话（不含任何密码学原文）。
 * 判断一条错误是不是「说人话」，用这个函数而不是读 message——
 * 这样以后加新错误码时，只要走这里就自动合格。
 */
export function describeVaultError(err: unknown): { message: string; hint: string } {
  if (err instanceof VaultError) return { message: err.message, hint: err.hint }
  return {
    message: '保险库操作失败。',
    hint: '如果反复出现，先备份数据库再排查。'
  }
}
