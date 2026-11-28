/** Conservative below-limit size shared by every repository-generated SQLite IN clause. */
export const SQL_IN_CHUNK_SIZE = 500

export function sqlInChunks<T>(values: readonly T[], chunkSize = SQL_IN_CHUNK_SIZE): T[][] {
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1) throw new RangeError('chunkSize must be a positive integer')
  const unique = [...new Set(values)]
  const chunks: T[][] = []
  for (let offset = 0; offset < unique.length; offset += chunkSize) {
    chunks.push(unique.slice(offset, offset + chunkSize))
  }
  return chunks
}
