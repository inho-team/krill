import { usePaneKeys } from '../settings/bindings.js'
import { registerSelectionEditor } from '../settings/primary-selection.js'
import type { PitterClient } from '../api/client.js'
import { inlineBlame } from './inline-blame.js'
import { vim, getCM } from '@replit/codemirror-vim'
import { richMarkdown } from './rich-markdown.js'
import { minimap } from './minimap.js'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { terminalFontOf } from '../settings/appearance.js'
import { defaultKeymap, isolateHistory, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  LanguageDescription,
  syntaxHighlighting,
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, search, searchKeymap, openSearchPanel } from '@codemirror/search'
import { Compartment, EditorState } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { useLayoutEffect, useEffect, useRef, useState } from 'react'
import { indentOf } from './text-format.js'

const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: 'var(--purple)' },
  { tag: [tags.string, tags.regexp, tags.special(tags.string)], color: 'var(--green)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--ref)' },
  { tag: [tags.comment, tags.meta], color: 'var(--muted)', fontStyle: 'italic' },
  { tag: [tags.typeName, tags.className, tags.tagName, tags.heading], color: 'var(--hash)' },
  { tag: [tags.function(tags.variableName), tags.propertyName, tags.attributeName], color: 'var(--blue)' },
  { tag: tags.link, color: 'var(--blue)', textDecoration: 'underline' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.invalid, color: 'var(--redtext)' },
])
const theme = EditorView.theme({
  '&': { flex: '1', minHeight: '0', minWidth: '0', fontSize: '12.5px', color: 'var(--text)', background: 'var(--bg)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.55' },
  '.cm-content': { caretColor: 'var(--text)' },
  '.cm-cursor': { borderLeftColor: 'var(--text)' },
  '.cm-gutters': { background: 'var(--bg)', color: 'var(--muted2)', borderRight: '1px solid var(--line)' },
  '.cm-activeLine, .cm-activeLineGutter': { background: 'var(--hover)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
    background: 'var(--tagblue)',
  },
  '.cm-panels': { background: 'var(--panel)', color: 'var(--text)' },
  '.cm-textfield': { background: 'var(--bg)', border: '1px solid var(--line2)', borderRadius: '6px' },
  '.cm-button': {
    background: 'transparent',
    backgroundImage: 'none',
    border: '1px solid var(--line2)',
    borderRadius: '6px',
    color: 'inherit',
  },
  '.cm-searchMatch': { background: 'var(--tagamber)' },
  '.cm-searchMatch-selected': { background: 'var(--amberline)' },
})

/** The code editor. Takes the text only once at the start (change key to replace it from outside). Keeps the file's line endings. */
export default function CodeEditor(p: {
  /** Where to read who edited each line. Absent for files on saved servers. */
  blame?: { git: PitterClient['git']; hostId: string; worktreeId: string } | undefined
  rich: boolean
  path: string
  beforeFormat: string | undefined
  text: string
  lineBreak: '\n' | '\r\n'
  label: string
  /** Moves to this line. */
  at?: { line: number; column?: number } | undefined
  onChange(text: string): void
  onMarkdown: (() => void) | undefined
  onWrap(): void
  onClipboardError(): void
  onSave(): void
}) {
  const { settings, light } = usePitterSettings()
  const registerShortcut = usePaneKeys(settings.editorKeybindings === 'vim' ? 'vim' : 'standard')
  const editorTheme = light ? settings.editorThemeLight : settings.editorThemeDark
  const { t, lang } = useI18n()
  const [blame] = useState(() => new Compartment())
  const label = t('file.minimap')
  const [bindings] = useState(() => new Compartment())
  const [markdown] = useState(() => new Compartment())
  const [map] = useState(() => new Compartment())
  const [wrap] = useState(() => new Compartment())
  const host = useRef<HTMLDivElement>(null)
  const latest = useRef(p)
  const editor = useRef<EditorView>(undefined)
  useEffect(() => {
    latest.current = p
  })
  useEffect(() => {
    const { path, text, label } = latest.current
    const language = new Compartment()
    const { lineBreak } = latest.current
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          EditorState.lineSeparator.of(lineBreak),
          // Line endings of pasted text are matched to the file too.
          EditorView.clipboardInputFilter.of((pasted) => pasted.replace(/\r\n?|\n/g, lineBreak)),
          blame.of([]),
          bindings.of([]),
          markdown.of([]),
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          drawSelection(),
          indentUnit.of(indentOf(text)),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          search({ top: true }),
          syntaxHighlighting(colors),
          theme,
          language.of([]),
          wrap.of([]),
          map.of([]),
          EditorView.contentAttributes.of({ 'aria-label': label }),
          keymap.of([
            ...searchKeymap.filter((binding) => binding.run !== openSearchPanel),
            ...historyKeymap,
            indentWithTab,
            ...defaultKeymap,
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) latest.current.onChange(u.state.sliceDoc())
          }),
        ],
      }),
    })
    const unregisterKeys = registerShortcut(view.scrollDOM, {
      scope: 'editor',
      run(key) {
        const props = latest.current
        switch (key) {
          case 'editorFind':
          case 'editorReplace':
            openSearchPanel(view)
            if (key === 'editorReplace')
              view.dom.querySelector<HTMLInputElement>('.cm-search input[name=replace]')?.select()
            break
          case 'editorSave':
            props.onSave()
            break
          case 'editorMarkdown':
            if (!props.onMarkdown) return false
            props.onMarkdown()
            break
          case 'editorWrap':
            props.onWrap()
            break
          case 'editorContext': {
            const { from, to, empty } = view.state.selection.main
            if (empty) return false
            const first = view.state.doc.lineAt(from).number
            const last = view.state.doc.lineAt(to - 1).number
            const lines = first === last ? 'Line: ' + first : 'Lines: ' + first + '-' + last
            const content = view.state.sliceDoc(from, to)
            const fence = '\x60'.repeat(
              Array.from(content.matchAll(/\x60+/g)).reduce((n, m) => Math.max(n, m[0].length + 1), 3),
            )
            const language = path.match(/[.]([a-z0-9]+)$/i)?.[1] ?? ''
            const value = ['File: ' + path, lines, '', fence + language, content, fence].join('\n')
            if (!navigator.clipboard) props.onClipboardError()
            else void navigator.clipboard.writeText(value).catch(props.onClipboardError)
            break
          }
        }
        return true
      },
    })
    const unregister = registerSelectionEditor(view.contentDOM, (value, event) => {
      if (view.state.readOnly || !view.state.facet(EditorView.editable)) return
      const at = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head
      const insert = view.state.toText(value.replace(/\r\n?|\n/g, lineBreak))
      view.focus()
      view.dispatch({
        changes: { from: at, insert },
        selection: { anchor: at + insert.length },
        userEvent: 'input.paste',
        scrollIntoView: true,
      })
    })
    editor.current = view
    view.focus()
    let live = true
    // Editing works without colors. Left uncolored if the language cannot be loaded.
    void LanguageDescription.matchFilename(languages, path.split('/').at(-1)!)
      ?.load()
      .then(
        (support) => live && view.dispatch({ effects: language.reconfigure(support) }),
        () => undefined,
      )
    return () => {
      live = false
      unregisterKeys()
      unregister()
      view.destroy()
    }
  }, [wrap, map, bindings, markdown, blame, registerShortcut])
  const { blame: from, path } = p
  useEffect(() => {
    editor.current?.dispatch({
      effects: blame.reconfigure(
        settings.editorInlineBlame && from
          ? inlineBlame((known, signal) => from.git.blame(from.hostId, from.worktreeId, path, known, signal), t, lang)
          : [],
      ),
    })
  }, [blame, from, path, t, lang, settings.editorInlineBlame])
  useEffect(() => {
    const view = editor.current
    if (!view) return
    const enabled = settings.editorKeybindings === 'vim'
    view.dispatch({ effects: bindings.reconfigure(enabled ? vim({ status: true }) : []) })
    // :w only runs the current tab's save and conflict check.
    const cm = getCM(view)
    if (cm) cm.save = () => latest.current.onSave()
  }, [bindings, settings.editorKeybindings])
  useEffect(() => {
    editor.current?.dispatch({
      effects: markdown.reconfigure(p.rich ? richMarkdown(settings.richMarkdownSpellcheckEnabled) : []),
    })
  }, [markdown, p.rich, settings.richMarkdownSpellcheckEnabled])
  useEffect(() => {
    editor.current?.dispatch({ effects: map.reconfigure(settings.editorMinimapEnabled ? minimap(label) : []) })
  }, [map, label, settings.editorMinimapEnabled])
  useEffect(() => {
    const view = editor.current
    if (!view) return
    const font = settings.editorFontFamily
    view.dom.style.fontSize = settings.editorFontSize + 'px'
    view.dom.style.fontWeight = String(settings.editorFontWeight)
    view.scrollDOM.style.fontFamily =
      font === 'terminal' ? terminalFontOf(settings).fontFamily : font === 'default' ? 'inherit' : font + ', monospace'
    view.scrollDOM.style.lineHeight = String(settings.editorLineHeight)
    view.scrollDOM.style.fontVariantLigatures = settings.editorLigatures ? 'normal' : 'none'
    view.dispatch({ effects: wrap.reconfigure(p.rich || settings.editorWordWrap ? EditorView.lineWrapping : []) })
    view.requestMeasure()
  }, [settings, wrap, p.rich])
  // The formatted result is applied only to an editor that still holds the original text. Keeps the undo history and the cursor's line.
  useLayoutEffect(() => {
    const view = editor.current
    if (!view) return
    if (p.beforeFormat !== undefined) {
      if (view.state.sliceDoc() !== p.beforeFormat) return
      const pos = view.state.selection.main.head
      const old = view.state.doc.lineAt(pos)
      const doc = view.state.toText(p.text)
      const line = doc.line(Math.min(doc.lines, old.number))
      view.dispatch({
        annotations: isolateHistory.of('full'),
        changes: { from: 0, to: view.state.doc.length, insert: doc },
        selection: { anchor: Math.min(line.to, line.from + pos - old.from) },
      })
      return
    }
    if (!p.text.endsWith('\n')) return
    const current = view.state.sliceDoc()
    if (p.text === current + '\n' || p.text === current + '\r\n') {
      view.dispatch({
        annotations: isolateHistory.of('full'),
        changes: { from: view.state.doc.length, insert: p.text.slice(current.length) },
      })
    }
  }, [p.text, p.beforeFormat])
  const { at } = p
  useEffect(() => {
    const view = editor.current
    if (!view || !at) return
    const { from, to } = view.state.doc.line(Math.min(at.line, view.state.doc.lines))
    const anchor = Math.min(to, from + (at.column ?? 1) - 1)
    view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) })
    view.focus()
  }, [at])
  return <div ref={host} data-editor-theme={editorTheme} className="mono code-editor" />
}
