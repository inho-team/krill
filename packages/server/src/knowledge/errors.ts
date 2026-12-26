/** Why a knowledge request could not be accepted. status is the HTTP status. */
export class KnowledgeError extends Error {
  constructor(
    readonly code: 'bad_request' | 'not_found' | 'conflict' | 'knowledge_unavailable',
    message: string,
  ) {
    super(message)
  }
  get status(): 400 | 404 | 409 | 503 {
    return ({ bad_request: 400, not_found: 404, conflict: 409, knowledge_unavailable: 503 } as const)[this.code]
  }
}
