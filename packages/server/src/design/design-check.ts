// UI 검사. 브라우저 공간에서 크기마다 화면을 재고 판정한다. 주소와 페이지의 글은 로그에 남기지 않는다.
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

  /** 한 번에 하나씩 한다. 차례를 기다리다 끊긴 요청은 시작하지 않는다. */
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
    // 옮겨 간 주소가 아니라 받은 주소로 적는다. 다음 검사와 견줄 때 쓴다.
    const conditions = 'url' in q ? { ...made.conditions, url: q.url } : made.conditions
    return { report: { ...made, conditions }, shots: taken.map((t) => t.shot) }
  }

  /** 크기마다 새 공간에서 연다. 앞의 크기에서 저장한 값이나 Tab으로 바뀐 화면이 섞이지 않는다. */
  private async address(q: CliDesignCheck, url: string, signal: AbortSignal): Promise<Taken[]> {
    const out: Taken[] = []
    for (const size of q.sizes) {
      signal.throwIfAborted()
      const { id } = this.browser.create({ name: 'UI 검사' })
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

  /** 에이전트가 이미 연 페이지를 그대로 잰다. */
  private async opened(q: Extract<CliDesignCheck, { space: string }>, signal: AbortSignal): Promise<Taken[]> {
    signal.throwIfAborted()
    const out: Taken[] = []
    await this.during(q.space, signal, async (run) => {
      // 쉬느라 내린 페이지면 여기서 다시 열린다.
      await this.browser.act(run, { page: q.page, action: { do: 'evaluate', code: '0' } })
      for (const size of q.sizes) {
        // 공간의 다른 페이지는 연 상태 그대로 둔다.
        this.browser.setSize(run, size, q.page)
        const now = await this.take(run, q.page, size, q)
        const first = out[0]?.measured.url ?? now.measured.url
        if (now.measured.url !== first)
          throw new ActionError(
            'navigation_failed',
            '재는 사이에 페이지의 주소가 바뀌었다. 크기를 하나씩 검사하거나 --rule로 focus를 뺀다.',
          )
        out.push(now)
      }
    })
    return out
  }

  /** 실행 하나를 연다. 연결이 끊기면 하던 동작도 멈춘다. 끝나면 크기가 돌아온다. */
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
    // 잰 화면을 그대로 찍는다. Tab은 화면을 바꿀 수 있어 사진 뒤에 누른다.
    const still = await this.browser.measure(run, page, size, false)
    const png = String((await this.browser.act(run, { page, action: { do: 'screenshot' } })).receipt.value)
    const shot = { size: sizeName(size), url: still.url, png }
    if (!q.rules.includes('focus')) return { measured: still, shot }
    const { focus, skipped } = await this.browser.measure(run, page, size, true)
    return { measured: { ...still, focus, skipped: { ...still.skipped, focus: skipped.focus } }, shot }
  }
}
