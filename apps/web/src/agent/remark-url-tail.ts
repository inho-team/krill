type Node = { type: string; url?: string; value?: string; children?: Node[] }

/**
 * A remark plugin that detaches a Korean particle attached to a bare address (…/report에) from the link.
 * Only Hangul directly following letters or digits is detached. Hangul after a slash (/wiki/서울) is treated as part of the address and kept.
 */
export function remarkUrlTail() {
  const visit = (node: Node) => {
    if (!node.children) return
    node.children = node.children.flatMap((child) => {
      const text = child.type === 'link' && child.children?.length === 1 ? child.children[0]!.value : undefined
      const tail = text && child.url?.endsWith(text) ? /[\w-]([가-힣]+)$/.exec(text)?.[1] : undefined
      if (!text || !tail) {
        visit(child)
        return [child]
      }
      const kept = { ...child, url: child.url!.slice(0, -tail.length) }
      kept.children = [{ type: 'text', value: text.slice(0, -tail.length) }]
      return [kept, { type: 'text', value: tail }]
    })
  }
  return (tree: unknown) => visit(tree as Node)
}
