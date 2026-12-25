import type { BrowserImportFail } from '@pitter/protocol'

/** 가져오지 못한 까닭. 읽은 값은 담지 않는다. */
export class ImportError extends Error {
  constructor(readonly why: BrowserImportFail) {
    super(why)
  }
}

export function whyOf(e: unknown): BrowserImportFail {
  if (e instanceof ImportError) return e.why
  const code = (e as NodeJS.ErrnoException | undefined)?.code
  if (code === 'EPERM' || code === 'EACCES') return 'no_access'
  return code === 'ENOENT' ? 'empty' : 'unreadable'
}
