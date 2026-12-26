// Cleans one message in its own thread, so a huge or hostile message cannot stall the server.
// Bundled separately (apps/desktop/scripts/build.mjs).
import { parentPort, workerData } from 'node:worker_threads'
import { cleanMail, type CleanInput } from './clean-html.js'

parentPort!.postMessage(cleanMail(workerData as CleanInput))
