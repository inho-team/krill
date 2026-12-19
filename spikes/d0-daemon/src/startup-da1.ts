const QUERY = '\x1b[c'
const REPLY = '\x1b[?61;4c'

/** 새 ConPTY는 시작할 때 단말 종류를 묻고, 답이 없으면 약 3초 동안 셸 출력을 미룬다. */
export function stripStartupDa1(output: string): { rest: string; reply?: string } {
  const at = output.indexOf(QUERY)
  if (at < 0) return { rest: output }
  return { rest: output.slice(0, at) + output.slice(at + QUERY.length), reply: REPLY }
}
