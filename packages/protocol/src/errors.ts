/** 화면에 보여 줄 오류 코드. orcaMethod가 있으면 orca 응답이 원인이다(설계 6.3). */
export type ApiErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'bad_request'
  | 'host_not_found'
  | 'not_found'
  | 'host_disconnected'
  | 'orca_error'
  | 'orca_unexpected_response'
  /** 요청이 처리됐는지 알 수 없다. 같은 요청 ID로만 다시 부른다. */
  | 'outcome_unknown'
  | 'pairing_failed'
  | 'browser_unavailable'
  | 'limit_reached'
  | 'page_closed'
  | 'space_closed'
  | 'blocked_url'
  | 'bad_url'
  /** 에이전트 브라우저(설계 6.4). */
  | 'busy'
  | 'stale_ref'
  | 'ambiguous'
  | 'not_actionable'
  | 'dialog_open'
  | 'timeout'
  | 'navigation_failed'
  | 'script_error'
  | 'run_ended'
  | 'internal'
  /** krill 데몬 연결(daemon_bad_code 등). */
  | `daemon_${'bad_code' | 'not_tailnet' | 'refused' | 'unreachable' | 'update_failed'}`

export type ApiError = {
  code: ApiErrorCode
  message: string
  orcaMethod?: string
  /** 검증 실패에서 틀린 칸(있을 때). */
  field?: string
}
