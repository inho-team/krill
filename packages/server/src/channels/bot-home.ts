import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChannelRef, Member } from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { LOOKS } from './bot-turn.js'

const RULES = `<!-- Pitter manages this file and rewrites it whenever a chat opens. Keep notes in MEMORY.md. -->
# Bot folder

One Pitter bot uses this folder for all of its channels and direct messages. It is not a project repository.

- Read MEMORY.md when a chat starts. Note briefly only facts and user decisions that later chats need. Do not write passwords, tokens, or personal data.
- Channels and direct messages share this memory. Note what you heard in a direct message only when the user wants it, and do not carry it into a channel.
- Write the text for workers under tasks/.
- Do not edit project files yourself. Hand edits to a worker with \`pitter task\`.
- Before you hand out work for the first time, read \`pitter skills get pitter-team\`.
`

/** Allowed without asking: the bot's memory, task texts, and commands that manage and read workers. The rest follows the bot's permission setting. */
const CLAUDE_SETTINGS = {
  permissions: {
    allow: [
      'Edit(/MEMORY.md)',
      'Edit(/tasks/**)',
      'Bash(pitter task:*)',
      'Bash(pitter skills:*)',
      'Bash(pitter session list:*)',
      'Bash(pitter session show:*)',
      'Bash(pitter session read:*)',
      'Bash(pitter worktree list:*)',
    ],
  },
}

/** Writes only when missing, so edits by the bot or the user are kept. */
const once = (path: string, text: string) =>
  writeFile(path, text, { flag: 'wx', mode: 0o600 }).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'EEXIST') throw e
  })

/** How many worktrees a bot may see. */
const DIRS_MAX = 50

/** One folder per bot, only on the computer that runs Pitter. */
export class BotHomes {
  constructor(
    private readonly o: {
      dir: string
      hosts: Pick<HostsService, 'connection' | 'summaries' | 'worktrees'>
      deps: Pick<OrcaDeps, 'botFolder'>
    },
  ) {}

  /** Undefined when the orca app on this computer is not connected. */
  async open(m: Pick<Member, 'id' | 'name'>, sees: ChannelRef[] = []): Promise<ChannelRef | undefined> {
    const local = this.local()
    if (!local) return undefined
    if (!/^[\w-]+$/.test(m.id)) throw new Error('The bot ID cannot be used as a folder name.')
    const path = join(this.o.dir, m.id)
    await mkdir(join(path, 'tasks'), { recursive: true, mode: 0o700 })
    await mkdir(join(path, '.claude'), { recursive: true, mode: 0o700 })
    await Promise.all([
      writeFile(join(path, 'AGENTS.md'), RULES),
      writeFile(join(path, 'CLAUDE.md'), '@AGENTS.md\n'),
      writeFile(join(path, 'GEMINI.md'), '@AGENTS.md\n'),
      once(join(path, 'MEMORY.md'), '# Memory\n'),
      once(join(path, '.claude', 'settings.json'), JSON.stringify(CLAUDE_SETTINGS, null, 2) + '\n'),
    ])
    await this.reach(m, sees)
    return {
      hostId: local.id,
      worktreeId: await this.o.deps.botFolder(this.o.hosts.connection(local.id), path, m.name),
    }
  }

  /**
   * Opens the worktrees where the bot checks worker results. Only those on this computer work.
   * With the `ask` permission, edits still ask. Only Claude reads this setting, and Pitter manages the file.
   */
  async reach(m: Pick<Member, 'id'>, refs: ChannelRef[]): Promise<void> {
    const local = this.local()
    const ids = new Set(refs.filter((r) => r.hostId === local?.id).map((r) => r.worktreeId))
    if (!local || !ids.size) return
    const { worktrees } = await this.o.hosts.worktrees(local.id)
    const paths = worktrees.filter((w) => ids.has(w.id)).map((w) => w.path)
    // Several threads can call this at once, so do not await between the read and the write.
    const file = join(this.o.dir, m.id, '.claude', 'settings.local.json')
    const now = existsSync(file)
      ? (JSON.parse(readFileSync(file, 'utf8')) as { permissions?: { additionalDirectories?: string[] } })
      : {}
    const before = now.permissions?.additionalDirectories ?? []
    if (paths.every((p) => before.includes(p))) return
    const additionalDirectories = [...new Set([...before, ...paths])].filter((p) => existsSync(p)).slice(-DIRS_MAX)
    const allow = additionalDirectories.flatMap((p) => LOOKS.map((look) => `Bash(git -C ${p} ${look})`))
    const next = { ...now, permissions: { ...now.permissions, additionalDirectories, allow } }
    writeFileSync(file, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 })
  }

  private local() {
    return this.o.hosts.summaries().find((h) => h.isLocal && h.state === 'connected')
  }
}
