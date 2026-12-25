import { RemoteFileError } from '@pitter/connections/files'
import type { FileFailure } from '@pitter/protocol'

const LOCAL: Record<string, [FileFailure, string]> = {
  ENOENT: ['not_found', '이 컴퓨터에 그 파일이나 폴더가 없다'],
  ENOTDIR: ['not_found', '이 컴퓨터에 그 폴더가 없다'],
  EACCES: ['denied', '이 컴퓨터가 권한이 없다고 거절했다'],
  EPERM: ['denied', '이 컴퓨터가 권한이 없다고 거절했다'],
  EROFS: ['denied', '이 컴퓨터의 그 자리에는 쓸 수 없다'],
  EEXIST: ['exists', '같은 이름이 이미 있다'],
  EISDIR: ['exists', '같은 이름의 폴더가 있다'],
  ENOSPC: ['full', '이 컴퓨터의 디스크가 가득 찼다'],
  EDQUOT: ['full', '이 컴퓨터의 디스크가 가득 찼다'],
  ENAMETOOLONG: ['name', '이름이 너무 길다'],
  EINVAL: ['name', '이 컴퓨터가 그 이름을 받지 않는다'],
}

/** 파일 일의 오류를 이유로 바꾼다. 원문에는 경로가 들어 있어 글로 쓰지 않는다. */
export function fileError(e: unknown): RemoteFileError {
  if (e instanceof RemoteFileError) return e
  if (e instanceof Error && e.name === 'SshFailure')
    return new RemoteFileError('lost', '연결을 쓸 수 없다', { cause: e })
  const known = LOCAL[(e as NodeJS.ErrnoException | undefined)?.code ?? '']
  if (known) return new RemoteFileError(known[0], known[1], { cause: e })
  return new RemoteFileError('failed', '파일을 처리하지 못했다', { cause: e })
}

export const refuse = (code: FileFailure, message: string): RemoteFileError => new RemoteFileError(code, message)
