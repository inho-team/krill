// Entry point of the worker thread for the index. node:sqlite blocks its thread until it answers, so it is not opened in the main app.
// This file is bundled separately (apps/desktop/scripts/build.mjs).
import { stat } from 'node:fs/promises'
import { parentPort, workerData } from 'node:worker_threads'
import { readPlain } from './files.js'
import { IndexDb, type Hit, type IndexSource, type IndexTopic } from './index-db.js'

/** path is the extracted text (text.md). */
export type IndexEntry = IndexSource & { path: string }

export type IndexCalls = {
  /** Matches the list and returns the IDs of sources whose text must be added anew. */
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

/** A value that tells whether the text changed. It also notices edits the user made in the folder. */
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
        // A source whose text file is gone is removed from the index too.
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

// Handle one at a time, in order of arrival.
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
