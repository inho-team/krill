import type { ChannelSnapshot } from '@pitter/protocol'
import { beforeEach, expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { groupIds } from '../src/chrome/tab-groups.js'
import { connectedHost, fakeClient } from './fake-client.js'

const rooms = (...names: string[]) =>
  names.map((name) => ({ id: name, name, leadId: 'a', participants: [] })) as unknown as ChannelSnapshot['rooms']
const tree = [
  {
    id: 'r',
    name: 'krill',
    worktrees: [
      {
        id: 'wt',
        branch: 'main',
        isMain: true,
        displayName: 'main',
        terminals: ['a', 'b'].map((id) => ({ id, title: id })),
      },
    ],
  },
]
async function setup(all = rooms('dev', 'video', 'review')) {
  const store = createPitterStore(fakeClient({ hosts: [connectedHost()], trees: { h1: tree } }).client, localStorage)
  store.start()
  store.syncRooms(all)
  await new Promise((r) => setTimeout(r, 0))
  return store
}
type Store = Awaited<ReturnType<typeof setup>>
/** Tab names in each group. The shown one gets a *. */
const shape = (store: Store) => {
  const { groups, tabs } = store.get()
  return groupIds(groups).map((g) =>
    tabs
      .filter((t) => groups.of[t.id] === g)
      .map(
        (t) =>
          (t.kind === 'terminal' ? t.panes[0]!.terminalId : 'title' in t ? t.title : '') +
          (groups.shown[g] === t.id ? '*' : ''),
      ),
  )
}
const active = (store: Store) => store.get().tabs.find((t) => t.id === store.get().activeTabId)
const terminal = (store: Store, id: string) => store.attachTerminal('h1', id, id, 'wt')
beforeEach(() => localStorage.clear())

test('picking a channel replaces the channel tab and fresh adds one', async () => {
  const store = await setup()
  store.openRoom('dev')
  store.openRoom('video')
  expect(shape(store)).toEqual([['video*']])
  store.openRoom('dev', true)
  expect(shape(store)).toEqual([['video', 'dev*']])
  // A channel that is already open goes to its tab.
  store.openRoom('video')
  expect(shape(store)).toEqual([['video*', 'dev']])
})

test('picking a channel from a terminal reuses the channel tab but never a pinned one', async () => {
  const store = await setup()
  store.openRoom('dev')
  terminal(store, 'a')
  store.openRoom('video')
  expect(shape(store)).toEqual([['video*', 'a']])
  store.pinTab(store.get().activeTabId!, true)
  store.openRoom('review')
  expect(shape(store)).toEqual([['video', 'a', 'review*']])
})

test('each tab keeps its thread and picking the channel again returns to the room', async () => {
  const store = await setup()
  store.openRoom('dev')
  const dev = store.get().activeTabId!
  store.showThread(dev, 'm1')
  store.openRoom('video', true)
  expect(active(store)).not.toHaveProperty('thread')
  store.activate(dev)
  expect(active(store)).toMatchObject({ roomId: 'dev', thread: 'm1' })
  store.openRoom('dev')
  expect(active(store)).not.toHaveProperty('thread')
})

test('dropping splits there and the group left behind keeps its shown tab', async () => {
  const store = await setup()
  terminal(store, 'a')
  const a = store.get().activeTabId!
  terminal(store, 'b')
  store.activate(a)
  store.placeRoom('dev', store.get().groups.focused, 'right')
  expect(shape(store)).toEqual([['a*', 'b'], ['dev*']])
  store.placeRoom('video', store.get().groups.focused, 'center')
  expect(shape(store)).toEqual([
    ['a*', 'b'],
    ['dev', 'video*'],
  ])
})

test('restart brings back channel tabs, the split and the active tab', async () => {
  const store = await setup()
  store.openRoom('dev')
  store.placeRoom('video', store.get().groups.focused, 'right')
  terminal(store, 'a')
  expect(shape(store)).toEqual([['dev*'], ['video', 'a*']])
  const again = await setup()
  expect(shape(again)).toEqual([['dev*'], ['video', 'a*']])
  expect(active(again)?.kind).toBe('terminal')
  expect(again.restoring()).toBe(false)
})

test('tabs follow renames and deleted channels close for good', async () => {
  const store = await setup()
  store.openRoom('dev')
  store.openRoom('video', true)
  store.syncRooms([{ ...rooms('dev')[0]!, name: 'dev team' }, ...rooms('video')])
  expect(shape(store)).toEqual([['dev team', 'video*']])
  store.closeTab(store.get().activeTabId!)
  store.syncRooms(rooms('dev'))
  expect(await store.reopenTab()).toBe(false)
  store.syncRooms([])
  expect(store.get().tabs).toEqual([])
})
