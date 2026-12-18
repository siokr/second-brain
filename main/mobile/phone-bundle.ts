/**
 * S25B 手机只读包的数据层。
 *
 * ## 可见集就是「保险库锁定时的可见集」
 *
 * 手机只读包**永远**只含 `public` / `shared` 的条目，不含 `encrypted` / `strict`。
 * 所以这里复用 `collectExport({ vaultLocked: true })`——那本来就是「锁定态导出」的
 * 唯一出处：加密分支整支跳过、明文分支里密级更高的条目也跳过、读不出来的条目也跳过，
 * 且只给 `hasSkipped` 布尔不报数量（D51）。
 *
 * 为什么不跟桌面解锁态走：手机只读包是一份会离开本机、被长期留在一个便携设备上的
 * 文件。用户没有为它设过任何密码，默认只放「本来就允许在锁定的桌面界面上看到的东西」
 * 是唯一不需要额外密钥的边界。要放敏感内容属于 Q26 的另一档（需要口令），见决策文档。
 *
 * ## 不带什么
 *
 * - 不带附件（Q26 附件策略未定；附件字节体积不可控，这一版不打包）。
 * - 不带引用关系（旁支引用是桌面关系视图的内容；最小闭环先不做）。
 * - 不带任何写入入口：这份产物只有一个 HTML 文件，渲染层没有任何写接口。
 */
import { collectExport } from '../export/collect'
import type { Repositories } from '../repos'

export const PHONE_BUNDLE_VERSION = 1

export interface PhoneField {
  label: string
  value: string
}

export interface PhoneBundleEntry {
  id: string
  branchId: string
  title: string
  bodyMd: string
  fields: PhoneField[]
  createdAt: number
  updatedAt: number
}

export interface PhoneBundleBranch {
  id: string
  roleName: string
  path: string
  entryCount: number
}

export interface PhoneBundle {
  /** 数据格式版本（与 HTML 里的渲染脚本配套） */
  v: number
  /** 只读包的生成时刻 */
  at: number
  appVersion: string
  /** 有内容因密级没有放进只读包（布尔，不报数量——D51） */
  hasHidden: boolean
  branches: PhoneBundleBranch[]
  entries: PhoneBundleEntry[]
}

export interface BuildPhoneBundleOptions {
  repos: Repositories
  appVersion: string
}

/** 字段值转成手机里显示的一行文字：空串 / null 不显示，布尔说人话。 */
export function phoneFieldText(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null
  const text = String(value)
  return text.trim() === '' ? null : text
}

/**
 * 从库里取手机只读包的数据。
 *
 * 只读，不写库；不接触网络；顺序稳定（分支按 collectExport 的遍历序，条目同）。
 */
export function buildPhoneBundle(options: BuildPhoneBundleOptions): PhoneBundle {
  const { repos } = options
  const collection = collectExport({
    repos,
    /* 关键：不是「现在锁没锁」，而是「以锁定态的可见集为准」。 */
    vaultLocked: true,
    publicSnapshot: true,
    scope: { kind: 'all' },
    appVersion: options.appVersion
  })

  /* 模板字段名：table 里显示的是 label（没写 label 就用 key），
   * 与桌面 FieldTable 同一规则（`field.label?.trim() || field.key`）。 */
  const labelByTemplate = new Map<string, Map<string, string>>()
  for (const template of repos.templates.list()) {
    const labels = new Map<string, string>()
    for (const field of template.fields) labels.set(field.key, field.label?.trim() || field.key)
    labelByTemplate.set(template.name, labels)
  }

  const entries: PhoneBundleEntry[] = collection.entries.map((entry) => {
    const labels = entry.templateName ? labelByTemplate.get(entry.templateName) : undefined
    const fields: PhoneField[] = []
    for (const [key, raw] of Object.entries(entry.fields ?? {})) {
      const value = phoneFieldText(raw)
      if (value === null) continue
      fields.push({ label: labels?.get(key) ?? key, value })
    }
    return {
      id: entry.id,
      branchId: entry.branchId,
      title: entry.title,
      bodyMd: entry.bodyMd,
      fields,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt
    }
  })

  const branches: PhoneBundleBranch[] = collection.branches
    .filter((branch) => branch.entryCount > 0)
    .map((branch) => ({ id: branch.id, roleName: branch.roleName, path: branch.path, entryCount: branch.entryCount }))

  return {
    v: PHONE_BUNDLE_VERSION,
    at: collection.at,
    appVersion: options.appVersion,
    hasHidden: collection.branches.some((branch) => branch.hasSkipped),
    branches,
    entries
  }
}

export function phoneBundleBytes(bundle: PhoneBundle): number {
  return Buffer.byteLength(JSON.stringify(bundle), 'utf8')
}
