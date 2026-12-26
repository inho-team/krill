import { syntaxTree } from '@codemirror/language'
import type { Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'

// Keeps the source text and undo history, and folds formatting marks everywhere except the line being edited.
const styles: Record<string, string> = {
  StrongEmphasis: 'strong',
  Emphasis: 'em',
  Strikethrough: 'strike',
  InlineCode: 'code',
  Link: 'link',
  Blockquote: 'quote',
  FencedCode: 'block',
  CodeBlock: 'block',
}
const marks = new Set(['HeaderMark', 'EmphasisMark', 'CodeMark', 'StrikethroughMark', 'QuoteMark'])
function decorate(view: EditorView) {
  const { state } = view
  const result: Range<Decoration>[] = []
  const tree = syntaxTree(state)
  const active = state.selection.ranges.map((r) => [state.doc.lineAt(r.from).from, state.doc.lineAt(r.to).to] as const)
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter(node) {
        const { name } = node
        if (node.to <= node.from) return
        const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(name)
        const style = heading ? 'h' + heading[1] : styles[name]
        if (style) result.push(Decoration.mark({ class: 'md-edit-' + style }).range(node.from, node.to))
        if (!marks.has(name) || active.some(([a, b]) => a <= node.to && b >= node.from)) return
        if (name === 'CodeMark' && node.node.parent?.name !== 'InlineCode') return
        const line = state.doc.lineAt(node.from)
        if (node.to > line.to || (node.to === line.to && node.from === line.from)) return
        const space = (name === 'HeaderMark' || name === 'QuoteMark') && state.sliceDoc(node.to, node.to + 1) === ' '
        result.push(Decoration.replace({}).range(node.from, node.to + (space ? 1 : 0)))
      },
    })
  }
  return Decoration.set(result, true)
}
export function richMarkdown(spelling: boolean) {
  return [
    EditorView.contentAttributes.of({ spellcheck: String(spelling), 'data-md-rich': 'true' }),
    ViewPlugin.define(
      (view) => ({
        decorations: decorate(view),
        update(u) {
          if (u.docChanged || u.viewportChanged || u.selectionSet || syntaxTree(u.startState) !== syntaxTree(u.state))
            this.decorations = decorate(u.view)
        },
      }),
      { decorations: (plugin) => plugin.decorations },
    ),
  ]
}
