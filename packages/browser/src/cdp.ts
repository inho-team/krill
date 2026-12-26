/** 페이지 하나에 붙은 CDP 통로. Electron의 debugger가 이 모양으로 맞춘다. */
export interface Cdp {
  // CDP 응답은 메서드마다 다르고 형식 정의를 싣지 않는다. 쓰는 곳에서 필요한 모양만 적는다.
  // oxlint-disable-next-line typescript/no-explicit-any
  send(method: string, params?: object, sessionId?: string): Promise<any>
  // oxlint-disable-next-line typescript/no-explicit-any
  on(listener: (method: string, params: any, sessionId?: string) => void): () => void
  /** 이미 쓰던 페이지에 붙었고 아직 로딩 중이면, 끝날 때까지의 기다림. */
  loaded?(): Promise<void> | undefined
}
