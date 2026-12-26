/** A CDP channel attached to one page. Electron's debugger is adapted to this shape. */
export interface Cdp {
  // CDP responses differ by method and we ship no type definitions for them. Callers write only the shape they need.
  // oxlint-disable-next-line typescript/no-explicit-any
  send(method: string, params?: object, sessionId?: string): Promise<any>
  // oxlint-disable-next-line typescript/no-explicit-any
  on(listener: (method: string, params: any, sessionId?: string) => void): () => void
  /** When attached to a page already in use that is still loading: a wait until it finishes. */
  loaded?(): Promise<void> | undefined
}
