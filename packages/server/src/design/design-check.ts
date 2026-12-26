// UI check. Measures the screen at each size in a browser space and judges it. The address and the page's text are not logged.
import { ActionError } from '@pitter/browser'
import { report, sizeName } from '@pitter/design'
import type { CliDesignCheck, CliDesignChecked, DesignSize, Measured } from '@pitter/protocol'
import type { BrowserAgents } from '../browser/browser-agent.js'

const WAIT_MS = 30_000

type Shot = CliDesignChecked['shots'][number]
type Taken = { measured: Measured; shot: Shot }

export class DesignChecks {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly browser: Pick<BrowserAgents, 'create' | 'start' | 'act' | 'measure' | 'setSize' | 'finish'>,
  ) {}

  /** One at a time. A request that disconnects while waiting its turn is not started. */
  check(q: CliDesignCheck, signal: AbortSignal): Promise<CliDesignChecked> {
    const work = this.queue.then(() => this.run(q, signal))
    this.queue = work.catch(() => undefined)
    return work
  }

  private async run(q: CliDesignCheck, signal: AbortSignal): Promise<CliDesignChecked> {
    const taken = 'url' in q ? await this.address(q, q.url, signal) : await this.opened(q, signal)
    const { rules, palette } = q
    const made = report(
      taken.map((t) => t.measured),
      { rules, palette },
    )
    // Record the address we were given, not the one it redirected to. It is used to compare with the next check.
    const conditions = 'url' in q ? { ...made.conditions, url: q.url } : made.conditions
    return { report: { ...made, conditions }, shots: taken.map((t) => t.shot) }
  }

  /** Open a new space for each size, so values saved at the previous size or a screen changed by Tab do not leak in. */
  private async address(q: CliDesignCheck, url: string, signal: AbortSignal): Promise<Taken[]> {
    const out: Taken[] = []
    for (const size of q.sizes) {
      signal.throwIfAborted()
      const { id } = this.browser.create({ name: 'UI check' })
      try {
        await this.during(id, signal, async (run) => {
          this.browser.setSize(run, size)
          const { page = 'p1' } = await this.browser.act(run, { open: url })
          out.push(await this.take(run, page, size, q))
        })
      } finally {
        await this.browser.finish(id).catch(() => undefined)
      }
    }
    return out
  }

  /** Measures a page the agent already has open, as is. */
  private async opened(q: Extract<CliDesignCheck, { space: string }>, signal: AbortSignal): Promise<Taken[]> {
    signal.throwIfAborted()
    const out: Taken[] = []
    await this.during(q.space, signal, async (run) => {
      // A page unloaded while idle opens again here.
      await this.browser.act(run, { page: q.page, action: { do: 'evaluate', code: '0' } })
      for (const size of q.sizes) {
        // Leave the space's other pages open as they are.
        this.browser.setSize(run, size, q.page)
        const now = await this.take(run, q.page, size, q)
        const first = out[0]?.measured.url ?? now.measured.url
        if (now.measured.url !== first)
          throw new ActionError(
            'navigation_failed',
            "'The page address changed while measuring. Check one size at a time, or leave out focus with --rule.'",
          )
        out.push(now)
      }
    })
    return out
  }

  /** Opens one run. A dropped connection also stops the action in progress. The size is restored at the end. */
  private async during(space: string, signal: AbortSignal, work: (run: string) => Promise<void>): Promise<void> {
    const run = this.browser.start(space)
    signal.addEventListener('abort', run.end)
    try {
      await work(run.id)
    } finally {
      signal.removeEventListener('abort', run.end)
      run.end()
    }
  }

  private async take(run: string, page: string, size: DesignSize, q: CliDesignCheck): Promise<Taken> {
    if (q.waitFor)
      await this.browser.act(run, {
        page,
        action: { do: 'waitForSelector', target: q.waitFor, timeout: WAIT_MS },
      })
    // Capture the screen exactly as measured. Tab can change the screen, so press it after the picture.
    const still = await this.browser.measure(run, page, size, false)
    const png = String((await this.browser.act(run, { page, action: { do: 'screenshot' } })).receipt.value)
    const shot = { size: sizeName(size), url: still.url, png }
    if (!q.rules.includes('focus')) return { measured: still, shot }
    const { focus, skipped } = await this.browser.measure(run, page, size, true)
    return { measured: { ...still, focus, skipped: { ...still.skipped, focus: skipped.focus } }, shot }
  }
}
