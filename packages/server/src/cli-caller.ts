/** 명령을 부른 기기. 서버가 토큰으로 정한다. 명령이 보낸 값으로 정하지 않는다. */
export type CliCaller = {
  /** 부른 기기. 이 컴퓨터가 krill에 연결돼 있지 않으면 undefined. */
  hostId: string | undefined
  /** krill이 도는 이 컴퓨터다. */
  local: boolean
  /** 다른 기기에서도 에이전트를 시작하고 터미널을 쓸 수 있다. */
  everywhere: boolean
}
