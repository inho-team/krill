type Node = { type: string; value?: string; children?: Node[] }

/** 글 안의 줄바꿈 하나를 <br>로 바꾸는 remark 플러그인. 코드는 text 노드가 아니라 바뀌지 않는다. */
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
