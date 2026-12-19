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
  | 'pairing_failed'
  | 'internal'
  /** krill 데몬 연결(daemon_bad_code 등). */
  | `daemon_${'bad_code' | 'not_tailnet' | 'refused' | 'unreachable'}`

export type ApiError = {
  code: ApiErrorCode
  message: string
  orcaMethod?: string
  /** 검증 실패에서 틀린 칸(있을 때). */
  field?: string
}
