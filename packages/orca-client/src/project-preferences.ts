import { groupOf } from '@pitter/protocol'
import { listProjectGroups } from './listing.js'
import { projectIcon } from './project-icon.js'
import { visibilityMethods } from './visibility.js'
import { visibilityOptions } from './visibility-options.js'
import { projectIntegrationMethods } from './project-integrations.js'
import { projectHookMethods } from './project-hooks.js'
import { searchBaseRefs, defaultBaseRef } from './repo-refs.js'
import { gitDefaults } from './git-defaults.js'
import { projectActionMethods } from './project-action.js'
import { isDeepStrictEqual } from 'node:util'
import { orcaDeviceTools } from './device-tools.js'
import {
  projectReviewKeys,
  type ProjectReviewKey,
  ProjectCleanup,
  ProjectChange,
  ProjectValues,
  type ProjectPreferences,
} from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

// Orca replaces sourceControlAi as a whole. Commands and model settings that are not shown are preserved only from the device response.
const review = z.looseObject({
  enabled: z.boolean().optional(),
  prCreationDefaults: z
    .looseObject({
      draft: z.boolean().nullish(),
      useTemplate: z.boolean().nullish(),
      generateDetailsOnOpen: z.boolean().nullish(),
      openAfterCreate: z.boolean().nullish(),
    })
    .optional(),
})
function reviewPatch(value: unknown, key: ProjectReviewKey, next: boolean | null) {
  const ai = review.parse(value ?? {})
  if (key === 'sourceControlAiEnabled') {
    if (next === null) delete ai.enabled
    else ai.enabled = next
  } else {
    const pr = ai.prCreationDefaults ?? {}
    if (next === null) delete pr[key]
    else pr[key] = next
    if (Object.keys(pr).length) ai.prCreationDefaults = pr
    else delete ai.prCreationDefaults
  }
  return { sourceControlAi: Object.keys(ai).length ? ai : null }
}
const row = z.object({
  id: z.string(),
  repoIcon: z.unknown().optional(),
  projectGroupId: z.string().nullish(),
  projectGroupOrder: z.number().nullish(),
  hiddenAt: z.number().nullish(),
  kind: z.string().optional(),
  connectionId: z.string().nullish(),
  executionHostId: z.string().nullish(),
  worktreeBaseRef: z.unknown().optional(),
  worktreeBasePath: z.unknown().optional(),
  dictationTerms: z.unknown().optional(),
  symlinkPaths: z.unknown().optional(),
  editorFormatter: z.unknown().optional(),
  sourceControlAi: z.unknown().optional(),
  workspaceCleanupPolicy: z.unknown().optional(),
  hookSettings: z.object({ setupAgentStartupPolicy: ProjectValues.shape.setupAgentStartupPolicy.optional() }).nullish(),
  ...ProjectValues.omit({
    repoIcon: true,
    worktreeBaseRef: true,
    worktreeBasePath: true,
    dictationTerms: true,
    symlinkPaths: true,
    editorFormatter: true,
    setupAgentStartupPolicy: true,
    sourceControlAiEnabled: true,
    draft: true,
    useTemplate: true,
    generateDetailsOnOpen: true,
    openAfterCreate: true,
  }).partial().shape,
})
export function projectRows(input: unknown[]): ProjectPreferences[] {
  const rows = input.map((r) => row.safeParse(r)).flatMap((r) => (r.success ? [r.data] : []))
  const ids = new Set<string>()
  const duplicates = new Set<string>()
  for (const r of rows) {
    if (ids.has(r.id)) duplicates.add(r.id)
    ids.add(r.id)
  }
  type Repo = z.infer<typeof row>
  function reviewValues(r: Repo) {
    const ai = review.safeParse(r.sourceControlAi ?? {})
    if (!ai.success || r.kind === 'folder') return {}
    return {
      sourceControlAiEnabled: ai.data.enabled ?? null,
      draft: ai.data.prCreationDefaults?.draft ?? null,
      useTemplate: ai.data.prCreationDefaults?.useTemplate ?? null,
      generateDetailsOnOpen: ai.data.prCreationDefaults?.generateDetailsOnOpen ?? null,
      openAfterCreate: ai.data.prCreationDefaults?.openAfterCreate ?? null,
    }
  }
  function worktreeValues(r: Repo, localGit: boolean) {
    const ref = ProjectValues.shape.worktreeBaseRef.safeParse(
      typeof r.worktreeBaseRef === 'string'
        ? r.worktreeBaseRef.replace(/^refs\/(heads|remotes)\//, '')
        : (r.worktreeBaseRef ?? ''),
    )
    const path = ProjectValues.shape.worktreeBasePath.safeParse(r.worktreeBasePath ?? '')
    const terms = ProjectValues.shape.dictationTerms.safeParse(r.dictationTerms ?? [])
    const links = ProjectValues.shape.symlinkPaths.safeParse(r.symlinkPaths ?? [])
    return {
      ...(r.kind !== 'folder' && terms.success ? { dictationTerms: terms.data } : {}),
      ...(r.kind !== 'folder' && ref.success ? { worktreeBaseRef: ref.data } : {}),
      ...(localGit && path.success ? { worktreeBasePath: path.data } : {}),
      ...(localGit && links.success ? { symlinkPaths: links.data } : {}),
    }
  }
  function projectDefaults(r: Repo) {
    return {
      setupAgentStartupPolicy: r.hookSettings?.setupAgentStartupPolicy ?? 'start-immediately',
      issueSourcePreference: r.issueSourcePreference ?? 'auto',
      forkSyncMode: r.forkSyncMode ?? 'ask',
      externalWorktreeVisibility: r.externalWorktreeVisibility ?? null,
      agentWorktreeVisibility: r.agentWorktreeVisibility ?? null,
    }
  }
  return rows.flatMap((r) => {
    if (r.hiddenAt != null || duplicates.has(r.id) || !r.displayName || !r.badgeColor) return []
    const policy = ProjectCleanup.safeParse(r.workspaceCleanupPolicy ?? null)
    const local = !r.connectionId && (!r.executionHostId || r.executionHostId === 'local')
    const localGit = r.kind !== 'folder' && local
    const formatter = ProjectValues.shape.editorFormatter.safeParse(r.editorFormatter)
    const available = formatter.success && local
    return [
      {
        ...(policy.success && localGit ? { cleanup: policy.data } : {}),
        ...(available ? { formatterAvailable: true as const } : {}),
        ...(r.projectGroupId ? { groupId: r.projectGroupId } : {}),
        ...(r.projectGroupOrder != null ? { order: r.projectGroupOrder } : {}),
        id: r.id,
        git: r.kind !== 'folder',
        values: {
          ...worktreeValues(r, localGit),
          ...reviewValues(r),
          ...projectDefaults(r),
          ...(available && formatter.data ? { editorFormatter: formatter.data } : {}),
          browserProfileId: r.browserProfileId ?? null,
          displayName: r.displayName,
          repoIcon: projectIcon(r.repoIcon),
          badgeColor: r.badgeColor,
        },
      },
    ]
  })
}
async function readRepos(conn: OrcaConnection) {
  return (await callOrca(conn, 'repo.list', {}, z.object({ repos: z.array(z.unknown()) }), visibilityOptions)).repos
}
async function list(conn: OrcaConnection) {
  const rows = projectRows(await readRepos(conn))
  if (rows.some((r) => r.groupId)) {
    const groups = await listProjectGroups(conn).catch(() => [])
    for (const r of rows) {
      const { group } = groupOf(groups, r.groupId)
      if (group) r.groupName = group.name
    }
  }
  return rows
}
export const orcaProjectPreferences = {
  gitDefaults,
  ...visibilityMethods(readRepos),
  ...projectIntegrationMethods(readRepos),
  ...projectHookMethods(readRepos),
  ...projectActionMethods(readRepos),
  list,
  async change(conn: OrcaConnection, input: ProjectChange) {
    const { id, updates, previousLinks, previousTerms } = ProjectChange.parse(input)
    const key = Object.keys(updates)[0] as keyof ProjectValues
    const repos = await readRepos(conn)
    const editableProject = () => {
      const current = projectRows(repos).find((r) => r.id === id)
      if (
        !current ||
        (['worktreeBaseRef', 'worktreeBasePath', 'symlinkPaths'].includes(key) && current.values[key] === undefined) ||
        (key === 'editorFormatter' && !current.formatterAvailable) ||
        (!current.git &&
          ![
            'editorFormatter',
            'repoIcon',
            'badgeColor',
            'displayName',
            'setupAgentStartupPolicy',
            'browserProfileId',
          ].includes(key))
      )
        throw new Error('This setting cannot be changed for this project.')
      if (updates.repoIcon && !isDeepStrictEqual(projectIcon(updates.repoIcon), updates.repoIcon))
        throw new Error('Check the icon format.')
      if (previousTerms && !isDeepStrictEqual(previousTerms, current.values.dictationTerms))
        throw new Error('The dictation dictionary has changed. Reload the project.')
      if (previousLinks && !isDeepStrictEqual(previousLinks, current.values.symlinkPaths))
        throw new Error('The shared paths have changed. Reload the project.')
      return current
    }
    const current = editableProject()
    const validateTarget = async () => {
      if (updates.worktreeBaseRef) {
        const ref = updates.worktreeBaseRef
        if (!(await searchBaseRefs(conn, id, ref)).includes(ref) && (await defaultBaseRef(conn, id)) !== ref)
          throw new Error('Choose the base branch again.')
      }
      if (key === 'browserProfileId' && updates.browserProfileId !== null) {
        const profiles = await orcaDeviceTools.get(conn, 'profiles')
        if (
          profiles.page !== 'profiles' ||
          !profiles.items.some((p) => p.id === 'default') ||
          profiles.items.filter((p) => p.id === updates.browserProfileId).length !== 1 ||
          !profiles.items.some((p) => p.id === updates.browserProfileId && !p.managed)
        )
          throw new Error('This browser profile cannot be chosen on this device.')
      }
    }
    await validateTarget()
    const reviewKey = projectReviewKeys.find((k) => k === key)
    let patch: unknown =
      updates.externalWorktreeVisibility === 'show'
        ? { ...updates, externalWorktreeDiscoverySuppressedAt: null }
        : updates
    if (reviewKey) {
      const matches = repos.filter((r) => z.object({ id: z.literal(id) }).safeParse(r).success)
      if (matches.length !== 1 || current.values[reviewKey] === undefined)
        throw new Error('Could not confirm the source control settings of the project.')
      patch = reviewPatch(row.parse(matches[0]).sourceControlAi, reviewKey, updates[reviewKey]!)
    }
    const result = await callOrca(
      conn,
      'repo.update',
      { repo: 'id:' + id, updates: patch },
      z.object({ repo: z.unknown() }),
      visibilityOptions,
    )
    if (updates.repoIcon === null && row.parse(result.repo).repoIcon != null)
      throw new Error('Cannot confirm that the icon was reset.')
    const saved = projectRows([result.repo])[0]
    if (!saved || saved.id !== id || !isDeepStrictEqual(saved.values[key], updates[key]))
      throw new Error('Could not confirm the change on the device. Reload the project settings.')
    return saved
  },
}
