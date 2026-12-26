import type {
  ConnectionResult,
  FileFailure,
  FolderListing,
  OnConflict,
  RemoteEntry,
  RemoteText,
  ServerMessage,
  Transfer,
  TransferCheck,
  TransferCreate,
  TransferPlan,
} from '@pitter/protocol'
import { ApiFailure } from './client.js'
import type { RemoteFilesClient } from './remote-files.js'

/** A folder has children. */
type Node = { mode: number; at: number; text?: string; size?: number; link?: string; children?: Map<string, Node> }

const DAY = 86_400_000
const file = (text: string, ago = DAY, o: Partial<Node> = {}): Node => ({ mode: 0o644, at: ago, text, ...o })
const blob = (size: number, ago = DAY): Node => ({ mode: 0o644, at: ago, size })
const dir = (children: Record<string, Node>, ago = DAY): Node => ({
  mode: 0o755,
  at: ago,
  children: new Map(Object.entries(children)),
})

const serverTree = () =>
  dir({
    home: dir({
      dev: dir({
        '.bashrc': file('export EDITOR=vi\n', 90 * DAY),
        app: dir({
          'config.json': file('{\n  "port": 8080,\n  "debug": false\n}\n', 2 * 3_600_000),
          'deploy.sh': file('#!/bin/sh\nset -eu\n./app --check\n', 3 * DAY, { mode: 0o755 }),
          'readonly.conf': file('listen 80;\n', 40 * DAY),
          logs: dir({ 'app.log': blob(18_400_000, 60_000), 'app-1.log': blob(52_000_000) }),
          current: { mode: 0o777, at: 3 * DAY, link: '/home/dev/app/logs' },
        }),
        'backup.tar.gz': blob(734_003_200, 5 * DAY),
        'notes.txt': file('Deployment order\n1. Check\n2. Upload\n', 20 * 60_000),
      }),
    }),
    etc: dir({ hosts: file('127.0.0.1 localhost\n', 200 * DAY) }, 200 * DAY),
  })
const localTree = () =>
  dir({
    Users: dir({
      me: dir({
        '.zshrc': file('', 90 * DAY),
        Documents: dir({ 'report.pdf': blob(2_300_000) }),
        site: dir({ 'index.html': file('<!doctype html>\n'), 'style.css': file('body{}\n') }),
        'notes.txt': file('My notes\n', 5 * 60_000),
        'photo.jpg': blob(4_812_000),
        'dataset.zip': blob(1_610_612_736, 9 * DAY),
      }),
    }),
  })

const failed = (failure: FileFailure) => {
  const error = { code: 'file_failed' as const, failure, message: failure }
  return new ApiFailure(error)
}
const hashOf = (text: string) => {
  let h = 7
  for (const c of text) h = (h * 31 + c.codePointAt(0)!) >>> 0
  return h.toString(16).padStart(8, '0').repeat(8)
}
const partsOf = (path: string) => path.split('/').filter(Boolean)
const nameOf = (path: string) => partsOf(path).at(-1) ?? ''
const parentOf = (path: string) => `/${partsOf(path).slice(0, -1).join('/')}`
const join = (path: string, name: string) => (path === '/' ? `/${name}` : `${path}/${name}`)
const bytesOf = (n: Node): number => n.size ?? new TextEncoder().encode(n.text ?? '').length
const copyOf = (n: Node): Node => ({
  ...n,
  at: 0,
  ...(n.children ? { children: new Map([...n.children].map(([k, v]) => [k, copyOf(v)])) } : {}),
})
const count = (n: Node): { files: number; folders: number; bytes: number } =>
  n.children
    ? [...n.children.values()]
        .map(count)
        .reduce((a, b) => ({ files: a.files + b.files, folders: a.folders + b.folders, bytes: a.bytes + b.bytes }), {
          files: 0,
          folders: 1,
          bytes: 0,
        })
    : n.link
      ? { files: 0, folders: 0, bytes: 0 }
      : { files: 1, folders: 0, bytes: bytesOf(n) }

class Tree {
  constructor(readonly root: Node) {}
  /** The place reached by following the link, and its node. */
  find(path: string): { path: string; node: Node } {
    let node = this.root
    let at = '/'
    for (const part of partsOf(path)) {
      const next = node.children?.get(part)
      if (!next) throw failed('not_found')
      at = join(at, part)
      node = next
      if (next.link) ({ path: at, node } = this.find(next.link))
    }
    return { path: at, node }
  }
  children(path: string) {
    const { node } = this.find(path)
    if (!node.children) throw failed('not_found')
    return node.children
  }
  list(path: string): FolderListing {
    const { path: real } = this.find(path)
    const entries = [...this.children(real)].map(([name, n]): RemoteEntry => {
      const base = { name, size: n.children ? 0 : bytesOf(n), modifiedAt: Date.now() - n.at, mode: n.mode }
      return n.link ? { ...base, kind: 'link', target: 'dir' } : { ...base, kind: n.children ? 'dir' : 'file' }
    })
    return { path: real, ...(real === '/' ? {} : { parent: parentOf(real) }), entries }
  }
}

/** Large files around 700MB halt partway so pausing can be tried. */
const BIG = 100_000_000

/** Files and transfers of a fake server. start opens the connection through the same prompts as the terminal. */
export function createMockRemoteFiles(
  emit: (m: ServerMessage) => void,
  start: (id: string, opened: () => ConnectionResult) => ConnectionResult,
  isProduction: (id: string) => boolean,
): RemoteFilesClient {
  const servers = new Map<string, Tree>()
  const local = new Tree(localTree())
  let transfers: (Transfer & { finish(): void })[] = []
  let seq = 0
  const server = (id: string) => {
    const found = servers.get(id)
    if (!found) throw failed('closed')
    return found
  }
  const changed = () => emit({ v: 1, type: 'transfers.changed' })
  const plan = (q: TransferCheck) => {
    const remote = server(q.connectionId)
    const [from, to] = q.direction === 'up' ? [local, remote] : [remote, local]
    const target = to.children(q.to)
    const items = q.from.map((path) => ({ name: nameOf(path), node: from.find(path).node }))
    const names: TransferPlan['names'] = []
    // Folders are merged, and only clashing files inside them are counted.
    const clash = (into: Map<string, Node> | undefined, name: string, node: Node, at: string): void => {
      const there = into?.get(name)
      if (!there) return
      if (there.children && node.children) for (const [k, v] of node.children) clash(there.children, k, v, `${at}/${k}`)
      else names.push({ path: at, blocked: !!there.children !== !!node.children })
    }
    for (const x of items) clash(target, x.name, x.node, x.name)
    const sum = count({ mode: 0, at: 0, children: new Map(items.map((x) => [x.name, x.node])) })
    const answer = { ...sum, folders: sum.folders - 1, skipped: 0, conflicts: names.length, names }
    return { answer, items, target }
  }
  const put = (
    into: Map<string, Node>,
    name: string,
    node: Node,
    at: string,
    how: (at: string) => OnConflict | undefined,
  ) => {
    const there = into.get(name)
    if (there?.children && node.children)
      return node.children.forEach((v, k) => put(there.children!, k, v, `${at}/${k}`, how))
    const choice = there ? how(at) : 'overwrite'
    if (choice === 'skip') return
    into.set(choice === 'rename' ? name.replace(/(\.[^.]*)?$/, ' (2)$1') : name, copyOf(node))
  }
  const seen = (made: (typeof transfers)[number]): Transfer => {
    const { finish: _, ...x } = made
    return x
  }
  const text = (path: string, node: Node): RemoteText => {
    if (node.children) throw failed('not_text')
    if (node.text === undefined) throw failed(node.size! > 2_097_152 ? 'too_large' : 'not_text')
    return { path, text: node.text, hash: hashOf(node.text), modifiedAt: Date.now() - node.at }
  }
  return {
    open: async (id) =>
      start(id, () => {
        if (!servers.has(id)) servers.set(id, new Tree(serverTree()))
        return { state: 'files', connectionId: id, home: '/home/dev' }
      }),
    list: async (id, path) => server(id).list(path),
    local: async (path = '/Users/me') => local.list(path),
    read: async (id, path) => {
      const found = server(id).find(path)
      return text(found.path, found.node)
    },
    save: async (id, q) => {
      const { path, node } = server(id).find(q.path)
      const current = text(path, node)
      if (current.hash !== q.base) return { state: 'changed', current }
      if (nameOf(path) === 'readonly.conf' && !q.inPlace) return { state: 'confirm_in_place' }
      Object.assign(node, { text: q.text, at: 0 })
      return { state: 'saved', file: text(path, node) }
    },
    createFolder: async (id, path) => {
      const into = server(id).children(parentOf(path))
      if (into.has(nameOf(path))) throw failed('exists')
      into.set(nameOf(path), dir({}, 0))
    },
    rename: async (id, from, to) => {
      const tree = server(id)
      const [a, b] = [tree.children(parentOf(from)), tree.children(parentOf(to))]
      const node = a.get(nameOf(from))
      if (!node) throw failed('not_found')
      if (b.has(nameOf(to))) throw failed('exists')
      a.delete(nameOf(from))
      b.set(nameOf(to), node)
    },
    chmod: async (id, path, mode) => void (server(id).find(path).node.mode = mode),
    countRemoval: async (id, paths) => {
      const nodes = paths.map((p) => server(id).children(parentOf(p)).get(nameOf(p))!)
      const sum = nodes
        .filter((n) => !n.link)
        .map(count)
        .reduce((a, b) => ({ files: a.files + b.files, folders: a.folders + b.folders, bytes: a.bytes + b.bytes }), {
          files: 0,
          folders: 0,
          bytes: 0,
        })
      const folder = paths[nodes.findIndex((n) => n.children)]
      return {
        ...sum,
        links: nodes.filter((n) => n.link).length,
        more: false,
        ...(folder && isProduction(id) ? { confirm: nameOf(folder) } : {}),
      }
    },
    remove: async (id, paths) => {
      for (const p of paths) server(id).children(parentOf(p)).delete(nameOf(p))
    },
    transfers: async () => transfers.map(seen),
    checkTransfer: async (q) => {
      const { answer } = plan(q)
      // The server counts only those that do not clash.
      return answer.conflicts ? { ...answer, files: answer.files - answer.conflicts, bytes: 0 } : answer
    },
    createTransfer: async (q: TransferCreate) => {
      const { answer, items, target } = plan(q)
      const how = (at: string) => q.each?.[at] ?? q.onConflict
      if (answer.names.some((x) => !how(x.path))) throw failed('exists')
      const big = answer.bytes > BIG
      const { files, bytes } = answer
      const finish = () => items.forEach((x) => put(target, x.name, x.node, x.name, how))
      if (!big) finish()
      const made = {
        id: `t-${++seq}`,
        connectionId: q.connectionId,
        direction: q.direction,
        name: items[0]!.name,
        items: items.length,
        to: q.to,
        state: big ? ('running' as const) : ('done' as const),
        files: { done: big ? 0 : files, total: files },
        bytes: { done: big ? Math.floor(bytes * 0.4) : bytes, total: bytes },
        skipped: 0,
        createdAt: Date.now(),
        finish,
      }
      transfers = [...transfers, made]
      changed()
      return seen(made)
    },
    actTransfer: async (id, action) => {
      const found = transfers.find((x) => x.id === id)
      if (!found) throw failed('not_found')
      const done = { state: 'done' as const, files: { ...found.files }, bytes: { ...found.bytes } }
      done.files.done = done.files.total
      done.bytes.done = done.bytes.total
      if (action !== 'pause') found.finish()
      const next = { ...found, ...(action === 'pause' ? { state: 'paused' as const } : done) }
      transfers = transfers.map((x) => (x.id === id ? next : x))
      changed()
      return seen(next)
    },
    cancelTransfer: async (id) => {
      transfers = transfers.filter((x) => x.id !== id)
      changed()
      return { ok: true }
    },
  }
}
