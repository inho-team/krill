import { LookupError } from '../shared/errors.js'

export type At = { hostId: string; host: string }

/** 명령을 부른 기기. 서버가 토큰으로 정한다. 명령이 보낸 값으로 정하지 않는다. */
export type CliCaller = {
  /** 부른 기기. 이 컴퓨터가 Pitter에 연결돼 있지 않으면 undefined. */
  hostId: string | undefined
  /** Pitter가 도는 이 컴퓨터다. */
  local: boolean
  /** 다른 기기에서도 에이전트를 시작하고 멈추고 닫고, 터미널과 앱 조작을 쓸 수 있다. */
  everywhere: boolean
}

/** 실행하거나 터미널을 보는 명령은 풀어 주지 않은 기기에서는 자기 기기에만 된다. orca를 부르기 전에 확인한다. */
export function allow(caller: CliCaller, at: At): void {
  if (caller.local || caller.everywhere || at.hostId === caller.hostId) return
  throw new LookupError(
    403,
    `${at.host}: 이 기기에서는 자기 기기에서만 에이전트를 시작하고 멈추고 닫을 수 있고, 터미널과 앱 조작을 쓸 수 있다. 사용자가 Pitter 설정에서 풀 수 있다.`,
  )
}
