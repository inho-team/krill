/** 연결할 서버와 일회용 코드. */
export type PairTarget = { origin: string; code: string }
export type PairProblem = 'not_pair_link' | 'needs_https' | 'bad_code'

/** 혼동 글자(0·1·O·I)가 없는 대문자·숫자 8자. 서버의 ClaimRequest와 같다. */
const CODE = /^[A-HJ-NP-Z2-9]{8}$/

export type ParseOptions = {
  /** 개발용 빌드에서만 http를 허용한다(에뮬레이터). */
  allowHttp?: boolean
}

function address(text: string): URL | undefined {
  // URL은 한글 주소를 xn--로 바꿔 받아들인다. 한글 자판으로 잘못 친 주소나 비슷하게 생긴 주소이니 막는다.
  if (/[^\x21-\x7e]/.test(text)) return undefined
  try {
    const url = new URL(text)
    return url.hostname && !url.username && !url.password ? url : undefined
  } catch {
    return undefined
  }
}

function origin(url: URL, opts: ParseOptions): string | PairProblem {
  if (url.protocol === 'https:' || (url.protocol === 'http:' && opts.allowHttp)) return `${url.protocol}//${url.host}`
  return url.protocol === 'http:' ? 'needs_https' : 'not_pair_link'
}

const problem = (v: string): v is PairProblem => !v.includes('://')

/** 데스크톱이 보여 주는 QR(`https://<주소>/pair?code=<코드>`)을 읽는다. */
export function readPairLink(text: string, opts: ParseOptions = {}): PairTarget | PairProblem {
  const url = address(text.trim())
  if (!url || url.pathname !== '/pair') return 'not_pair_link'
  const at = origin(url, opts)
  if (problem(at)) return at
  const code = url.searchParams.get('code') ?? ''
  return CODE.test(code) ? { origin: at, code } : 'bad_code'
}

/** 손으로 적은 주소와 코드. 주소에는 https://를 빼고 적어도 된다. */
export function readTyped(host: string, code: string, opts: ParseOptions = {}): PairTarget | PairProblem {
  const text = host.trim()
  const url = address(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  if (!text || !url || !['/', '/pair'].includes(url.pathname)) return 'not_pair_link'
  const at = origin(url, opts)
  if (problem(at)) return at
  const clean = code.replace(/[\s-]/g, '').toUpperCase()
  return CODE.test(clean) ? { origin: at, code: clean } : 'bad_code'
}
