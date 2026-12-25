import * as z from 'zod'
const text = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .regex(/^[^\p{Cc}]+$/u)
const id = text.max(256)
const target = { id, version: text }
const git = text.refine((v) => !/^https?:\/\/[^/]*@/i.test(v) && !v.includes('?'))
const key = id
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .refine((v) => v.split('.').every((s) => s.length <= 64 && !['constructor', 'prototype'].includes(s)))
const devPath = z
  .string()
  .min(1)
  .max(32 * 1024)
  .regex(/^(?:\/(?!\/)|[A-Za-z]:[\\/])[^\p{Cc}]+$/u)
export const pluginChanges = [
  z.strictObject({ kind: z.literal('plugin'), ...target, enabled: z.boolean() }),
  z.strictObject({ kind: z.literal('pluginDev'), action: z.enum(['load', 'unload']), path: devPath }),
  z.strictObject({ kind: z.literal('pluginSystem'), enabled: z.boolean() }),
  z.strictObject({ kind: z.literal('pluginRefresh') }),
  z.strictObject({
    kind: z.literal('pluginInstall'),
    source: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('catalog'), pluginKey: key, catalog: id.optional() }),
      z.strictObject({ kind: z.literal('git'), input: git }),
      z.strictObject({ kind: z.literal('local-path'), path: text }),
    ]),
  }),
  z.strictObject({
    kind: z.literal('pluginAction'),
    ...target,
    action: z.enum(['update', 'remove', 'restart', 'logs', 'review', 'decline', 'unload']),
  }),
  z.strictObject({
    kind: z.literal('pluginCatalogAdd'),
    input: git,
    ref: text
      .max(256)
      .regex(/^(?![-/])(?!.*(?:\.\.|@\{|\/\/|\.lock(?:\/|$)))[^\s~^:?*[\\]+(?<![./])$/u)
      .optional(),
  }),
  z.strictObject({ kind: z.literal('pluginCatalogRemove'), id }),
  z.strictObject({ kind: z.literal('pluginCancel'), token: z.uuid() }),
  z.strictObject({ kind: z.literal('pluginApprove'), token: z.uuid() }),
] as const
export type PluginEdit = z.infer<(typeof pluginChanges)[number]>
export type PluginPage = {
  page: 'plugins'
  enabled: boolean | null
  catalogs: {
    id: string
    name: string | null
    url: string
    ref: string
    official: boolean
    stale: boolean
    owner?: string | null | undefined
    fetchedAt?: number | null | undefined
  }[]
  items: {
    id: string
    name: string
    publisher: string
    version: string
    status: string
    locked: boolean
    description?: string
    execution?: string
    official?: boolean
    source?: string
    rights: string[]
    reviewable: boolean
    development?: boolean
    unloadable?: boolean
    changes?: number
    removable: boolean
    restartable: boolean
    updatable: boolean
  }[]
  review?: { development?: boolean; token: string; title: string; why: string; details: string[]; stale: boolean }
  logs?: { name: string; lines: string[] }
  result?: 'updated' | 'up-to-date' | 'pinned'
}
