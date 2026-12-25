// 색인을 맡는 작업 스레드의 시작점. node:sqlite는 답이 올 때까지 스레드를 멈추므로 앱 본체에서 열지 않는다.
// 이 파일은 따로 묶는다(apps/desktop/scripts/build.mjs).
import { stat } from 'node:fs/promises'
import { parentPort, workerData } from 'node:worker_threads'
import { readPlain } from './files.js'
import { IndexDb, type Hit, type IndexSource, type IndexTopic } from './index-db.js'

/** path는 꺼낸 글(text.md)이다. */
export type IndexEntry = IndexSource & { path: string }

export type IndexCalls = {
  /** 목록을 맞추고, 글을 새로 넣어야 할 자료의 ID를 돌려준다. */
  sync: { in: { topics: IndexTopic[]; sources: IndexEntry[] }; out: string[] }
  put: { in: IndexEntry; out: void }
  reset: { in: undefined; out: void }
  search: { in: { text: string; topicId?: string; limit: number }; out: Hit[] }
  forAi: { in: { question: string; topicId: string; limit: number }; out: Hit[] }
}
export type IndexRequest = {
  [K in keyof IndexCalls]: { id: number; call: K; input: IndexCalls[K]['in'] }
}[keyof IndexCalls]
export type IndexReply = { id: number; value?: unknown; error?: string }

const db = new IndexDb((workerData as { file: string }).file)

/** 글이 바뀌었는지 가리는 값. 사용자가 폴더에서 고친 것도 알아챈다. */
async function stamp(path: string): Promise<string> {
  const { size, mtimeMs } = await stat(path)
  return `${size}:${mtimeMs}`
}

async function answer(request: IndexRequest): Promise<unknown> {
  switch (request.call) {
    case 'sync': {
      const { topics, sources } = request.input
      const found: (IndexSource & { stamp: string })[] = []
      for (const s of sources) {
        // 글 파일이 없어진 자료는 색인에서도 뺀다.
        const now = await stamp(s.path).catch(() => undefined)
        if (now !== undefined) found.push({ ...s, stamp: now })
      }
      return db.sync(topics, found)
    }
    case 'put': {
      const now = await stamp(request.input.path)
      const text = (await readPlain(request.input.path)).toString('utf8').normalize('NFC')
      return db.put({ ...request.input, stamp: now }, text)
    }
    case 'reset':
      return db.reset()
    case 'search':
      return db.search(request.input.text, request.input.topicId, request.input.limit)
    case 'forAi':
      return db.forAi(request.input.question, request.input.topicId, request.input.limit)
  }
}

// 온 차례대로 하나씩 처리한다.
let tail = Promise.resolve()
parentPort!.on('message', (request: IndexRequest) => {
  tail = tail.then(async () => {
    let reply: IndexReply
    try {
      reply = { id: request.id, value: await answer(request) }
    } catch (e) {
      reply = { id: request.id, error: (e as Error).message }
    }
    parentPort!.postMessage(reply)
  })
})
