import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { OrcaDeps } from '../src/orca/orca-deps.js'
import { HostsService } from '../src/hosts/hosts-service.js'
import { openStore } from '../src/storage/store.js'
import { fakeOrca } from './fake-orca.js'

const repo = (id: string, over = {}) => ({ id, name: id, path: `/p/${id}`, hidden: false, ...over })
const wt = (id: string, repoId: string, over = {}) => ({
  id,
  repoId,
  branch: id,
  path: `/p/${id}`,
  isMain: false,
  ...over,
})

async function treeOf(over: Partial<OrcaDeps>) {
  const fake = fakeOrca({ listTerminals: async () => [], ...over })
  const store = openStore(mkdtempSync(join(tmpdir(), 'pitter-tree-')))
  const hosts = new HostsService(store, fake.deps, () => undefined, 60_000)
  onTestFinished(() => {
    hosts.stop()
    store.close()
  })
  const { id } = await hosts.addFromCode('m', 'code')
  return await hosts.tree(id)
}

test('트리: 부모·즐겨찾기와 저장소 그룹 이름을 싣는다', async () => {
  const tree = await treeOf({
    listRepos: async () => [repo('a', { groupId: 'g2' }), repo('b', { groupId: 'gone' }), repo('c')],
    listProjectGroups: async () => [
      { id: 'g1', name: '업무' },
      { id: 'g2', name: '웹', parentId: 'g1' },
    ],
    listWorktrees: async () => ({
      truncated: false,
      worktrees: [wt('a1', 'a'), wt('b1', 'b', { parentId: 'a1', pinned: true })],
    }),
  })
  expect(tree.map((r) => r.group)).toEqual([{ id: 'g2', name: '업무 / 웹' }, undefined, undefined])
  expect(tree[0]!.worktrees[0]).not.toHaveProperty('parentId')
  expect(tree[1]!.worktrees[0]).toMatchObject({ id: 'b1', parentId: 'a1', pinned: true })
})

test('트리: 그룹에 든 저장소가 없으면 그룹 목록을 묻지 않는다', async () => {
  const listProjectGroups = vi.fn(async () => [])
  await treeOf({ listRepos: async () => [repo('a')], listProjectGroups })
  expect(listProjectGroups).not.toHaveBeenCalled()
})

test('일반 폴더를 트리에 표시한다', async () => {
  const tree = await treeOf({ listRepos: async () => [repo('folder', { folderOnly: true })] })
  expect(tree[0]?.folderOnly).toBe(true)
})

test('orca에서 숨긴 저장소를 알고, 바뀔 때만 알린다', async () => {
  let hidden = true
  const fake = fakeOrca({
    listTerminals: async () => [],
    listRepos: async () => [repo('a'), repo('b', { hidden })],
  })
  const store = openStore(mkdtempSync(join(tmpdir(), 'pitter-tree-')))
  const hosts = new HostsService(store, fake.deps, () => undefined, 60_000)
  onTestFinished(() => {
    hosts.stop()
    store.close()
  })
  const { id } = await hosts.addFromCode('m', 'code')
  const told = vi.fn()
  hosts.on('hidden', told)
  expect(hosts.isHidden(id, 'b::/p/b')).toBe(false)
  await hosts.tree(id)
  await hosts.tree(id)
  expect(told.mock.calls).toEqual([[id]])
  expect([hosts.isHidden(id, 'b::/p/b'), hosts.isHidden(id, 'a::/p/a')]).toEqual([true, false])
  hidden = false
  await hosts.tree(id)
  expect(told).toHaveBeenCalledTimes(2)
  expect(hosts.isHidden(id, 'b::/p/b')).toBe(false)
})
