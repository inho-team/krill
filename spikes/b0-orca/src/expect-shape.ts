import type * as z from 'zod'

/** When orca sends an unexpected response, throws with the method and the received value as is (design 6.3). */
export class UnexpectedOrcaResponse extends Error {
  constructor(
    readonly method: string,
    readonly received: unknown,
    readonly issues: readonly z.core.$ZodIssue[]
  ) {
    super(
      `${method}: orca response has an unexpected shape: ${issues
        .map((i) => `${i.path.join('.') || '(root)'} ${i.message}`)
        .join('; ')}`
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
