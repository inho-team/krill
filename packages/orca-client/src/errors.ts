/** orca가 요청을 실패로 돌려준 경우. */
export class OrcaRpcError extends Error {
  constructor(
    readonly method: string,
    readonly code: string,
    message: string,
    readonly data?: unknown,
  ) {
    super(`${method}: ${code}: ${message}`)
    this.name = 'OrcaRpcError'
  }
}
