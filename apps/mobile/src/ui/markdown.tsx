import type { AlignType, List, PhrasingContent, RootContent, Table } from 'mdast'
import { memo, useMemo, type ReactNode } from 'react'
import { Linking, Platform, ScrollView, useColorScheme, View } from 'react-native'
import { canOpen, parseMarkdown } from '../state/markdown'
import { isMarked } from '../state/source-text'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' })
const GAP = SIZES['space.3']

/** The text of an answer. Only code and tables scroll sideways. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const root = useMemo(() => parseMarkdown(text), [text])
  return <Blocks nodes={root.children} />
})

/** The background color of a spot quoted or found in the original. The text color stays the same. */
export const useMarkColor = () => (useColorScheme() === 'light' ? '#ffe08f' : 'rgba(232, 184, 107, 0.34)')

function Blocks({ nodes }: { nodes: RootContent[] }) {
  return (
    <View style={{ gap: GAP }}>
      {nodes.map((n, i) => (
        <Block key={i} node={n} />
      ))}
    </View>
  )
}

/** One block of text. The original text screen uses these as list rows. */
export function Block({ node }: { node: RootContent }) {
  const colors = useColors()
  const mark = useMarkColor()
  switch (node.type) {
    case 'paragraph':
      return (
        <Text selectable>
          <Inline nodes={node.children} />
        </Text>
      )
    case 'heading':
      return (
        <Text selectable kind="row-title" color="strong" accessibilityRole="header">
          <Inline nodes={node.children} />
        </Text>
      )
    case 'code':
      return isMarked(node) ? (
        <View style={{ borderWidth: 3, borderColor: mark, borderRadius: SIZES['radius.control'] }}>
          <Pre>{node.value}</Pre>
        </View>
      ) : (
        <Pre>{node.value}</Pre>
      )
    case 'list':
      return <Items list={node} />
    case 'table':
      return <Grid table={node} />
    case 'blockquote':
      return (
        <View style={{ borderLeftWidth: 2, borderLeftColor: colors.lineControl, paddingLeft: GAP }}>
          <Blocks nodes={node.children} />
        </View>
      )
    case 'thematicBreak':
      return <View style={{ height: 1, backgroundColor: colors.lineSubtle }} />
    case 'html':
      return (
        <Text selectable style={isMarked(node) && { backgroundColor: mark }}>
          {node.value}
        </Text>
      )
    case 'footnoteDefinition':
      return (
        <View style={{ gap: SIZES['space.1'] }}>
          <Text color="muted">{`[${node.label ?? node.identifier}]`}</Text>
          <Blocks nodes={node.children} />
        </View>
      )
    default:
      return null
  }
}

function Items({ list }: { list: List }) {
  return (
    <View style={{ gap: SIZES['space.1'] }}>
      {list.children.map((item, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
          <Text color="muted" style={{ minWidth: 14 }}>
            {typeof item.checked === 'boolean'
              ? item.checked
                ? '☑'
                : '☐'
              : list.ordered
                ? `${(list.start ?? 1) + i}.`
                : '•'}
          </Text>
          <View style={{ flex: 1 }}>
            <Blocks nodes={item.children} />
          </View>
        </View>
      ))}
    </View>
  )
}

/** Monospace text. Long lines scroll sideways. With wrap, lines break and everything shows (the end of a command to approve must not be hidden). */
export function Pre({ children, wrap = false }: { children: string; wrap?: boolean }) {
  const colors = useColors()
  const box = { borderRadius: SIZES['radius.control'], backgroundColor: colors.control }
  const text = (
    <Text selectable kind="support" color="strong" style={{ fontFamily: mono, fontSize: 13 }}>
      {children}
    </Text>
  )
  if (wrap) return <View style={[box, { padding: GAP }]}>{text}</View>
  return (
    <ScrollView horizontal style={box} contentContainerStyle={{ padding: GAP }}>
      {text}
    </ScrollView>
  )
}

const ALIGN = { left: 'left', right: 'right', center: 'center' } as const
const align = (a: AlignType | undefined) => (a ? ALIGN[a] : 'left')

function Grid({ table }: { table: Table }) {
  const colors = useColors()
  const columns = table.children[0]?.children.length ?? 0
  // Stacking by column would misalign the row heights. Fix the widths and draw row by row.
  const width = columns > 2 ? 140 : 160
  return (
    <ScrollView horizontal>
      <View style={{ borderWidth: 1, borderColor: colors.lineSubtle, borderRadius: SIZES['radius.control'] }}>
        {table.children.map((row, y) => (
          <View key={y} style={{ flexDirection: 'row', borderTopWidth: y ? 1 : 0, borderTopColor: colors.lineSubtle }}>
            {row.children.map((cell, x) => (
              <Text
                key={x}
                selectable
                kind="support"
                color={y ? 'body' : 'strong'}
                style={{ width, padding: SIZES['space.2'], textAlign: align(table.align?.[x]) }}
              >
                <Inline nodes={cell.children} />
              </Text>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  )
}

function Inline({ nodes }: { nodes: PhrasingContent[] }): ReactNode {
  const colors = useColors()
  const mark = useMarkColor()
  return nodes.map((n, i) => {
    switch (n.type) {
      case 'text':
        return isMarked(n) ? (
          <Text key={i} color="strong" style={{ backgroundColor: mark }}>
            {n.value}
          </Text>
        ) : (
          n.value
        )
      case 'strong':
        return (
          <Text key={i} color="strong" style={{ fontWeight: '600' }}>
            <Inline nodes={n.children} />
          </Text>
        )
      case 'emphasis':
        return (
          <Text key={i} style={{ fontStyle: 'italic' }}>
            <Inline nodes={n.children} />
          </Text>
        )
      case 'delete':
        return (
          <Text key={i} style={{ textDecorationLine: 'line-through' }}>
            <Inline nodes={n.children} />
          </Text>
        )
      case 'inlineCode':
        return (
          <Text
            key={i}
            color="strong"
            style={{ fontFamily: mono, fontSize: 14, backgroundColor: isMarked(n) ? mark : colors.control }}
          >
            {n.value}
          </Text>
        )
      case 'link':
        return canOpen(n.url) ? (
          <Text key={i} color="accentText" accessibilityRole="link" onPress={() => void Linking.openURL(n.url)}>
            <Inline nodes={n.children} />
          </Text>
        ) : (
          <Inline key={i} nodes={n.children} />
        )
      // A link whose address is given separately at the end of the text. The text shows even if the address is unknown.
      case 'linkReference':
        return <Inline key={i} nodes={n.children} />
      case 'footnoteReference':
        return `[${n.label ?? n.identifier}]`
      case 'image':
      case 'imageReference':
        return n.alt ?? ''
      case 'break':
        return '\n'
      case 'html':
        return n.value
      default:
        return null
    }
  })
}
