import type { FileEntry } from '@pitter/protocol'
import { fileKind, type FileKind } from './file-tree.js'

const PAGE = 'M9.5 1.5H4A1 1 0 0 0 3 2.5v11a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5zM9.5 1.5V5H13'
const SHAPE: Record<FileKind, string> = {
  other: PAGE,
  doc: `${PAGE}M5.5 8h5M5.5 11h3.5`,
  code: 'M5 4L1.5 8L5 12M11 4L14.5 8L11 12M9.2 3L6.8 13',
  config: 'M2 4.5h6M11.5 4.5H14M2 11.5h2.5M8 11.5h6M9.75 2.75v3.5M6.25 9.75v3.5',
  exec: 'M2 2.5h12v11H2zM4.5 6L7 8L4.5 10M8.5 10.5h3',
  image: 'M2 2.5h12v11H2zM2 11l3.5-3.5L9 11l2-2l3 3M10.5 5.5h.01',
  archive: 'M2 2.5h12v3H2zM3 5.5h10v8H3zM6.5 8.5h3',
}
const CLOSED = 'M1.5 4Q1.5 3 2.5 3H6L8 5H14Q15 5 15 6V13H1.5Z'
const OPEN = 'M1.5 13V4Q1.5 3 2.5 3H6L8 5H12.5Q13.5 5 13.5 6V7M1.5 13L3.5 7H15.5L13.5 13Z'

/** The file tree's type icons. Told apart only by shape; color belongs to the Git state. */
export function FileTypeIcon({ entry, open }: { entry: FileEntry; open: boolean }) {
  const kind = entry.dir ? 'folder' : fileKind(entry.name)
  return (
    <svg
      aria-hidden
      data-file-kind={kind}
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flex: 'none', color: 'var(--muted)' }}
    >
      <path d={kind === 'folder' ? (open ? OPEN : CLOSED) : SHAPE[kind]} />
    </svg>
  )
}
