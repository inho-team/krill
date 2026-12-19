// 제어 문자와 글자 방향을 바꾸는 문자. 화면을 지우거나 글자 순서를 속일 수 있다.
const UNSAFE = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu

/** 여러 줄 글의 한 줄. */
export const noControl = (s: string) => s.replace(UNSAFE, '')

/** 한 줄 값. 다른 줄이나 칸(공백 둘)을 흉내 내지 못하게 공백을 접는다. */
export const flat = (s: string) => s.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim()
