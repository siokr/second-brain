/**
 * `fields` 列的按 key 密封（S8.1 决定，2026-11-03）。
 *
 * ## 为什么是「按 key」而不是「整列加密」
 *
 * 两个方案都能工作，区别在用户看得见的地方：
 * - 按 key：库里是 `{"ldl":"sbenc:v1:…","note":"sbenc:v1:…"}`，
 *   字段表能逐格判断「这格加密了没有」，锁定态可以逐格显示占位。
 * - 整列：库里是 `"sbenc:v1:<整个JSON>"`，渲染前必须先解开整列，
 *   于是「哪些字段被保护」这个信息在界面层就丢了。
 *
 * 选按 key 的理由：它和「标题也加密、锁定态显示 ▣ 已加密」是同一个粒度思路。
 * 一个格子的可见性就对应一个格子的密文，不要出现「这一列整体加密了但看不出哪格」。
 *
 * ## 为什么密封的是 `JSON.stringify(value)` 而不是 `String(value)`
 *
 * `FieldValue = string | number | boolean | null`。如果直接 `String(3.8)`，
 * 解出来是 `"3.8"` 字符串，字段表里 `type: 'number'` 的格子会变成文本框，
 * 按数值排序/筛选也跟着坏——而且**不会报错**，只是类型悄悄退化了。
 * 所以密封的是 JSON 文本：`3.8` → `"3.8"`，`true` → `"true"`，
 * 字符串 `"abc"` → `"\"abc\""`。解回来 `JSON.parse` 拿到的就是原类型。
 * JSON 对这四个类型是无损往返的，类型信息就存在密文里。
 *
 * ## 明文 / 密文共存的规则（S8.4 迁移要靠它）
 *
 * - 读：值有 `sbenc:v1:` 前缀就解，没有就原样返回。
 *   所以迁移可以「逐条、逐字段」进行，中途崩溃不会留下读不出来的半成品。
 * - 写：已经是密文的值**不再二次密封**。否则迁移脚本跑两遍就套两层，
 *   而两层在解密时只会解掉一层，看起来像坏了。
 */
import type { FieldValue } from '../../shared/domain'
import { VaultError } from './errors'
import { isSealed } from './box'
import type { Vault } from './vault'

/**
 * fields 模块实际只用到两个方法。
 * 收窄成这个形状，测试就能传一个轻量替身，不必造整个 Vault（也就不用等 scrypt）。
 * 结构类型下 Vault 天然满足它，调用方无需改动。
 */
export type FieldSealer = Pick<Vault, 'sealField' | 'openField'>

/** `fields` 列在 AAD 里的前缀，和 `body_md` / `title` 这类单值字段区分开 */
function keyAadPart(key: string): string {
  return `fields.${key}`
}

/**
 * 密封单个字段值。返回可直接放进 `fields` JSON 的字符串。
 *
 * 已经是密文的原样返回（幂等）——这是迁移能重复执行的前提。
 */
export function sealFieldValue(
  vault: FieldSealer,
  branchId: string,
  entryId: string,
  key: string,
  value: FieldValue
): string {
  if (typeof value === 'string' && isSealed(value)) return value
  return vault.sealField(branchId, entryId, keyAadPart(key), JSON.stringify(value))
}

/**
 * 解开单个字段值，还原成原始类型。
 *
 * 明文值原样返回（迁移未覆盖到的旧数据）。
 * 解不开时**抛错而不是返回 null**：静默返回 null 会让字段表显示成空格子，
 * 用户会以为「这条数据丢了」而不是「解锁失败」。
 */
export function openFieldValue(
  vault: FieldSealer,
  branchId: string,
  entryId: string,
  key: string,
  stored: unknown
): FieldValue {
  // 非字符串不可能被密封过（密封结果一定是字符串），直接当原始值处理
  if (typeof stored !== 'string') {
    return isFieldValue(stored) ? stored : null
  }
  if (!isSealed(stored)) return stored

  const plain = vault.openField(branchId, entryId, keyAadPart(key), stored)
  let parsed: unknown
  try {
    parsed = JSON.parse(plain)
  } catch {
    // 密文解开了但不是 JSON：说明这条不是本模块写的（或格式被改过）。
    // 不静默吞掉——那是数据损坏，用户需要知道。
    throw new VaultError('BAD_FORMAT', `字段「${key}」解密后的内容不是合法数据，可能已损坏。`)
  }
  return isFieldValue(parsed) ? parsed : null
}

function isFieldValue(value: unknown): value is FieldValue {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  )
}

/**
 * 批量密封整个 `fields` 对象。
 * 返回**新的**对象，不修改入参（仓储层拿到的是同一份引用，就地改会污染调用方）。
 */
export function sealFields(
  vault: FieldSealer,
  branchId: string,
  entryId: string,
  fields: Record<string, FieldValue>
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(fields)) {
    out[key] = sealFieldValue(vault, branchId, entryId, key, value)
  }
  return out
}

/** 批量解开整个 `fields` 对象；明文/密文可以混在同一个对象里 */
export function openFields(
  vault: FieldSealer,
  branchId: string,
  entryId: string,
  stored: Record<string, unknown>
): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {}
  for (const [key, value] of Object.entries(stored)) {
    out[key] = openFieldValue(vault, branchId, entryId, key, value)
  }
  return out
}

/** 这个 `fields` 对象里有几个值是密文（界面判断「是否已全部加密」用） */
export function countSealed(stored: Record<string, unknown>): number {
  let n = 0
  for (const value of Object.values(stored)) {
    if (typeof value === 'string' && isSealed(value)) n += 1
  }
  return n
}
