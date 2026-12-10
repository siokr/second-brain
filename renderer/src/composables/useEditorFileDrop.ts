import { ref } from 'vue'

interface EditorFileDropOptions {
  insertionPoint: () => number
  insertImages: (payload: { files: File[]; at: number }) => void
  attachFiles: (files: File[]) => void
}

function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

/** Accept OS files without stealing internal text/selection drags from the editor. */
export function useEditorFileDrop(options: EditorFileDropOptions) {
  const dragActive = ref(false)

  function acceptFileDrag(event: DragEvent): boolean {
    if (!carriesFiles(event)) return false
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    dragActive.value = true
    return true
  }

  function onDragLeave(event: DragEvent): void {
    const host = event.currentTarget
    const next = event.relatedTarget
    if (host instanceof Node && next instanceof Node && host.contains(next)) return
    dragActive.value = false
  }

  function onDrop(event: DragEvent): void {
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (!files.length) {
      dragActive.value = false
      return
    }
    event.preventDefault()
    dragActive.value = false
    const images = files.filter(file => file.type.startsWith('image/'))
    const attachments = files.filter(file => !file.type.startsWith('image/'))
    if (images.length) options.insertImages({ files: images, at: options.insertionPoint() })
    if (attachments.length) options.attachFiles(attachments)
  }

  return { dragActive, onDragEnter: acceptFileDrag, onDragOver: acceptFileDrag, onDragLeave, onDrop }
}
