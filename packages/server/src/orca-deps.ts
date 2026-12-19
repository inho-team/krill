import type { EventEmitter } from 'node:events'
import * as orca from '@krill/orca-client'
import type { HostState, OrcaConnection } from '@krill/orca-client'
import { localPairingCode } from './local-pairing.js'

export type HostConnectionLike = EventEmitter & {
  state: HostState
  start(): void
  stop(): void
  reportFailure(reason: string): void
}

/** 서버가 쓰는 orca 기능. 시험에서는 가짜로 바꾼다. */
export type OrcaDeps = {
  setOrcaClientHome: typeof orca.setOrcaClientHome
  pairFromCode: typeof orca.pairFromCode
  localPairingCode: () => Promise<string>
  hostConnection: (conn: OrcaConnection) => HostConnectionLike
  listRepos: typeof orca.listRepos
  listWorktrees: typeof orca.listWorktrees
  listTerminals: typeof orca.listTerminals
  createTerminal: typeof orca.createTerminal
  closeTerminal: typeof orca.closeTerminal
  sendInput: typeof orca.sendInput
  updateViewport: typeof orca.updateViewport
  openTerminalStream: typeof orca.openTerminalStream
}

export function realOrcaDeps(): OrcaDeps {
  return {
    setOrcaClientHome: orca.setOrcaClientHome,
    pairFromCode: orca.pairFromCode,
    localPairingCode,
    hostConnection: (conn) => orca.HostConnection.forOrca(conn),
    listRepos: orca.listRepos,
    listWorktrees: orca.listWorktrees,
    listTerminals: orca.listTerminals,
    createTerminal: orca.createTerminal,
    closeTerminal: orca.closeTerminal,
    sendInput: orca.sendInput,
    updateViewport: orca.updateViewport,
    openTerminalStream: orca.openTerminalStream,
  }
}
