export { OrcaRpcError } from './errors.js'
export { expectShape, UnexpectedOrcaResponse } from './expect-shape.js'
export { callOrca, callOrcaRaw, setOrcaClientHome, type CallOptions, type OrcaConnection } from './rpc.js'
export { pairFromCode } from './pairing.js'
export { checkOrcaVersion, OrcaStatusShape, VERIFIED_ORCA, type OrcaStatus, type OrcaVersionCheck } from './version.js'
export {
  createTerminalStreamCallbacks,
  openTerminalStream,
  type TerminalEnd,
  type TerminalSnapshot,
  type TerminalStreamHandle,
  type TerminalStreamOptions,
  type TerminalStreamSink,
} from './terminal-stream.js'
