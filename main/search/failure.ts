/**
 * 检索失败分支的映射（S24）。纯函数、不 import electron，验收脚本可直接测。
 *
 * 模型没缓存且没网 / 下载失败 / 加载失败 → 明确的「语义索引尚未就绪」，
 * 不静默退化成关键词，也不假装「没有找到」。
 */
import type { VaultFailure } from '../../shared/ipc'
import { SemanticModelError } from './local-embedder'

export const SEMANTIC_NOT_READY_CODE = 'SEMANTIC_MODEL_UNAVAILABLE'

export const SEMANTIC_NOT_READY_MESSAGE = '语义索引尚未就绪：本地嵌入模型还没有加载成功。'
export const SEMANTIC_NOT_READY_HINT =
  '首次使用语义检索需要联网下载约 23MB 的本地模型；下载完成后会缓存在本机，之后可离线使用。请检查网络后重试。'

/** 是模型不可用就返回 VaultFailure；其他错误返回 null（由调用方走 INTERNAL）。 */
export function semanticFailure(err: unknown): VaultFailure | null {
  if (!(err instanceof SemanticModelError)) return null
  return {
    ok: false,
    code: SEMANTIC_NOT_READY_CODE,
    message: SEMANTIC_NOT_READY_MESSAGE,
    hint: SEMANTIC_NOT_READY_HINT
  }
}
