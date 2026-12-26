import * as z from 'zod'

/** Why the Pitter daemon could not do a terminal request. Screens translate this; the message keeps the original text. */
export const DaemonFailure = z.enum([
  /** The server has no connection to the daemon. */
  'unreachable',
  /** The daemon did not answer in time. */
  'no_reply',
  /** No daemon is linked to the device. */
  'not_linked',
  /** This daemon only serves the screen. */
  'terminals_off',
  'shell_unavailable',
  'start_failed',
  'terminal_gone',
  'terminal_ended',
  'bad_size',
  /** The program that holds the terminals disconnected from the daemon. */
  'host_lost',
  'host_timeout',
  /** The daemon does not know the request (older version). */
  'unsupported',
  'failed',
])
export type DaemonFailure = z.infer<typeof DaemonFailure>

/** 화면에 보여 줄 오류 코드. orcaMethod가 있으면 orca 응답이 원인이다(설계 6.3). */
export type ApiErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'bad_request'
  | 'conflict'
  | 'host_not_found'
  | 'not_found'
  | 'host_disconnected'
  | 'orca_error'
  | 'orca_unexpected_response'
  /** 요청이 처리됐는지 알 수 없다. 같은 요청 ID로만 다시 부른다. */
  | 'outcome_unknown'
  /** 터미널에 본문을 쓴 뒤 Enter가 처리됐는지 확인할 수 없다. */
  | 'terminal_submit_unknown'
  | 'pairing_failed'
  | 'browser_unavailable'
  | 'log_unavailable'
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
  /** 제어권이 사용자에게 있거나, 사용자의 답을 기다린다. */
  | 'user_in_control'
  | 'waiting_approval'
  | 'denied'
  /** 화면에서 본 요청이 이미 끝났거나 바뀌었다. */
  | 'request_gone'
  /** 그 기기의 orca가 이런 답(여러 개, 직접 쓴 글)을 받지 못한다. */
  | 'answer_unsupported'
  /** 고른 요소를 보낼 채팅이 닫혔다 */
  | 'session_gone'
  /** 그 기기의 orca가 채팅 그림을 받지 못한다 */
  | 'no_images'
  /** 그사이 다른 화면이 공간을 가져가 조작한다. */
  | 'elsewhere'
  /** 저장한 서버의 파일 일. 까닭은 FileError의 failure에 있다. */
  | 'file_failed'
  /** 원격 관리 잠금. locked는 풀고 다시 부르면 된다. */
  | 'locked'
  | 'pin_not_set'
  | 'pin_wrong'
  | 'pin_locked'
  | 'passkey_failed'
  /** 이 요청은 지금 쓰는 접속을 끊는다. 사용자에게 확인하고 다시 부른다. */
  | 'would_disconnect'
  | 'internal'
  /** Pitter 데몬 연결(daemon_bad_code 등). */
  | `daemon_${'bad_code' | 'not_tailnet' | 'refused' | 'unreachable' | 'update_failed' | 'update_reverted' | 'update_timeout' | 'update_older' | 'screen_failed'}`
  /** 다른 기기에 pitter 명령을 설치할 수 없다. */
  | `cli_${'tailscale_missing' | 'tailscale_error' | 'port_busy' | 'no_bundle'}`
  /** Apple이나 Google이 알림을 받지 않았다. */
  | 'push_failed'
  /** 영상 엔진이나 준비물(ffmpeg 등)이 이 컴퓨터에 없다. */
  | 'video_unavailable'
  /** A mail service could not be read. The reason is in the failure of MailApiError. */
  | 'mail_failed'
  /** 자료를 읽거나 찾는 부분이 이 앱에 없거나 멈췄다. */
  | 'knowledge_unavailable'
  /** 기기의 앱 조작을 켤 수 없다. */
  | `computer_${'bad_code' | 'wrong_host' | 'no_control' | 'pair_failed' | 'unreachable'}`

export type ApiError = {
  code: ApiErrorCode
  message: string
  orcaMethod?: string
  /** 검증 실패에서 틀린 칸(있을 때). */
  field?: string
  /** Set when the Pitter daemon could not do the request. */
  daemonFailure?: DaemonFailure
}

/** The daemon failure in an error reply, if any. A reason this version does not know counts as failed. */
export function daemonFailureIn(e: unknown): DaemonFailure | undefined {
  const failure = (e as { daemonFailure?: unknown } | null | undefined)?.daemonFailure
  return failure === undefined ? undefined : (DaemonFailure.safeParse(failure).data ?? 'failed')
}
