import type { Root } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { cjkFriendlyExtension } from 'micromark-extension-cjk-friendly'
import { gfm } from 'micromark-extension-gfm'

/** 답의 마크다운. 한글이 바로 붙은 굵은 글도 읽는다(웹과 같은 확장). */
export const parseMarkdown = (text: string): Root =>
  fromMarkdown(text, { extensions: [gfm(), cjkFriendlyExtension()], mdastExtensions: [gfmFromMarkdown()] })

/** 답 안의 링크 가운데 폰에서 열어도 되는 것. 파일 경로나 앱 주소는 열지 않는다. */
export const canOpen = (url: string) => /^(https?|mailto):/i.test(url)
