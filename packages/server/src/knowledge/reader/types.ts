import type { KnowledgeReason, KnowledgeSourceKind } from '@pitter/protocol'

/** 읽을 자료 하나. 웹 글은 받은 HTML과 마지막 주소다. */
export type ReadJob = {
  kind: KnowledgeSourceKind
  bytes: Uint8Array
  /** 서버가 알려 준 문자 집합. */
  charset?: string
  url?: string
}

export type ReadResult = { ok: true; text: string; title?: string } | { ok: false; reason: KnowledgeReason }

/** 글을 꺼내지 못한 까닭을 아는 오류. 나머지 오류는 `broken`이다. */
export class Unreadable extends Error {
  constructor(readonly reason: KnowledgeReason) {
    super(reason)
  }
}
