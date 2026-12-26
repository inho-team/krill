// Entry point of the child process that reads one source. Opens unknown PDFs and HTML away from the main app.
// The main app imports only types.ts from this folder. This file is bundled separately (apps/desktop/scripts/build.mjs).
import { read } from './read.js'
import type { ReadJob } from './types.js'

/** The channel given by Electron's utilityProcess. Received values are in data. */
type ParentPort = {
  once(event: 'message', cb: (e: { data: unknown }) => void): void
  postMessage(value: unknown): void
}
const port = (process as unknown as { parentPort?: ParentPort }).parentPort

if (port)
  // The app ends this process after receiving. Ending here first could lose the result being sent.
  port.once('message', (e) => void read(e.data as ReadJob).then((result) => port.postMessage(result)))
else {
  // Tests start it with Node's fork.
  process.once('message', (job) => {
    void read(job as ReadJob).then((result) => process.send!(result, () => process.exit()))
  })
  // If the app quits first, end with it.
  process.once('disconnect', () => process.exit())
}
