/**
 * localStorage 的统一入口（S14b 收拢）。
 *
 * 之前三处各写一套 `try { ... } catch { }`：`useUiScale` 的字号、`useLastEntry`
 * 的分支→条目映射、`FloatingTree` 的浮层尺寸。三个地方都要处理同样四种情况：
 *
 * 1. **读可能抛**：隐私模式、配额用尽、`localStorage` 被禁用；
 * 2. **存进去的可能是旧版本留下的脏数据**：数字存成 `"abc"`、对象存成数组；
 * 3. **数值必须夹取**：直接把脏值喂给 CSS 变量会把界面搞坏；
 * 4. **写失败不该打断操作**：存不下只是"下次打开记不住"，不是错误。
 *
 * 这些都在这里处理一次，调用方只管"我要一个 10–20 之间的数"。
 * 注意：这里的失败一律**静默**——界面配置存不上，不值得弹错误弹窗。
 */

/** 读一个数值；缺失、非法、越界都退回 fallback 或夹到边界 */
export function readNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) return fallback
    return Math.min(max, Math.max(min, Math.round(parsed)))
  } catch {
    return fallback
  }
}

export function writeNumber(key: string, value: number): void {
  try {
    window.localStorage.setItem(key, String(value))
  } catch {
    /* 存不下只影响"下次打开还记不记得"，不影响本次会话 */
  }
}

/** 读一个字符串，缺失或存储不可用时返回 null。 */
export function readString(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

/** 读一个限定取值范围的字符串（枚举类设置），不在白名单里就退回 fallback */
export function readEnum<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const raw = readString(key)
  return allowed.includes(raw as T) ? (raw as T) : fallback
}

export function writeEnum(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    /* 同上 */
  }
}

/**
 * 读一个 JSON；`guard` 负责把 unknown 校验成具体类型，不合格返回 null。
 * 校验交给调用方，因为"什么算合法的映射表"只有它知道。
 */
export function readJson<T>(key: string, guard: (value: unknown) => T | null): T | null {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    return guard(JSON.parse(raw) as unknown)
  } catch {
    return null
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* 同上 */
  }
}

/** 只接受严格布尔值，异常或旧数据退回默认值。 */
export function readBool(key: string, fallback: boolean): boolean {
  const raw = readEnum(key, ['true', 'false'] as const, fallback ? 'true' : 'false')
  return raw === 'true'
}

export function writeBool(key: string, value: boolean): void {
  writeEnum(key, String(value))
}
