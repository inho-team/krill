/** 요청이 orca에 닿았는지 알 수 없다. 같은 ID로만 다시 부른다. 주소가 섞일 수 있는 원문은 cause에만 둔다. */
export class SendOutcomeUnknown extends Error {
  constructor(
    readonly method: string,
    cause: unknown,
  ) {
    super(`${method}: 요청이 처리됐는지 알 수 없다.`, { cause })
    this.name = 'SendOutcomeUnknown'
  }
}

/** 전송 중 오류를 나눈다. 보내기 전에 끝난 것이 확실하면 원래 오류를 그대로 쓴다. */
export function transportError(method: string, e: unknown): unknown {
  const data = (e as { data?: unknown } | undefined)?.data as { requestSent?: unknown } | undefined
  return data?.requestSent === false ? e : new SendOutcomeUnknown(method, e)
}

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

/** 에이전트가 일하거나 답을 기다리는 중이라 대화를 비울 수 없다. 아무것도 바뀌지 않았다. */
export class ClearBlocked extends Error {
  constructor() {
    super('지금은 대화를 비울 수 없다. 하던 일이나 기다리는 질문이 끝난 뒤 /clear를 다시 보낸다.')
    this.name = 'ClearBlocked'
  }
}

/** orca가 글을 받지 않았다고 확실히 답했다. orca는 이 답을 요청 ID와 함께 기억하므로, 다시 보내려면 새 ID를 쓴다. */
export class SendRefused extends OrcaRpcError {
  constructor(method: string, code: string, message: string) {
    super(method, code, message)
    this.name = 'SendRefused'
  }
}
