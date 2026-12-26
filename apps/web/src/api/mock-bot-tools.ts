import type { BotTool, BotToolsSnapshot, ToolFiles } from '@pitter/protocol'
import type { BotToolsClient } from '../chrome/BotTools.js'
import { ApiFailure } from './client.js'

const manifest = (description: string) =>
  JSON.stringify(
    { name: 'pr-summary', description, usage: 'pr-summary [--base branch]', run: ['node', 'main.mjs'] },
    null,
    2,
  )
const V1: ToolFiles = {
  'tool.json': manifest('Reads the commits on a branch and drafts a PR description.'),
  'main.mjs':
    "import { execFileSync } from 'node:child_process'\nconsole.log(execFileSync('git', ['log', '--oneline', 'main..']).toString())\n",
}
const V2: ToolFiles = {
  ...V1,
  'main.mjs':
    "import { execFileSync } from 'node:child_process'\nimport { base } from './lib/args.mjs'\nconsole.log(execFileSync('git', ['log', '--oneline', `${base()}..`]).toString())\n",
  'lib/args.mjs':
    "export const base = () => {\n  const i = process.argv.indexOf('--base')\n  return i < 0 ? 'main' : process.argv[i + 1]\n}\n",
}

/** A tool store for checking the screen. With an owner, starts with one tool that has an approved version and a pending one. */
export function createMockBotTools(owner?: string): BotToolsClient {
  const version = (n: number, state: 'approved' | 'pending') => ({
    n,
    hash: String(n).repeat(64),
    state,
    description: 'Reads the commits on a branch and drafts a PR description.',
    usage: 'pr-summary [--base branch]',
    run: ['node', 'main.mjs'],
    at: n,
  })
  const files = new Map<string, ToolFiles>([
    ['mock-tool:1', V1],
    ['mock-tool:2', V2],
  ])
  let snap: BotToolsSnapshot = {
    revision: 1,
    tools: owner
      ? [
          {
            id: 'mock-tool',
            ownerId: owner,
            name: 'pr-summary',
            off: false,
            approved: 1,
            pending: 2,
            versions: [version(1, 'approved'), version(2, 'pending')],
            createdAt: 1,
          },
        ]
      : [],
  }
  const refuse = (message: string) => new ApiFailure({ code: 'bad_request', message })
  return {
    list: async (revision) => (revision === snap.revision ? null : structuredClone(snap)),
    files: async (id, n) => {
      const found = files.get(`${id}:${n}`)
      if (!found) throw new ApiFailure({ code: 'not_found', message: 'Version not found.' })
      return { files: found }
    },
    act: async (a) => {
      const tool: BotTool | undefined = snap.tools.find((t) => t.id === a.id)
      if (!tool) throw refuse('Tool not found.')
      if (a.kind === 'delete') snap.tools = snap.tools.filter((t) => t !== tool)
      else if (a.kind === 'off') tool.off = a.off
      else if (a.kind === 'share')
        tool.sharedWith = [...(tool.sharedWith ?? []).filter((m) => m !== a.memberId), ...(a.on ? [a.memberId] : [])]
      else if (a.kind === 'restore') tool.approved = a.n
      else if (a.kind === 'transfer') tool.ownerId = a.ownerId
      else {
        const v = tool.versions.find((x) => x.n === a.n)
        if (!v || tool.pending !== a.n || (a.kind === 'approve' && v.hash !== a.hash))
          throw refuse('The version changed in the meantime. Please check again.')
        v.state = a.kind === 'approve' ? 'approved' : 'rejected'
        if (a.kind === 'approve') tool.approved = v.n
        else if (a.reason) v.reason = a.reason
        tool.pending = null
      }
      snap = { ...snap, revision: snap.revision + 1 }
      return structuredClone(snap)
    },
  }
}
