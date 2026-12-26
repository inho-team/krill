import { RemoteFileError } from '@pitter/connections/files'
import type { FileFailure } from '@pitter/protocol'

const LOCAL: Record<string, [FileFailure, string]> = {
  ENOENT: ['not_found', 'That file or folder does not exist on this computer'],
  ENOTDIR: ['not_found', 'That folder does not exist on this computer'],
  EACCES: ['denied', 'This computer refused for lack of permission'],
  EPERM: ['denied', 'This computer refused for lack of permission'],
  EROFS: ['denied', 'That place on this computer cannot be written to'],
  EEXIST: ['exists', 'The same name already exists'],
  EISDIR: ['exists', 'A folder with the same name exists'],
  ENOSPC: ['full', "This computer's disk is full"],
  EDQUOT: ['full', "This computer's disk is full"],
  ENAMETOOLONG: ['name', 'The name is too long'],
  EINVAL: ['name', 'This computer does not accept that name'],
}

/** Turns an error from file work into a reason. The raw text contains paths, so it is not used as text. */
export function fileError(e: unknown): RemoteFileError {
  if (e instanceof RemoteFileError) return e
  if (e instanceof Error && e.name === 'SshFailure')
    return new RemoteFileError('lost', 'The connection cannot be used', { cause: e })
  const known = LOCAL[(e as NodeJS.ErrnoException | undefined)?.code ?? '']
  if (known) return new RemoteFileError(known[0], known[1], { cause: e })
  return new RemoteFileError('failed', 'The file could not be processed', { cause: e })
}

export const refuse = (code: FileFailure, message: string): RemoteFileError => new RemoteFileError(code, message)
