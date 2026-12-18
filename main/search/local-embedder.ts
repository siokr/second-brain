/**
 * 本地嵌入器（S24，D52）：`@huggingface/transformers` 在 Electron 主进程里跑
 * `Xenova/bge-small-zh-v1.5`（q8，512 维）。模型只在本机推理，不上传任何文本。
 *
 * 为什么不在顶层静态 import：
 * - 这个包很重（onnxruntime + tokenizer），启动时加载会白白拖慢窗口出现；
 * - 只有第一次语义检索 / 同步索引时才动态 import 并加载模型；
 * - 打包时 electron-vite 的 externalizeDepsPlugin 把它留作外部依赖。
 *
 * 模型文件不入仓库：首次加载按需下载到 `cacheDir`（约 23 MB），之后离线可用。
 * 缓存目录由调用方给（主进程用 userData/models，可用 SECOND_BRAIN_MODEL_CACHE 覆盖）。
 */
import { mkdirSync } from 'node:fs'

export const SEMANTIC_MODEL_ID = 'Xenova/bge-small-zh-v1.5'
export const SEMANTIC_MODEL_DTYPE = 'q8'
export const SEMANTIC_DIM = 512
/** BGE 中文检索建议的查询指令；只加在 query 上，文档不加。 */
export const SEMANTIC_QUERY_PREFIX = '为这个句子生成表示以用于检索相关文章：'

export interface SemanticEmbedder {
  readonly model: string
  readonly dim: number
  /** kind='query' 时内部加 BGE 检索指令前缀；返回的每个向量长度都是 dim。 */
  embed(texts: string[], kind: 'query' | 'document'): Promise<Float32Array[]>
}

/** 模型加载 / 下载 / 推理失败时抛这个，IPC 据此映射「语义索引尚未就绪」。 */
export class SemanticModelError extends Error {
  readonly code = 'SEMANTIC_MODEL_UNAVAILABLE' as const

  constructor(detail: string, options?: { cause?: unknown }) {
    super(`语义索引尚未就绪：${detail}`, options)
    this.name = 'SemanticModelError'
  }
}

/** 查询加前缀、文档原样。单独导出是为了让验收能钉住「查询有指令、文档没有」。 */
export function embeddingInputs(texts: readonly string[], kind: 'query' | 'document'): string[] {
  return kind === 'query' ? texts.map((text) => `${SEMANTIC_QUERY_PREFIX}${text}`) : [...texts]
}

interface FeatureTensor {
  dims: readonly number[]
  data: ArrayLike<number>
}

type FeatureExtractor = (
  texts: string[],
  options: { pooling: 'mean'; normalize: boolean }
) => Promise<FeatureTensor>

interface TransformersModule {
  env: { cacheDir?: string }
  pipeline(
    task: 'feature-extraction',
    model: string,
    options: { dtype: 'q8' }
  ): Promise<FeatureExtractor>
}

async function loadExtractor(cacheDir: string): Promise<FeatureExtractor> {
  try {
    mkdirSync(cacheDir, { recursive: true })
  } catch (err) {
    throw new SemanticModelError('无法创建本地模型缓存目录。', { cause: err })
  }

  /* 用变量 + 动态 import：TypeScript 不会把它降级成 require，也不要求
   * tsconfig.verify（module: CommonJS）去解析这个只带 ESM 类型的包。 */
  const specifier = '@huggingface/transformers'
  try {
    const mod = (await import(specifier)) as TransformersModule
    mod.env.cacheDir = cacheDir
    return await mod.pipeline('feature-extraction', SEMANTIC_MODEL_ID, { dtype: SEMANTIC_MODEL_DTYPE })
  } catch (err) {
    throw new SemanticModelError('本地嵌入模型加载或下载失败。', { cause: err })
  }
}

/**
 * 同步创建、懒加载。多次调用 embed 共用同一个加载 Promise（模型只加载一次）；
 * 加载失败会清掉 Promise，下一次调用可以重试（比如网络恢复后）。
 */
export function createLocalEmbedder(cacheDir: string): SemanticEmbedder {
  let extractorPromise: Promise<FeatureExtractor> | null = null

  function getExtractor(): Promise<FeatureExtractor> {
    if (!extractorPromise) {
      extractorPromise = loadExtractor(cacheDir).catch((err: unknown) => {
        extractorPromise = null
        if (err instanceof SemanticModelError) throw err
        throw new SemanticModelError('本地嵌入模型加载或下载失败。', { cause: err })
      })
    }
    return extractorPromise
  }

  return {
    model: SEMANTIC_MODEL_ID,
    dim: SEMANTIC_DIM,

    async embed(texts, kind) {
      if (texts.length === 0) return []
      const inputs = embeddingInputs(texts, kind)
      const extractor = await getExtractor()

      let output: FeatureTensor
      try {
        output = await extractor(inputs, { pooling: 'mean', normalize: true })
      } catch (err) {
        throw new SemanticModelError('本地嵌入模型推理失败。', { cause: err })
      }

      const rows = output.dims[0] ?? 0
      const dim = output.dims[1] ?? 0
      if (rows !== inputs.length || dim !== SEMANTIC_DIM) {
        throw new SemanticModelError(`本地嵌入模型输出维度异常（期望 ${inputs.length}×${SEMANTIC_DIM}，实际 ${rows}×${dim}）。`)
      }

      const vectors: Float32Array[] = []
      for (let row = 0; row < rows; row += 1) {
        const vector = new Float32Array(dim)
        const start = row * dim
        for (let i = 0; i < dim; i += 1) vector[i] = Number(output.data[start + i])
        vectors.push(vector)
      }
      return vectors
    }
  }
}
