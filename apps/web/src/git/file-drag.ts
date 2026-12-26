import { BrowserDocOpen } from '@pitter/protocol'

/** The file being dragged from the file list. The value is a BrowserDocOpen. */
export const FILE_DRAG = 'application/x-pitter-file'
export function draggedFile(data: DataTransfer | null): BrowserDocOpen | undefined {
  const raw = data?.getData(FILE_DRAG)
  if (!raw) return undefined
  try {
    return BrowserDocOpen.safeParse(JSON.parse(raw)).data
  } catch {
    return undefined
  }
}
