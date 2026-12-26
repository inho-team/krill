// Ported from Orca's composer editing rules. The source and license are in apps/web/NOTICE.md.
import { describe, expect, it } from 'vitest'
import {
  applyMarkdownTextEdit,
  markdownKeyEdit,
  markdownReturnEdit,
  type MarkdownKey,
} from '../src/agent/markdown-line-edits.js'

function returnResult(before: string, after: string, caret: number) {
  const edit = markdownReturnEdit(before, after, caret)
  return edit && { text: applyMarkdownTextEdit(before, edit), caret: edit.selection.end }
}

const key = (name: MarkdownKey, shift: boolean) => (marked: string) => {
  const caret = marked.indexOf('|')
  const start = caret === -1 ? marked.indexOf('«') : caret
  const end = caret === -1 ? marked.indexOf('»') - 1 : caret
  const text = marked.replace(/[|«»]/g, '')
  const edit = markdownKeyEdit(text, start, end, name, shift)
  if (!edit) {
    return null
  }
  const next = applyMarkdownTextEdit(text, edit)
  const { start: from, end: to } = edit.selection
  const marks = from === to ? ['|', ''] : ['«', '»']
  return `${next.slice(0, from)}${marks[0]}${next.slice(from, to)}${marks[1]}${next.slice(to)}`
}
const enter = key('Enter', false)
const lineBreak = key('Enter', true)
const tab = key('Tab', false)
const shiftTab = key('Tab', true)
const arrowDown = key('ArrowDown', false)
const arrowRight = key('ArrowRight', false)
const shiftArrowDown = key('ArrowDown', true)

describe('markdown line edits', () => {
  it('handles phone line breaks both before and after the cursor moves', () => {
    expect(returnResult('- a', '- a\n', 3)).toEqual({ text: '- a\n- ', caret: 6 })
    expect(returnResult('- a', '- a\n', 4)).toEqual({ text: '- a\n- ', caret: 6 })
    expect(returnResult('```\nx\n\n', '```\nx\n\n\n', 8)).toEqual({
      text: '```\nx\n```\n',
      caret: 10,
    })
    expect(returnResult('a', 'a\n', 1)).toBeNull()
    expect(returnResult('- a', '- ab', 3)).toBeNull()
    expect(returnResult('- a\n\nz', '- a\nz', 4)).toBeNull()
  })

  it('keeps indentation on Enter inside a code block', () => {
    expect(enter('\n```ts|')).toBe('\n```ts\n|')
    expect(enter('```\n  return 1|\n```')).toBe('```\n  return 1\n  |\n```')
    expect(enter('~~~~\na\n```|')).toBe('~~~~\na\n```\n|')

    expect(enter('```\na\n```|')).toBeNull()
    expect(enter('```\na\n```\nsend me|')).toBeNull()
    expect(enter('run ```ls``` now|')).toBeNull()
    expect(enter('- item|')).toBeNull()
    expect(enter('- ```js|')).toBe('- ```js\n  |')
    expect(enter('- ```js\n  x|')).toBe('- ```js\n  x\n  |')

    expect(enter('- ```js\n  x\n```\nmore code|')).toBe('- ```js\n  x\n```\nmore code\n|')
    expect(enter('- ```js\n  x\nsend me|')).toBeNull()

    expect(enter('* * *\n  ```js\ncode|')).toBe('* * *\n  ```js\ncode\n|')
    expect(enter('intro\n2. text\n   ```js\ncode|')).toBe('intro\n2. text\n   ```js\ncode\n|')
    expect(enter('intro\n\n2. text\n   ```js\nsend me|')).toBeNull()
    expect(enter('1. a\n   more\n2. ```js\n   x\nsend me|')).toBeNull()

    expect(enter('```\nx\n    ```|')).toBe('```\nx\n    ```\n    |')
    expect(enter('  ```text\n  example\n    ```\n  still inside|')).toBe(
      '  ```text\n  example\n    ```\n  still inside\n  |',
    )
    expect(enter('    ```\n    foo\n    ```\n\nSend me|')).toBeNull()
  })

  it('two blank lines close an open code block', () => {
    expect(enter('```py\nx = 1\n\n|')).toBe('```py\nx = 1\n```\n|')
    expect(enter('  ````\nx\n\n  |')).toBe('  ````\nx\n  ````\n|')
    expect(enter('```\nx\n\n|\n```')).toBe('```\nx\n\n\n|\n```')
  })

  it('continues lists and matches the indentation and numbers of nested code blocks', () => {
    expect(lineBreak('- [x] done|')).toBe('- [x] done\n- [ ] |')
    expect(lineBreak('09) a|')).toBe('09) a\n10) |')
    expect(lineBreak('1. a|\n2. b\n\n3. c')).toBe('1. a\n2. |\n3. b\n\n4. c')
    expect(lineBreak('8. h|\n9. i\n   - sub')).toBe('8. h\n9. |\n10. i\n    - sub')
    expect(lineBreak('8. h|\n9. ```\n   x\n   ```\n10. tail')).toBe('8. h\n9. |\n10. ```\n    x\n    ```\n11. tail')
    expect(lineBreak('8. h|\n9. ```\n   x\n10. tail')).toBe('8. h\n9. |\n10. ```\n    x\n11. tail')
    expect(lineBreak('8. h|\n9. ```\n   x\n\noutside')).toBe('8. h\n9. |\n10. ```\n    x\n\noutside')
    expect(lineBreak('1. a|\n2. b\n   ```\n   3. code\n   ```\n3. c')).toBe(
      '1. a\n2. |\n3. b\n   ```\n   3. code\n   ```\n4. c',
    )
    expect(lineBreak('1. a|\n  ~~~\n2. text\n  ~~~')).toBe('1. a\n2. |\n  ~~~\n2. text\n  ~~~')
    expect(lineBreak('- one\n- |')).toBe('- one\n|')
    expect(lineBreak('1. a\n   - b\n   - |\n2. c')).toBe('1. a\n   - b\n2. |\n3. c')
    expect(lineBreak('1. p\n   - a\n\n   - |')).toBe('1. p\n   - a\n\n2. |')
    expect(lineBreak('-|')).toBeNull()
    expect(lineBreak('|- one')).toBeNull()
  })

  it('Tab and Shift+Tab change the level of an item', () => {
    expect(tab('- a\n- b|\n  - c\n- d')).toBe('- a\n  - b|\n    - c\n- d')
    expect(tab('- a\n- b|\n  body\n\n  more\n- c')).toBe('- a\n  - b|\n    body\n\n    more\n- c')
    expect(tab('1. a\n2. b|\n3. c')).toBe('1. a\n   1. b|\n2. c')
    expect(tab('- a\n  - b\n- c|')).toBe('- a\n  - b\n  - c|')
    expect(shiftTab('- a\n  - b|\n    - c')).toBe('- a\n- b|\n  - c')
    expect(shiftTab('- a\n  - b|\n\t- c')).toBe('- a\n- b|\n  - c')
    expect(tab('- a\n- b|\n\t- c')).toBe('- a\n  - b|\n      - c')
    expect(shiftTab('1. p\n   1. a|\n   2. b')).toBe('1. p\n2. a|\n   1. b')
    expect(shiftTab('1. a\n   1. b|\n2. c')).toBe('1. a\n2. b|\n3. c')
    expect(shiftTab('9. parent\n   1. promote|\n   2. sibling\n      - child\n10. end')).toBe(
      '9. parent\n10. promote|\n    1. sibling\n       - child\n11. end',
    )
    expect(tab('- first|')).toBeNull()
    expect(tab('1. a\n   ```\n   8. example\n   ```\n2. b|')).toBe('1. a\n   ```\n   8. example\n   ```\n   1. b|')
    expect(shiftTab('9. p\n   1. c|\n      ```\n      x\n      ```')).toBe('9. p\n10. c|\n    ```\n    x\n    ```')
    expect(shiftTab('- a|')).toBeNull()
    expect(shiftTab('- a\n\t- - -|\n\t  child')).toBe('- a\n- - -|\n  child')
  })

  it('keeps the level of remaining siblings when an item is raised', () => {
    expect(shiftTab('- p\n  1. a|\n  2. b')).toBe('- p\n1. a|\n   1. b')
    expect(shiftTab('1. p\n   1)  a|\n   2)  b')).toBe('1. p\n1)  a|\n    1)  b')
    expect(shiftTab('  1. a|\n  2. b')).toBe('1. a|\n   1. b')
  })

  it('keeps the level of child items even with a tab after the marker', () => {
    expect(shiftTab('99. parent\n    9. promote|\n    10.\tsibling\n        - child\n100. end')).toBe(
      '99. parent\n100. promote|\n     01.\tsibling\n            - child\n101. end',
    )
    expect(shiftTab('99. parent\n    9.\tpromote|\n        - child\n    10. sib\n100. end')).toBe(
      '99. parent\n100.\tpromote|\n        - child\n        01. sib\n101. end',
    )
    expect(tab('9. a\n10.\tb|\n    c')).toBe('9. a\n   1.\tb|\n        c')
  })

  it('moves down or right from the last closing marker', () => {
    expect(arrowDown('```ts\nhello\n```|')).toBe('```ts\nhello\n```\n|')
    expect(arrowDown('```ts\nhello\n|```')).toBe('```ts\nhello\n```\n|')
    expect(arrowRight('```ts\nhello\n```|')).toBe('```ts\nhello\n```\n|')
    expect(arrowRight('```ts\nhello\n|```')).toBeNull()
    expect(arrowDown('~~~\nhi\n~~~  |')).toBe('~~~\nhi\n~~~  \n|')
    expect(arrowDown('- ```\n  x\n  ```|')).toBe('- ```\n  x\n  ```\n|')
    expect(arrowDown('```\n```|')).toBe('```\n```\n|')
    expect(shiftArrowDown('```ts\nhello\n```|')).toBeNull()
    expect(arrowDown('```ts\nhello\n```\nafter|')).toBeNull()
    expect(arrowDown('```ts\nhello\n```|\nafter')).toBeNull()
    expect(arrowDown('```ts\nhello|')).toBeNull()
    expect(arrowDown('```|')).toBeNull()
  })

  it('indents the selected code lines', () => {
    expect(tab('```\na|\n```')).toBe('```\na  |\n```')
    expect(tab('```\n«a\nb»\n```')).toBe('```\n  «a\n  b»\n```')
    expect(shiftTab('```\n  «a\n\tb»\n```')).toBe('```\n«a\nb»\n```')
    expect(tab('```\n«a\nb\n»```')).toBe('```\n  «a\n  b\n»```')
    expect(shiftTab('```\nflat|\n```')).toBeNull()

    expect(shiftTab('- ```js\n  code|')).toBeNull()
    expect(shiftTab('- ```js\n    code|')).toBe('- ```js\n  code|')
    expect(tab('«```\na»')).toBeNull()
  })
})
