// 실행 시에는 클론 소스가 아니라 scripts/bundle-report.mjs가 만든 묶음을 쓴다(Task 1 Ruling).
import type * as Orca from './orca.js'
// @ts-ignore 묶음은 빌드 산출물이라 타입 선언이 없다.
import * as bundle from '../out/orca.mjs'

export const orca = bundle as typeof Orca
export type { PairedRuntimeConnection, RuntimeRpcResponse, RemoteRuntimeTransportSubscription } from './orca.js'
