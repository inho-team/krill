import type { KnowledgeReason, KnowledgeSourceKind } from '@pitter/protocol'

/** One source to read. For a web page, the received HTML and the final address. */
export type ReadJob = {
  kind: KnowledgeSourceKind
  bytes: Uint8Array
  /** The charset reported by the server. */
  charset?: string
  url?: string
}

export type ReadResult = { ok: true; text: string; title?: string } | { ok: false; reason: KnowledgeReason }

/** An error with a known reason for failing to extract the text. Other errors are `broken`. */
export class Unreadable extends Error {
  constructor(readonly reason: KnowledgeReason) {
    super(reason)
  }
}
