/**
 * 角色颜色（U3 / U4）：role.color 为空时按名字 hash 到固定色板，
 * 同一角色名在任何机器上都是同一个颜色。
 */
const PALETTE = ['#5b8dd6', '#6fbf8f', '#9b7fd4', '#bd89a0', '#4fb3bf']

export function roleColor(role: { name: string; color?: string | null }): string {
  if (role.color) return role.color
  let hash = 0
  for (const ch of role.name) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  }
  return PALETTE[hash % PALETTE.length] as string
}

export function roleInitial(role: { name: string }): string {
  const trimmed = role.name.trim()
  return trimmed ? trimmed.slice(0, 1).toUpperCase() : '?'
}

export { PALETTE }
