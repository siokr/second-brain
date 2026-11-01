export interface CryptoProvider {
  /** 实现标识，进日志用（不含任何密钥信息） */
  readonly id: string
  /** 这个实现是否真的加密；no-op 为 false，S8 换成真实现后为 true */
  readonly encrypts: boolean
  encrypt(plain: Uint8Array, context: { branchId: string }): Uint8Array
  decrypt(cipher: Uint8Array, context: { branchId: string }): Uint8Array
}

/**
 * S1 的占位实现（m1-plan：加密层从第一天就以可插拔形式预留，先 no-op）。
 *
 * 它是**恒等变换**，不是假加密——写明文、读明文，行为可预测，
 * 不会让调用方误以为数据已经被保护。S8 接真实现时，只替换 provider 的注入点。
 */
export function createNoopCryptoProvider(): CryptoProvider {
  return {
    id: 'noop',
    encrypts: false,
    encrypt: (plain) => plain,
    decrypt: (cipher) => cipher
  }
}
