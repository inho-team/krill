import * as z from 'zod'

// Chrome extensions. These only pass between the desktop app and its window, never over the server's HTTP.
// The shapes follow shared/browser/extensions/*-types.ts in orca.

export type ExtensionInfo = {
  id: string
  name: string
  version: string
  source: 'webstore' | 'unpacked'
  path: string
  enabled: boolean
  /** The screen cannot read chrome-extension: images, so they are given as data URLs. */
  iconDataUrl: string | null
  hasOptionsPage: boolean
  permissions: string[]
  /** Why it could not be turned on the last time in this profile. */
  loadError: string | null
  /** An update held back because it has to ask for new permissions. */
  heldUpdateVersion: string | null
}
/** on: extensions are used in this profile. broken: the bundle could not be opened. */
export type ExtensionList = { on: boolean; broken?: true; extensions: ExtensionInfo[] }

/** One button on the toolbar. It can differ per tab. */
export type ExtensionButton = {
  extensionId: string
  name: string
  title: string
  iconDataUrl: string | null
  badgeText: string
  badgeBackgroundColor: string | null
  badgeTextColor: string | null
  enabled: boolean
  hasPopup: boolean
  pinned: boolean
  hasOptionsPage: boolean
  source: 'webstore' | 'unpacked'
}
export type ExtensionBar = { profileId: string; actions: ExtensionButton[] }

export type ExtensionMenuItem = {
  key: string
  title: string
  type: 'normal' | 'checkbox' | 'radio' | 'separator'
  checked: boolean
  enabled: boolean
  children: ExtensionMenuItem[]
}
/** token is a name with which main remembers what was clicked. */
export type ExtensionMenu = { token: string; groups: { extensionId: string; items: ExtensionMenuItem[] }[] }

/** A pane that an extension opened next to the page. Without browserPageId, it shows on every page of that tab. */
export type ExtensionPanel = {
  id: string
  workspaceId: string
  browserPageId?: string
  hiddenOnPageIds?: string[]
  extensionId: string
  name: string
  iconDataUrl: string | null
}

export type ExtensionPrompt = {
  requestId: string
  /** permissions: an already installed extension asks for more permissions. */
  kind: 'install' | 'uninstall' | 'permissions'
  name: string
  iconDataUrl: string | null
  permissions: string[]
  hostPermissions: string[]
  profileLabel: string | null
  extensions?: { name: string; iconDataUrl: string | null }[]
}

/** Failures that the screen words by itself. For the rest, error is shown as is. */
export type ExtensionFail = 'off' | 'bad_input' | 'no_profile' | 'already' | 'cancelled' | 'other'
export type ExtensionResult = { ok: true; name?: string } | { ok: false; why: ExtensionFail; error?: string }

/** Result of importing from another browser. reason is text to show on screen as is. */
export type ExtensionImported =
  | { ok: true; installed: string[]; already: number; skipped: { id: string; name: string; reason: string }[] }
  | Extract<ExtensionResult, { ok: false }>

/** main → screen. */
export type ExtensionNews =
  | { kind: 'list' }
  | { kind: 'bar'; profileId: string }
  | { kind: 'popup'; pageId: string; extensionId: string }
  | { kind: 'panels'; panels: ExtensionPanel[] }
  | { kind: 'prompt'; prompt: ExtensionPrompt }
  | { kind: 'promptClosed'; requestId: string }
  /** An extension asks to bring this tab to the front. */
  | { kind: 'show'; pageId: string }

const profile = z.string().min(1).max(100)
const page = z.string().min(1).max(100)
/** Extension id in Chrome. */
const id = z.string().regex(/^[a-p]{32}$/)
const token = z.string().min(1).max(100)
const side = z.number().finite()
const anchor = z.object({ x: side, y: side, width: side.nonnegative(), height: side.nonnegative() }).strict()

export const ExtensionAct = z.discriminatedUnion('do', [
  z.object({ do: z.literal('list'), profile }).strict(),
  /** Starts or stops using extensions in a profile. Stopping deletes the extensions and their data. */
  z.object({ do: z.literal('use'), profile, on: z.boolean() }).strict(),
  z.object({ do: z.literal('store'), profile, input: z.string().min(1).max(2048) }).strict(),
  /** Takes what is installed in a Chromium browser on this Mac and adds it from the web store. If the profile did not use extensions, they are turned on. */
  z
    .object({ do: z.literal('import'), profile, source: z.string().min(1).max(50), from: z.string().min(1).max(300) })
    .strict(),
  /** Opens the web store in a new tab of this profile. */
  z.object({ do: z.literal('storePage'), profile }).strict(),
  /** main opens a dialog to let the user choose the folder. */
  z.object({ do: z.literal('unpacked'), profile }).strict(),
  z.object({ do: z.literal('enable'), profile, id, on: z.boolean() }).strict(),
  z.object({ do: z.literal('remove'), id }).strict(),
  z.object({ do: z.literal('reload'), id }).strict(),
  z.object({ do: z.literal('review'), id }).strict(),
  z.object({ do: z.literal('options'), profile, id }).strict(),
  z.object({ do: z.literal('bar'), page }).strict(),
  z.object({ do: z.literal('pin'), profile, id, on: z.boolean() }).strict(),
  /** anchor is the position of the button on screen. popupOnly is a window that the extension opened by itself. */
  z.object({ do: z.literal('press'), page, id, anchor, popupOnly: z.boolean().optional() }).strict(),
  z.object({ do: z.literal('menu'), profile, id, page: page.optional() }).strict(),
  z.object({ do: z.literal('menuClick'), token, id, key: z.string().min(1).max(4096) }).strict(),
  z.object({ do: z.literal('panels') }).strict(),
  z.object({ do: z.literal('panelShown'), panel: token, page }).strict(),
  z.object({ do: z.literal('panelClose'), panel: token }).strict(),
  z.object({ do: z.literal('answer'), requestId: token, ok: z.boolean() }).strict(),
])
export type ExtensionAct = z.infer<typeof ExtensionAct>
export type ExtensionReply<T extends ExtensionAct['do'] = ExtensionAct['do']> = T extends 'list'
  ? ExtensionList
  : T extends 'bar'
    ? ExtensionBar | null
    : T extends 'menu'
      ? ExtensionMenu | null
      : T extends 'panels'
        ? ExtensionPanel[]
        : T extends 'import'
          ? ExtensionImported
          : ExtensionResult
