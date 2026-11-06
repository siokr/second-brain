/**
 * 仓储层与加密层之间的端口（S8.4）。
 *
 * ## 为什么用一个窄接口，而不是让 repo 直接吃 `Vault`
 *
 * `Vault` 会碰 `Database`（它要读写 `branch.crypto_ref`），repo 也碰 `Database`。
 * 直接依赖会绕成「repo 建 Vault、Vault 建 repo」，也让单元测试必须造一个真保险库。
 * 这里只声明仓储实际需要的动作，`main/index.ts` 负责把 Vault 适配进来。
 *
 * ## 三层语义（`open` 为什么返回 `string | null`）
 *
 * - 明文值 → 原样返回（迁移未覆盖、或本来就不是加密分支）
 * - 密文 + 已解锁 → 解密后的明文
 * - 密文 + 已锁定 → **null**（不是抛错，也不是返回密文）
 *
 * 返回 null 而不是抛错，是因为**列表不能因为锁定就整页炸**：
 * 一个分支里只要有一条加密条目，抛错会让 `listByBranch` 整体失败，
 * 用户看到的是「打不开」，而不是「这几条锁着」。
 *
 * ## `sealValue` / `openValue` 为什么不交给 repo 自己拼
 *
 * `fields` 每个值要 `JSON.stringify` 再密封，才有无损类型往返（S8.1 定下的）。
 * 这个约定如果 repo 和迁移各写一遍，两处一旦不一致，迁移写进去的东西
 * 日常读取就解不出来——而且不会报错，只是类型悄悄退化。
 * 所以约定只放在 `main/crypto/fields.ts` 一处，这里只做转发。
 */
import type { FieldValue } from '../../shared/domain'

export interface EntryFieldCrypto {
  /** 保险库当前是否解锁 */
  isUnlocked(): boolean

  /**
   * 密封一个**整个字段值**（`title` / `body_md`）。
   *
   * **未解锁时抛错，绝不返回明文**：写路径上静默降级成明文，
   * 等于用户以为存了密文、实际存了明文，而且永远发现不了。
   */
  seal(branchId: string, entryId: string, field: string, plain: string): string

  /**
   * 打开一个**整个字段值**。
   * 明文原样返回；密文且已解锁返回明文；密文且锁定返回 null。
   */
  open(branchId: string, entryId: string, field: string, value: string): string | null

  /** 密封 `fields` 里的一个键（内部按 JSON 编码，保类型） */
  sealValue(branchId: string, entryId: string, key: string, value: FieldValue): string

  /**
   * 打开 `fields` 里的一个键。
   * 明文原样返回；密文且已解锁返回还原类型的值；密文且锁定返回 null。
   */
  openValue(branchId: string, entryId: string, key: string, stored: unknown): FieldValue | null
}

/** `title` / `body_md` 在 AAD 里用的字段名。与 `Vault.sealField` 的约定一致。 */
export const ENTRY_FIELD_TITLE = 'title'
export const ENTRY_FIELD_BODY = 'body_md'
