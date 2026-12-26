import * as z from 'zod'

/** Only the fields of status.get that Pitter uses. The rest passes through. */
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

/** The last verified orca versions (design 6.3). Only versions that passed the conformance tests are added. */
export const VERIFIED_ORCA = { appVersions: ['1.4.295', '1.4.310', '1.4.318'], runtimeProtocol: 3 } as const

export type OrcaVersionCheck = { verified: boolean; appVersion: string; protocol: number }

export function checkOrcaVersion(status: Pick<OrcaStatus, 'appVersion' | 'runtimeProtocolVersion'>): OrcaVersionCheck {
  const verified =
    (VERIFIED_ORCA.appVersions as readonly string[]).includes(status.appVersion) &&
    status.runtimeProtocolVersion === VERIFIED_ORCA.runtimeProtocol
  return { verified, appVersion: status.appVersion, protocol: status.runtimeProtocolVersion }
}
