import { vim, getCM } from '@replit/codemirror-vim'
import { richMarkdown } from './rich-markdown.js'
import { minimap } from './minimap.js'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { terminalFontOf } from '../settings/appearance.js'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  LanguageDescription,
  syntaxHighlighting,
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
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
import { useEffect, useRef, useState } from 'react'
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

/** 코드 편집기. 글은 처음 한 번만 받는다(바깥에서 바꾸려면 key를 바꾼다). 줄바꿈은 파일의 것을 지킨다. */
export default function CodeEditor(p: {
  rich: boolean
  path: string
  text: string
  lineBreak: '\n' | '\r\n'
  label: string
  /** 이 줄로 옮긴다. */
  at?: { line: number } | undefined
  onChange(text: string): void
  onSave(): void
}) {
  const { settings } = usePitterSettings()
  const { t } = useI18n()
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
          // 붙여넣은 글의 줄바꿈도 파일에 맞춘다.
          EditorView.clipboardInputFilter.of((pasted) => pasted.replace(/\r\n?|\n/g, lineBreak)),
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
            { key: 'Mod-s', preventDefault: true, run: () => (latest.current.onSave(), true) },
            ...searchKeymap,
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
    editor.current = view
    view.focus()
    let live = true
    // 색은 없어도 고칠 수 있다. 읽지 못하면 색 없이 둔다.
    void LanguageDescription.matchFilename(languages, path.split('/').at(-1)!)
      ?.load()
      .then(
        (support) => live && view.dispatch({ effects: language.reconfigure(support) }),
        () => undefined,
      )
    return () => {
      live = false
      view.destroy()
    }
  }, [wrap, map, bindings, markdown])
  useEffect(() => {
    const view = editor.current
    if (!view) return
    const enabled = settings.editorKeybindings === 'vim'
    view.dispatch({ effects: bindings.reconfigure(enabled ? vim({ status: true }) : []) })
    // :w는 현재 탭의 저장과 충돌 검사만 실행한다.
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
  // 저장 시 추가한 마지막 줄만 편집기에 반영한다. 저장 중 새 입력이 있으면 덮어쓰지 않는다.
  useEffect(() => {
    const view = editor.current
    if (!view || !p.text.endsWith('\n')) return
    const current = view.state.sliceDoc()
    if (p.text === current + '\n' || p.text === current + '\r\n') {
      view.dispatch({ changes: { from: view.state.doc.length, insert: p.text.slice(current.length) } })
    }
  }, [p.text])
  const { at } = p
  useEffect(() => {
    const view = editor.current
    if (!view || !at) return
    const { from } = view.state.doc.line(Math.min(at.line, view.state.doc.lines))
    view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: 'center' }) })
    view.focus()
  }, [at])
  return <div ref={host} className="mono code-editor" />
}
