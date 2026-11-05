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
  /** 主密码 / 恢复码不对。只有这一个变量时才能这么确定 */
  | 'BAD_PASSWORD'
  /** 解不开：密码 / 位置 / 内容三者之一有问题，无法区分 */
  | 'DECRYPT_FAILED'
  /** 不是本系统认识的密文格式（前缀不对、base64 坏了、长度不足、恢复码校验失败） */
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

/**
 * 恢复码专属的提示。
 *
 * 为什么单独一套：`BAD_FORMAT` 的默认提示是「内容不是本系统写的密文，
 * 先备份数据库」——那是给**数据损坏**场景的。用户抄错恢复码时看到这句话
 * 会被引向完全错误的方向（以为库坏了，去翻备份），而实际情况是
 * 他手里那张纸上某个词写错了，重抄一遍就好。
 *
 * 同一种错误码，不同场景要给不同的下一步。
 */
const RECOVERY_HINTS: Record<VaultErrorCode, string> = {
  BAD_PASSWORD: '恢复码不正确。对照原稿逐词核对；主密码还记得的话，直接用主密码解锁。',
  DECRYPT_FAILED: '恢复码不正确。对照原稿逐词核对。',
  BAD_FORMAT: '对照原稿逐词核对。大小写、序号、标点都不影响，但**每个词必须一字不差**。',
  NO_KEY: '先在保险库里设置主密码，才会生成恢复码。',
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
 * 恢复码场景的错误：错误码与 VaultError 相同，`hint` 换成恢复码专属措辞。
 *
 * 为什么不复用 VaultError 的 hint：见 RECOVERY_HINTS 的注释——
 * 抄错恢复码的人不该被告知「去备份数据库」。
 */
export class RecoveryError extends VaultError {
  declare hint: string

  constructor(code: VaultErrorCode, message: string) {
    super(code, message)
    this.name = 'RecoveryError'
    this.hint = RECOVERY_HINTS[code]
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
