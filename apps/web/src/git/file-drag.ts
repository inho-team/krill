import { BrowserDocOpen } from '@pitter/protocol'

/** 파일 목록에서 끄는 파일. 값은 BrowserDocOpen이다. */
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
