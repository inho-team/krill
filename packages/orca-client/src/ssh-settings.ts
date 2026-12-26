import { createHash } from 'node:crypto'
import { SshFields, SshStatus, SshPlatform, type SshPage, type ToolChange } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const summary = z.object({
  id: z.string(),
  label: z.string(),
  generation: z.number().int().positive().optional(),
  connected: z.boolean(),
  managedServer: z.boolean().optional(),
  connectionStatus: SshStatus.optional(),
  remotePlatform: SshPlatform.optional(),
})
export async function sshPage(conn: OrcaConnection): Promise<SshPage> {
  const { targets } = await callOrca(
    conn,
    'ssh.listTargetSummaries',
    undefined,
    z.object({ targets: z.array(summary) }),
  )
  return { page: 'ssh', items: targets.map(({ label, ...rest }) => ({ ...rest, name: label })) }
}
const editable = z.object({ ...SshFields.shape, ...summary.shape, source: z.enum(['manual', 'ssh-config']).optional() })
type Change = Extract<ToolChange, { kind: `ssh${string}` }>
async function read(conn: OrcaConnection, edit: Extract<Change, { generation: number }>) {
  const { targets } = await callOrca(
    conn,
    'ssh.listEditableTargets',
    undefined,
    z.object({ targets: z.array(z.looseObject({ id: z.string() })) }),
  )
  const matches = targets.filter((t) => t.id === edit.id)
  if (matches.length !== 1) throw new Error('Check the SSH target again.')
  const row = editable.parse(matches[0])
  if (row.managedServer || row.generation !== edit.generation) throw new Error('This SSH target cannot be edited.')
  const {
    id,
    generation,
    source,
    connected,
    connectionStatus,
    remotePlatform: _platform,
    managedServer: _managed,
    proxyCommand,
    ...target
  } = row
  const revision = createHash('sha256')
    .update(JSON.stringify([id, generation, source, target, proxyCommand]))
    .digest('hex')
  if ('revision' in edit && edit.revision !== revision) throw new Error('The SSH target has changed.')
  return {
    detail: { id, generation, revision, target, hasProxy: !!proxyCommand, imported: source === 'ssh-config' },
    proxyCommand,
    connected,
    connectionStatus,
  }
}

export async function changeSsh(conn: OrcaConnection, edit: Change): Promise<SshPage> {
  if (edit.kind === 'sshState') {
    const page = await sshPage(conn)
    if (!page.items.some((i) => i.id === edit.id)) throw new Error('This SSH target is not registered.')
    const { state } = await callOrca(
      conn,
      'ssh.getState',
      { targetId: edit.id },
      z.object({
        state: z
          .object({
            targetId: z.literal(edit.id),
            status: SshStatus,
            reconnectAttempt: z.number().int().nonnegative(),
            remotePlatform: SshPlatform.optional(),
            supportsFolderDownload: z.boolean().optional(),
          })
          .nullable(),
      }),
    )
    return {
      ...page,
      diagnostics: {
        id: edit.id,
        status: state?.status ?? null,
        attempt: state?.reconnectAttempt ?? 0,
        platform: state?.remotePlatform,
        folderDownload: state?.supportsFolderDownload,
      },
    }
  }
  if (edit.kind === 'sshAdd') {
    await callOrca(conn, 'ssh.addTarget', { target: edit.target }, z.object({ target: z.object({ id: z.string() }) }))
  } else {
    const { detail, proxyCommand, connected, connectionStatus } = await read(conn, edit)
    if (edit.kind === 'sshInspect') return { ...(await sshPage(conn)), detail }
    const targetId = edit.id
    if (edit.kind === 'sshRemove') {
      if (
        connected ||
        (connectionStatus && ['connecting', 'connected', 'deploying-relay', 'reconnecting'].includes(connectionStatus))
      )
        throw new Error('A connected host cannot be removed.')
      await callOrca(conn, 'ssh.removeTarget', { targetId }, z.object({ removed: z.literal(true) }))
    } else {
      // Orca deletes optional fields that are left out. An existing command is restored only from the value reread from the device.
      if (edit.clearProxy && edit.target.proxyCommand) throw new Error('Check the proxy settings.')
      const target =
        proxyCommand && !edit.clearProxy && !edit.target.proxyCommand ? { ...edit.target, proxyCommand } : edit.target
      await callOrca(
        conn,
        'ssh.updateTarget',
        { targetId, target },
        z.object({ target: z.object({ id: z.literal(targetId) }) }),
      )
    }
  }
  return sshPage(conn)
}
