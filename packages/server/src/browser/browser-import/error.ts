import type { BrowserImportFail } from '@pitter/protocol'

/** Why it could not be imported. Values that were read are left out. */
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
