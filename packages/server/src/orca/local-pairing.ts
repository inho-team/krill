import { execFile } from 'node:child_process'

const orcaCli = () => process.env.PITTER_ORCA_CLI ?? 'orca'

/** Runs an orca command and returns its standard output. The output may contain a code, so errors carry only the first line. */
const orca = (args: string[], cli = orcaCli()): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(cli, args, { timeout: 30_000 }, (error, stdout) => {
      if (error) reject(new Error(`orca ${args[0]} failed to run: ${error.message.split('\n')[0]}`))
      else resolve(stdout)
    })
  })

async function pair(cli: string | undefined, ...more: string[]): Promise<{ code: string; deviceId?: string }> {
  const stdout = await orca(['pair', '--address', '127.0.0.1', ...more, '--json'], cli)
  // JSON error text can include what was being read (the code). Do not tell the reasons apart.
  const { result } = ((): { result?: { pairingUrl?: string; deviceId?: string } } => {
    try {
      return JSON.parse(stdout) as never
    } catch {
      return {}
    }
  })()
  if (!result?.pairingUrl) throw new Error('Could not read the output of orca pair.')
  return { code: result.pairingUrl, ...(result.deviceId ? { deviceId: result.deviceId } : {}) }
}

/**
 * Asks the orca app on the local Mac (same device) for a pairing code (design 5.1: pair over 127.0.0.1).
 * The code is used only in memory and never printed or recorded.
 */
export const localPairingCode = async (cli?: string): Promise<string> => (await pair(cli)).code

/** A code that also carries app control permission. If it cannot be saved, revoke it by deviceId. */
export async function localControlPairing(): Promise<{ code: string; deviceId: string }> {
  const { code, deviceId } = await pair(undefined, '--grant-desktop-control')
  if (!deviceId) throw new Error('The output of orca pair has no deviceId.')
  return { code, deviceId }
}

export const revokeLocalPairing = async (deviceId: string): Promise<void> => {
  await orca(['pair', 'revoke', deviceId])
}
