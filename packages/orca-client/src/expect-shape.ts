import type * as z from 'zod'

/** orca가 예상과 다른 응답을 보냈을 때 메서드와 받은 값을 그대로 담아 던진다(설계 6.3). */
export class UnexpectedOrcaResponse extends Error {
  constructor(
    readonly method: string,
    readonly received: unknown,
    readonly issues: readonly z.core.$ZodIssue[],
  ) {
    super(
      `${method}: orca 응답 형식이 예상과 다르다: ${issues
        .map((i) => `${i.path.join('.') || '(root)'} ${i.message}`)
        .join('; ')}`,
    )
    this.name = 'UnexpectedOrcaResponse'
  }
}

export function expectShape<T>(method: string, value: unknown, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    throw new UnexpectedOrcaResponse(method, value, parsed.error.issues)
  }
  return parsed.data
}
