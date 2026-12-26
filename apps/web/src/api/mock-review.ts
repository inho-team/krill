import type { PullRequest, ReviewBlock, ReviewCheck } from '@pitter/protocol'
import type { PitterClient } from './client.js'

const RUN = 'https://github.com/example/pitter/actions/runs/1'
const check = (name: string, conclusion: ReviewCheck['conclusion'], over: Partial<ReviewCheck> = {}): ReviewCheck => ({
  name,
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  url: RUN,
  ...over,
})

/** 화면 확인용 가짜 PR. 커밋하고 만들면 검사 하나가 실패한 PR이 생기고, 다시 실행하면 돈다. */
export function createMockReview(git: PitterClient['git']): PitterClient['review'] {
  const repo = { owner: 'example', repo: 'pitter' }
  let pr: PullRequest | null = null
  let checks = [
    check('check', 'success'),
    check('windows / integration tests with a rather long job name', 'failure', { checkRunId: 2 }),
    check('lint', 'success', { stale: true }),
  ]
  return {
    status: async (h, w) => {
      const s = await git.status(h, w)
      const block: ReviewBlock | null = pr
        ? 'existing_review'
        : s.changes.length
          ? 'dirty'
          : s.ahead
            ? 'needs_push'
            : null
      return { repo, branch: s.branch, base: 'main', block, pr, lookup: pr ? 'found' : 'not_found' }
    },
    draft: async (h, w) => {
      const { commits } = await git.history(h, w, { limit: 2, all: false })
      return { title: commits[0]!.subject, body: commits.map((c) => `- ${c.subject}`).join('\n'), commits: 2 }
    },
    create: async (h, a) => {
      if (a.push) await git.act(h, a.worktree, { op: 'push' })
      const url = 'https://github.com/example/pitter/pull/42'
      pr = { number: 42, title: a.title, url, state: a.draft ? 'draft' : 'open', checks: 'failure' }
      return { state: 'created', number: 42, url }
    },
    checks: async () => ({ checks }),
    check: async () => ({
      details: {
        name: 'windows',
        title: null,
        summary: null,
        text: null,
        annotations: [{ path: 'src/install.ts', line: 41, message: 'Expected 0.3.1, received 0.3.0' }],
        jobs: [
          {
            name: 'windows',
            failedSteps: ['Run tests'],
            log: Array.from({ length: 30 }, (_, i) => `2026-12-24T03:0${i % 10}:00Z step ${i}: ok`).join('\n'),
          },
        ],
      },
    }),
    rerun: async () => {
      checks = checks.map((c) => (c.conclusion === 'failure' ? check(c.name, null, { checkRunId: 2 }) : c))
      return { count: 1 }
    },
  }
}
