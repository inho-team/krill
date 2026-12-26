// Control characters and characters that change text direction. They can clear the screen or disguise the order of the characters.
const UNSAFE = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu

/** One line of multi-line text. */
export const noControl = (s: string) => s.replace(UNSAFE, '')

/** A one-line value. Whitespace is collapsed so that it cannot imitate another line or column (two spaces). */
export const flat = (s: string) => s.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim()
