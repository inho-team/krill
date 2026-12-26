/** Duty text per role (verbatim from mockup section 4.6). */
const DUTIES: Record<string, string> = {
  'Release manager': 'Write release notes in docs/release and keep tags and changelogs aligned with main.',
  'Build engineer': 'When build or CI breaks, find the cause first and note repro steps in the fix commit.',
  QA: 'List hands-on checks for each change and file tickets for anything unverified.',
  'Backend developer': 'Respect crate boundaries; when a public API changes, update tests and docs too.',
  'Windows engineer':
    'Suspect Windows path and runtime differences first, and ask for permission when a hands-on check is needed.',
  'Docs reviewer': 'Find duplicates and forks in the wiki and docs, and ask before deciding how to merge them.',
}
const OTHER = 'Stay within the ticket scope and record results on the ticket when done.'

/** Drafts instructions from the name, role and team (the mockup's Auto-write template). The server adds the personality separately to the first message. Does not call an LLM. */
export function autoWrite({ name, role, team }: { name: string; role: string; team: string }): string {
  const who = role ? `the ${role}` : 'a member'
  const where = team ? ` on ${team}` : ''
  return [
    `You are ${name}, ${who}${where}.`,
    `- ${DUTIES[role] ?? OTHER}`,
    '- When done, write the result and what is left on the ticket.',
  ].join('\n')
}
