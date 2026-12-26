import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join, delimiter } from 'node:path'
import { ChannelError, type Member } from '@pitter/protocol'

// Pitter passes the conversation history per thread. The CLI gets no project path or shell permission.
export async function chat(m: Pick<Member, 'engine' | 'model'>, effort: string, prompt: string, signal: AbortSignal) {
  const cwd = await mkdtemp(join(tmpdir(), 'pitter-chat-'))
  try {
    const home = homedir()
    const env = {
      HOME: home,
      USER: userInfo().username,
      LANG: 'en_US.UTF-8',
      TMPDIR: tmpdir(),
      PATH: [join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(delimiter),
    }
    if ((m.model && !/^[a-zA-Z0-9][a-zA-Z0-9._:/+@-]*$/.test(m.model)) || (effort && !/^[a-z0-9-]+$/.test(effort)))
      throw new ChannelError('Check the model or reasoning effort setting.')
    const args = m.model ? ['--model', m.model] : []
    if (m.engine === 'claude') {
      args.push(
        '-p',
        '--tools',
        '',
        '--strict-mcp-config',
        '--disable-slash-commands',
        '--no-session-persistence',
        '--setting-sources',
        '',
        '--output-format',
        'text',
      )
      if (effort) args.push('--effort', effort)
    } else if (m.engine === 'codex') {
      args.unshift('exec')
      args.push(
        '--ignore-user-config',
        '--skip-git-repo-check',
        '--ephemeral',
        '--sandbox',
        'read-only',
        '--no-subagents',
        '--disable',
        'shell_tool',
        '--disable',
        'unified_exec',
        '-c',
        'web_search="disabled"',
      )
      if (effort) args.push('-c', 'model_reasoning_effort=' + JSON.stringify(effort))
      args.push('-')
    } else {
      const policy = join(cwd, 'chat.toml')
      await writeFile(policy, '[[rule]]\ndecision = "deny"\npriority = 999\n')
      args.push(
        '--admin-policy',
        policy,
        '--extensions',
        'none',
        '--allowed-mcp-server-names',
        'none',
        '--prompt',
        'Respond in text only.',
      )
    }
    return await new Promise<string>((resolve, reject) => {
      const child = execFile(
        m.engine,
        args,
        { cwd, env, signal, timeout: 180000, maxBuffer: 2 ** 20, encoding: 'utf8' },
        (err, out) => {
          if (err || !out.trim())
            reject(
              new ChannelError(
                m.engine +
                  ' conversation failed. Check that the CLI is installed and signed in, and check the model setting.',
              ),
            )
          else resolve(out.trim())
        },
      )
      child.stdin?.on('error', () => {}).end(prompt)
    })
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}
