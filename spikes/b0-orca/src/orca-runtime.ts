// At run time, uses the bundle made by scripts/bundle-report.mjs, not the clone's sources (Task 1 Ruling).
import type * as Orca from './orca.js'
// @ts-ignore The bundle is a build output, so it has no type declarations.
import * as bundle from '../out/orca.mjs'

export const orca = bundle as typeof Orca
export type { PairedRuntimeConnection, RuntimeRpcResponse, RemoteRuntimeTransportSubscription } from './orca.js'
