// Input validation messages. The server words them in English; the Korean follows zod's Korean locale.
const UNIT: Record<string, string> = { characters: '문자', bytes: '바이트', items: '개', entries: '개' }
const FORMAT: Record<string, string> = {
  input: '입력',
  'email address': '이메일 주소',
  emoji: '이모지',
  'ISO datetime': 'ISO 날짜시간',
  'ISO date': 'ISO 날짜',
  'ISO time': 'ISO 시간',
  'ISO duration': 'ISO 기간',
  'IPv4 address': 'IPv4 주소',
  'IPv6 address': 'IPv6 주소',
  'MAC address': 'MAC 주소',
  'IPv4 range': 'IPv4 범위',
  'IPv6 range': 'IPv6 범위',
  'base64-encoded string': 'base64 인코딩 문자열',
  'base64url-encoded string': 'base64url 인코딩 문자열',
  'JSON string': 'JSON 문자열',
}
const NAMES = new Set(['URL', 'UUID', 'UUIDv4', 'UUIDv6', 'nanoid', 'GUID', 'cuid', 'cuid2', 'ULID', 'XID', 'JWT'])
const LIMIT: Record<string, string> = {
  '<=': ' 이하여야 합니다',
  '<': ' 미만이어야 합니다',
  '>=': ' 이상이어야 합니다',
  '>': ' 초과여야 합니다',
  'exactly ': '여야 합니다',
}

const RULES: [RegExp, (m: string[]) => string | undefined][] = [
  [
    /^Invalid input: expected (\w+), received (\w+)$/,
    (m) => `잘못된 입력: 예상 타입은 ${m[1]}, 받은 타입은 ${m[2]}입니다`,
  ],
  [/^Invalid input: expected ("[^"]*"|\w+)$/, (m) => `잘못된 입력: 값은 ${m[1]} 이어야 합니다`],
  [
    /^Invalid option: expected one of (.+)$/,
    (m) => `잘못된 옵션: ${m[1]!.replaceAll('"|"', '"또는 "')} 중 하나여야 합니다`,
  ],
  [
    /^Too (big|small): expected (\w+) to (?:have|be) (<=|<|>=|>|exactly )(-?[\d.]+)(?: (\w+))?$/,
    (m) => `${m[2]}이 너무 ${m[1] === 'big' ? '큽니다' : '작습니다'}: ${m[4]}${UNIT[m[5] ?? ''] ?? ''}${LIMIT[m[3]!]}`,
  ],
  [/^Invalid string: must start with "(.*)"$/, (m) => `잘못된 문자열: "${m[1]}"(으)로 시작해야 합니다`],
  [/^Invalid string: must end with "(.*)"$/, (m) => `잘못된 문자열: "${m[1]}"(으)로 끝나야 합니다`],
  [/^Invalid string: must include "(.*)"$/, (m) => `잘못된 문자열: "${m[1]}"을(를) 포함해야 합니다`],
  [/^Invalid string: must match pattern (.+)$/, (m) => `잘못된 문자열: 정규식 ${m[1]} 패턴과 일치해야 합니다`],
  [/^Invalid number: must be a multiple of (.+)$/, (m) => `잘못된 숫자: ${m[1]}의 배수여야 합니다`],
  [/^Unrecognized keys?: (.+)$/, (m) => `인식할 수 없는 키: ${m[1]}`],
  [/^Invalid key in (\w+)$/, (m) => `잘못된 키: ${m[1]}`],
  [/^Invalid value in (\w+)$/, (m) => `잘못된 값: ${m[1]}`],
  [/^Invalid discriminator value\. Expected (.+)$/, () => '잘못된 입력'],
  [/^Invalid input(?:: more than one option matched)?$/, () => '잘못된 입력'],
  [/^Invalid (.+)$/, (m) => (FORMAT[m[1]!] || NAMES.has(m[1]!) ? `잘못된 ${FORMAT[m[1]!] ?? m[1]}` : undefined)],
]

/** One validation message, or undefined when it is not one. */
export function validationInKorean(text: string): string | undefined {
  for (const [pattern, korean] of RULES) {
    const m = pattern.exec(text)
    const said = m && korean(m)
    if (said) return said
  }
  return undefined
}
