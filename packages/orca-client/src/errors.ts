/** 요청이 orca에 닿았는지 알 수 없다. 같은 ID로만 다시 부른다. 주소가 섞일 수 있는 원문은 cause에만 둔다. */
export class SendOutcomeUnknown extends Error {
  constructor(
    readonly method: string,
    cause: unknown,
    readonly stage?: 'terminal-submit',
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

/** 에이전트나 계정이 자동 승인을 지원하지 않는다. 권한은 바뀌지 않았다. */
export class AutoPermissionUnavailable extends Error {
  constructor() {
    super('이 기기나 계정에서는 자동 승인을 쓸 수 없다. 다른 권한을 고른다.')
    this.name = 'AutoPermissionUnavailable'
  }
}

/** 질문이 이미 끝났거나 바뀌었다. 이 답은 에이전트에게 가지 않았다. */
export class QuestionGone extends Error {
  constructor() {
    super('이미 끝났거나 바뀐 질문이다.')
    this.name = 'QuestionGone'
  }
}

/** 대기 중이던 메시지가 이미 전달됐거나 없어졌다. 아무것도 바뀌지 않았다. */
export class QueuedGone extends Error {
  constructor() {
    super('이미 전달됐거나 없어진 메시지다.')
    this.name = 'QueuedGone'
  }
}

/** 그 사이 다른 곳에서 고친 메시지다. 덮어쓰지 않았다. */
export class QueuedChanged extends Error {
  constructor() {
    super('그 사이 바뀐 메시지다.')
    this.name = 'QueuedChanged'
  }
}

/** 기기의 orca가 이런 답을 받지 못한다. 아무것도 보내지 않았다. */
export class AnswerUnsupported extends Error {
  constructor() {
    super('이 기기의 orca를 업데이트해야 답할 수 있어요.')
    this.name = 'AnswerUnsupported'
  }
}

/** orca가 글을 받지 않았다고 확실히 답했다. orca는 이 답을 요청 ID와 함께 기억하므로, 다시 보내려면 새 ID를 쓴다. */
export class SendRefused extends OrcaRpcError {
  constructor(method: string, code: string, message: string) {
    super(method, code, message)
    this.name = 'SendRefused'
  }
}
