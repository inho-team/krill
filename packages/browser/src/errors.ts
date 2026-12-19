/** 동작이 실패한 이유. 설계 6.4절의 코드에 이동 실패, 스크립트 오류, 잘못된 요청을 더했다. */
export type ActionErrorCode =
  | 'bad_request'
  | 'page_closed'
  | 'stale_ref'
  | 'not_found'
  | 'ambiguous'
  | 'not_actionable'
  | 'dialog_open'
  | 'timeout'
  | 'navigation_failed'
  | 'script_error'
  | 'run_ended'
  /** 제어권이 에이전트에게 없다. */
  | 'user_in_control'
  | 'waiting_approval'

/** 문구에는 무엇이 잘못됐고 무엇을 하면 되는지를 함께 적는다. */
export class ActionError extends Error {
  constructor(
    readonly code: ActionErrorCode,
    message: string,
  ) {
    super(message)
  }
}
