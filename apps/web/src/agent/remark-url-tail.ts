type Node = { type: string; url?: string; value?: string; children?: Node[] }

/**
 * 글에 그대로 쓴 주소의 링크에서, 뒤에 붙여 쓴 조사(…/report에)를 떼어 내는 remark 플러그인.
 * 영문·숫자에 바로 이어진 한글만 뗀다. 빗금 뒤의 한글(/wiki/서울)은 주소로 보고 둔다.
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
