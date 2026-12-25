import * as z from 'zod'

/** status.get에서 Pitter가 쓰는 필드만. 나머지는 통과시킨다. */
export const OrcaStatusShape = z
  .object({
    runtimeId: z.string(),
    appVersion: z.string(),
    runtimeProtocolVersion: z.number(),
    hostPlatform: z.string().nullish(),
    terminalWindowsShell: z.string().nullish(),
    capabilities: z.array(z.string()).optional(),
  })
  .passthrough()

export type OrcaStatus = z.infer<typeof OrcaStatusShape>

/** 마지막으로 검증한 orca(설계 6.3). 적합성 시험을 통과한 버전만 넣는다. */
export const VERIFIED_ORCA = { appVersions: ['1.4.295', '1.4.310', '1.4.318'], runtimeProtocol: 3 } as const

export type OrcaVersionCheck = { verified: boolean; appVersion: string; protocol: number }

export function checkOrcaVersion(status: Pick<OrcaStatus, 'appVersion' | 'runtimeProtocolVersion'>): OrcaVersionCheck {
  const verified =
    (VERIFIED_ORCA.appVersions as readonly string[]).includes(status.appVersion) &&
    status.runtimeProtocolVersion === VERIFIED_ORCA.runtimeProtocol
  return { verified, appVersion: status.appVersion, protocol: status.runtimeProtocolVersion }
}
