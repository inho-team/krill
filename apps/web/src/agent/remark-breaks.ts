type Node = { type: string; value?: string; children?: Node[] }

/** A remark plugin that turns a single line break in text into <br>. Code is not a text node, so it is unchanged. */
export function remarkBreaks() {
  const visit = (node: Node) => {
    if (!node.children) return
    node.children = node.children.flatMap((child) => {
      if (child.type !== 'text' || !child.value?.includes('\n')) {
        visit(child)
        return [child]
      }
      return child.value
        .split(/\r?\n/)
        .flatMap((value, i): Node[] => [...(i ? [{ type: 'break' }] : []), ...(value ? [{ type: 'text', value }] : [])])
    })
  }
  return (tree: unknown) => visit(tree as Node)
}
