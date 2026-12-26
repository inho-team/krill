// @vitest-environment jsdom
import { emptyChannels, type ChannelRun, type VideoJob, type WorkflowRun } from '@pitter/protocol'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { ApiFailure, createHttpClient } from '../src/api/client.js'
import { createPitterStore } from '../src/api/store.js'
import { Notices } from '../src/chrome/Notices.js'
import { RoomView } from '../src/chrome/RoomView.js'
import { I18nProvider, type Lang } from '../src/i18n/index.js'
import { Videos } from '../src/video/Videos.js'
import { RunsBar } from '../src/workflow/RunsBar.js'
import { fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const show = (lang: Lang, node: React.ReactNode) => render(<I18nProvider lang={lang}>{node}</I18nProvider>)
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// The server words everything in English. Each path below is one way its text reaches the screen.
describe.each([
  {
    lang: 'ko' as const,
    gone: '워크트리가 없다: a/not connected',
    limit: 'Alice의 한도가 차서 Bob에게 넘겼어요.',
    trigger: 'Model(n): 앞선 에이전트 단계가 없다',
    label: '[수정 1차 → Bob]',
    canceled: '실행이 취소됐습니다.',
    phase: '수정 2차 · Model',
    engine: '엔진이 끝났다(종료 코드 3)',
    render: '오류: 지원하지 않는 인코더입니다. x265',
    check: '검사',
  },
  {
    lang: 'en' as const,
    gone: 'No such worktree: a/not connected',
    limit: 'Alice reached its limit, so the work went to Bob.',
    trigger: 'Model(n): There is no earlier agent step',
    label: '[Fix round 1 → Bob]',
    canceled: 'The run was canceled.',
    phase: 'Fix round 2 · Model',
    engine: 'The engine ended (exit code 3)',
    render: 'error: unsupported encoder: x265',
    check: 'Check',
  },
])('server text on a $lang screen', (want) => {
  test('a refused request keeps its code and arguments', async () => {
    show(want.lang, null)
    vi.stubGlobal('WebSocket', class {})
    const reply = { code: 'bad_request', message: 'No such worktree: a/not connected', orcaMethod: 'worktree.get' }
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(reply), { status: 400 }))
    const failure = await createHttpClient('http://127.0.0.1:1', 't')
      .tree('h')
      .then(
        () => undefined,
        (e: unknown) => e as ApiFailure,
      )
    expect(failure).toBeInstanceOf(ApiFailure)
    expect(failure!.message).toBe(want.gone)
    expect(failure!.error).toEqual({ ...reply, message: want.gone })
  })

  test('socket errors and workflow notices', async () => {
    show(want.lang, null)
    const fake = fakeClient()
    const store = createPitterStore(fake.client)
    store.start()
    await flush()
    fake.emit({ v: 1, type: 'error', code: 'internal', message: 'No such worktree: a/not connected' })
    fake.emit({ v: 1, type: 'workflow.notice', text: 'Alice reached its limit, so the work went to Bob.' })
    fake.emit({ v: 1, type: 'workflow.notice', text: 'Deploy: The connection changed.' })
    show(want.lang, <Notices notices={store.get().notices} onDismiss={() => {}} />)
    const text = document.body.textContent
    expect(text).toContain(want.gone)
    expect(text).toContain(want.limit)
    // A notice the user wrote in a workflow is not server text.
    expect(text).toContain('Deploy: The connection changed.')
  })

  test('a workflow run: its error, and only the label of a reply', () => {
    const run = {
      id: 'r',
      workflowId: 'w',
      number: 1,
      trigger: 'Manual run',
      ticketId: null,
      status: 'failed',
      steps: {},
      error: 'Model(n): There is no earlier agent step',
      replies: [{ nodeId: 'n', name: 'Ann', text: '[Fix round 1 → Bob]\nThe connection changed.' }],
      startedAt: 1,
      endedAt: 2,
    } as WorkflowRun
    const props = { nodes: [], runs: [run], selected: 'r' } as unknown as ComponentProps<typeof RunsBar>
    show(want.lang, <RunsBar {...props} onSelect={() => {}} onDecide={() => {}} onCancel={() => {}} />)
    expect(screen.getByText(want.trigger)).toBeTruthy()
    expect(document.body.textContent).toContain(`${want.label}\nThe connection changed.`)
  })

  test('a channel run: its reason and step', () => {
    const room = { id: 'r', name: 'dev', leadId: 'a', participants: [] }
    const run = {
      id: 'x',
      messageId: 'm',
      origin: 'm',
      memberId: 'a',
      ref: null,
      state: 'failed',
      reason: 'The run was canceled.',
      flow: { id: 'w', name: 'Model', runId: 'q', number: 1, posted: 0, step: 'Fix round 2 · Model' },
    } as ChannelRun
    const message = { id: 'm', roomId: 'r', threadId: 'm', author: null, name: '', text: 'hello', at: 1, targets: [] }
    const data = { ...emptyChannels(), rooms: [room], messages: [message], runs: [run] }
    const props = {
      rooms: { data, room, roomId: 'r', draft: '', write: () => {} },
      members: [],
      teams: [],
      spaces: [],
      workflows: [],
      skills: async () => [],
      reader: { files: (_: unknown, x: React.ReactNode) => x, visual: async () => undefined },
    } as unknown as ComponentProps<typeof RoomView>
    show(want.lang, <RoomView {...props} />)
    const text = document.querySelector('.room-run')?.textContent
    expect(text).toContain(want.canceled)
    expect(text).toContain(want.phase)
    expect(text).toContain('Model #1')
  })

  test('a failed video', async () => {
    const fake = fakeClient()
    const job = { id: 'a', kind: 'render', episode: '/v/a/episode.json', status: 'failed', createdAt: 1 }
    fake.video.snapshot = {
      status: { engine: true, ffmpeg: true, whisper: true, uv: true, sculta: true },
      jobs: [{ ...job, error: { code: 3, message: 'The engine ended (exit code 3)' } } as VideoJob],
    }
    const store = createPitterStore(fake.client)
    store.start()
    await flush()
    show(want.lang, <Videos store={store} />)
    await flush()
    expect(document.body.textContent).toContain(want.engine)
  })

  test('what the video engine said about a render and a check', async () => {
    const fake = fakeClient()
    const job = { id: 'a', kind: 'render', episode: '/v/a/episode.json', status: 'failed', createdAt: 1 }
    fake.video.snapshot = {
      status: { engine: true, ffmpeg: true, whisper: true, uv: true, sculta: true },
      jobs: [{ ...job, error: { code: 1, message: 'error: unsupported encoder: x265' } } as VideoJob],
    }
    fake.video.check = {
      ok: false,
      lines: 1,
      scenes: 1,
      audio: 'none',
      errors: [{ code: 'validation', message: 'unsupported encoder: x265' }],
      warnings: [{ code: 'x', message: 'unknown field `text`' }],
    }
    const store = createPitterStore(fake.client)
    store.start()
    await flush()
    const { container } = show(want.lang, <Videos store={store} />)
    await flush()
    expect(container.textContent).toContain(want.render)
    fireEvent.click(container.querySelector('.video-new')!)
    fireEvent.change(container.querySelector('input[type=text], input:not([type])')!, {
      target: { value: '/v/a/episode.json' },
    })
    fireEvent.click(screen.getByRole('button', { name: want.check }))
    await flush()
    const items = [...container.querySelectorAll('.video-result li')].map((li) => li.textContent)
    expect(items).toEqual([want.render.replace(/^\S+: /, ''), 'unknown field `text`'])
  })
})
