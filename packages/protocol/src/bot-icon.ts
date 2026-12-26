// Each palette lists the light side, the middle tone and the shade, in this order.
const hair = [
  '62647a 2c3047 151628',
  '97644a 603a2a 311b1d',
  'ffdf96 e49b4e 994834',
  'ffac78 cc5440 732332',
  '9582ca 59477d 302347',
  '5d839e 284266 171931',
  'c18a70 794730 47242a',
  'fff9df ddc3b2 956e68',
  '696062 382729 1e1420',
  '8bcfbc 397978 1e3848',
]
const skin = [
  'fff1db ffd0b0 ce8273',
  'ffdeba f2ae86 b46254',
  'eda779 b56848 733537',
  'ffeada ffc9ad d88474',
  'd89062 914932 542536',
  'fff4da ffd7ac d68667',
]
const outfits = [
  '717998 363e60 171e38',
  'ff997d e84e39 942339',
  'b6dec2 739983 354e52',
  'ffe595 f9ad31 b85c23',
  '89c6ff 497de4 2e387f',
  'fffdf1 eedccb a78076',
  'fda2be dd557d 902959',
  '62dacb 228d90 124559',
  'cab5ff 9575d6 533986',
  '93a6af 42586a 20243a',
]
const backdrops = [
  'ffeed3 ffd690',
  'ddf5f3 9dd7d7',
  'ffebe9 f7b5ae',
  'e3ecff aebee9',
  'fff0c8 f3c791',
  'efe7ff c5b1ee',
  'e4f4cd accf9e',
  'ffdee6 edacc3',
  'dceffe 93c8ee',
  'efe7dc cac1b8',
]
export const BOT_ICON_COUNT = 100

function gradient(id: string, colors: string, center = '32%', radius = '76%') {
  const stops = colors.split(' ')
  return `<radialGradient id="${id}" cx="32%" cy="${center}" r="${radius}">${stops.map((c, i) => `<stop offset="${i === 0 ? 0 : i === stops.length - 1 ? 1 : 0.62}" stop-color="#${c}"/>`).join('')}</radialGradient>`
}
const fill = (key: string) => (key.startsWith('#') ? key : `url(#${key})`)
const oval = (x: number, y: number, w: number, h: number, key: string, opacity = 1) =>
  `<ellipse cx="${x}" cy="${y}" rx="${w}" ry="${h}" fill="${fill(key)}" opacity="${opacity}"/>`
const path = (d: string, key: string, opacity = 1) => `<path d="${d}" fill="${fill(key)}" opacity="${opacity}"/>`
const line = (d: string, key: string, width: number, opacity = 1) =>
  `<path d="${d}" fill="none" stroke="${fill(key)}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}"/>`
const pair = (draw: (x: number) => string) => draw(45) + draw(83)

function fringe(style: number) {
  switch (style) {
    case 0:
      return (
        path('M18 61Q9 18 53 14C49 37 33 40 28 65Q23 76 18 61', 'hair') +
        path('M41 28C43 -3 105 4 109 42Q113 78 103 66Q98 48 94 45C84 53 61 32 41 28', 'hair') +
        path('M40 25C53 1 93 12 98 41C81 47 59 26 40 29', 'hair')
      )
    case 1:
      return path(
        'M18 59C5 4 91 -11 109 38Q115 65 103 69L96 46Q93 54 84 51L80 37L77 51Q62 55 48 51L44 39L42 51L30 51Q25 72 18 59',
        'hair',
      )
    case 2:
      return [
        [29, 41],
        [40, 30],
        [53, 23],
        [68, 24],
        [82, 24],
        [95, 34],
        [103, 48],
        [60, 33],
        [38, 41],
        [82, 37],
      ]
        .map(([x, y]) => oval(x!, y!, 14, 14, 'hair'))
        .join('')
    case 3:
      return (
        path('M17 66C2 7 53 3 64 14C48 16 54 46 26 55L24 67Z', 'hair') +
        path('M60 15C85 -1 121 23 106 68Q101 70 98 53C77 51 64 36 60 15', 'hair')
      )
    case 4:
      return path(
        'M14 55C0 19 37 21 33 7L47 13Q64 2 83 11Q99 9 109 32L102 29Q119 39 105 66L98 43Q94 52 84 51L87 38Q66 55 51 50L57 40Q42 51 31 49L24 65Z',
        'hair',
      )
    case 5:
      return (
        path('M19 65C5 16 69 2 90 17C115 32 112 57 104 67L96 42Q74 46 61 27Q50 50 25 54Z', 'hair') +
        oval(63, 18, 20, 14, 'hair')
      )
    case 6:
      return (
        path('M18 67Q8 29 42 16Q85 -3 107 41Q110 64 103 67L98 37Q72 52 56 45L60 37Q41 52 28 49L24 66Z', 'hair') +
        path('M25 40Q24 19 59 13L84 14Q66 47 25 45', 'hair')
      )
    default:
      return path('M18 65Q7 22 54 18Q121 9 107 66L98 43Q86 54 73 44Q51 53 28 44L24 66Z', 'hair')
  }
}

function hat(style: number) {
  if (style === 8)
    return (
      path('M14 43C15 -8 111 -10 114 43Z', 'cap') +
      Array.from({ length: 9 }, (_, i) =>
        line(`M${24 + i * 10} 37Q${26 + i * 9.5} 17 ${47 + i * 4} 9`, '#ffffff', 2, 0.16),
      ).join('') +
      path('M12 45Q8 32 20 30Q64 19 109 31Q119 34 115 49Q113 52 107 50Q68 39 18 51Q13 51 12 45', 'cap') +
      path('M83 30L96 32L94 45L81 43Z', '#fff4dd') +
      line('M86 38L89 35L91 39', '#453642', 1.8)
    )
  if (style === 9)
    return (
      oval(65, 9, 6, 4, 'cap') +
      path('M14 46Q14 9 62 9Q105 8 112 41L30 53Z', 'cap') +
      path('M36 43C63 30 110 34 122 43Q126 50 115 51Q78 45 36 48Z', 'cap') +
      path('M68 15L71 21L78 22L73 27L74 33L68 30L62 33L63 26L59 22L65 21Z', '#fff6df')
    )
  return ''
}

function expression(mood: number) {
  const glasses = mood === 1 || mood === 6
  const brows = pair((x) => line(`M${x - 4} 63q4 -2 8 -1`, '#593328', 2.3, 0.76))
  const eyes = pair((x) =>
    mood === 2 || (mood === 7 && x === 83)
      ? line(`M${x - 3.6} 74q3.6 -5 7.2 0`, '#422728', 2.6)
      : oval(x, 73, 3.45, 4.6, 'eye') + oval(x - 1, 71, 0.85, 1, '#fff', 0.65),
  )
  const frames = glasses
    ? pair(
        (x) =>
          line(`M${x - 13} 73a13 13 0 1 0 26 0a13 13 0 1 0 -26 0`, '#422e2c', 2.25) +
          line(`M${x - 9} 70q1 -4 5 -5`, '#fff', 1.6, 0.8),
      ) + line('M58 72Q64 69 70 72M32 71L25 68M96 71L104 68', '#422e2c', 2.25)
    : ''
  const mouth =
    mood === 3
      ? oval(64, 86, 1.7, 2.1, '#a35748')
      : mood === 2 || mood === 9
        ? path('M59 84Q64 85 69 84Q69 90 64 90Q59 90 59 84', '#8f4242') + oval(64, 88, 3, 1.5, '#fc9483')
        : mood === 5 || mood === 0
          ? ''
          : line('M60 85Q64 88 68 85', '#b55c51', 1.65)
  return brows + eyes + frames + oval(64, 79, 5, 2.3, 'pink') + oval(64, 77.7, 3.9, 2.5, 'nose') + mouth
}

function clothes(style: number) {
  const jacket = style % 3 === 0
  const hood = style % 3 === 1
  const legs = path('M36 153H92L90 193Q78 197 66 193L64 166L62 193Q50 197 38 193Z', 'pants')
  const side =
    oval(31, 150, 8, 10, 'skin') +
    oval(36, 148, 3.8, 5, 'skin') +
    path('M49 105Q32 107 22 143Q28 150 40 148L52 116Z', 'coat') +
    path('M23 139L40 144L38 151Q26 151 20 145Z', 'coat') +
    path('M38 190Q29 195 31 201Q42 205 61 202L61 191Z', 'cap') +
    path('M31 198Q43 200 61 198L62 203Q47 206 31 203Z', 'cream') +
    line('M42 193L49 194M39 195L46 196', '#fffbee', 1.4)
  const body = path('M46 106Q64 98 82 106Q95 119 93 158Q63 162 35 158Q33 117 46 106', 'coat')
  const collar = jacket
    ? path('M54 103H74L77 158H51Z', 'cream') +
      path(
        'M54 102L55 160Q41 163 34 158L39 118Q40 105 54 102M74 102L73 160Q87 163 94 158L89 118Q88 105 74 102',
        'coat',
      ) +
      path('M54 103L44 108L40 125L54 116ZM74 103L84 108L88 125L74 116Z', 'coat') +
      line('M46 135L50 135M46 144L50 144', '#fff5da', 2)
    : hood
      ? oval(64, 109, 25, 10, 'coat') +
        line('M58 114L57 131M70 114L71 128', '#fff8ea', 2.1) +
        path('M50 136H78L84 149Q64 154 44 149Z', 'coat')
      : path('M49 104L54 118L64 111L74 118L79 104Z', 'cream') +
        oval(64, 124, 2, 2, 'cream') +
        oval(64, 134, 2, 2, 'cream')
  const straps =
    style % 4 === 3
      ? line('M44 106Q38 121 39 142M84 106Q90 121 89 142', '#344653', 6) + line('M37 135H41M87 135H91', '#ddb679', 2)
      : ''
  return (
    legs +
    side +
    `<g transform="translate(128 0) scale(-1 1)">${side}</g>` +
    body +
    collar +
    straps +
    oval(64, 100, 10, 9, 'skin')
  )
}

// The full body and the profile use the same character. Only the visible area changes.
export function botIcon(id: number, view: 'face' | 'full' = 'face') {
  const style = id % 10
  const row = Math.floor(id / 10) % 10
  const batch = Math.floor(id / BOT_ICON_COUNT)
  const mood = (row + style * 3) % 10
  const color = (style * 7 + row * 3 + batch) % 10
  const background = backdrops[(style * 3 + row + Math.floor(batch / 10)) % 10]!
  const defs =
    gradient('bg', background) +
    gradient('hair', hair[(style + row * 3) % 10]!, '14%', '93%') +
    gradient('skin', skin[(row + style * 2) % 6]!, '42%', '75%') +
    gradient('cap', outfits[(color + 3) % 10]!, '15%', '90%') +
    gradient('coat', outfits[color]!, '21%', '85%') +
    gradient('eye', '544038 33201b 251311') +
    gradient('cream', 'fffdf5 f6ead9 ddc4ac') +
    gradient('pants', row % 2 ? '555772 34354a 242438' : 'f9efdd e5d2b8 b19578') +
    gradient('nose', 'ffc4a0 f99679 e67761') +
    '<radialGradient id="pink"><stop stop-color="#f7775b" stop-opacity=".53" offset="0"/><stop stop-color="#fc6857" stop-opacity="0" offset="1"/></radialGradient>'
  const back =
    style === 1 || style === 3
      ? path('M13 48Q12 9 67 12Q117 10 115 61L116 90Q111 110 64 105Q17 110 12 90Z', 'hair')
      : oval(64, 53, 50, 44, 'hair')
  const ears = [22, 106].map((x) => oval(x, 76, 10, 10, 'skin') + oval(x, 76, 8, 8, 'pink')).join('')
  const head = path('M21 62C21 27 43 22 64 22S107 28 107 62C107 93 92 103 64 103S21 93 21 62', 'skin')
  const cheeks = [36, 92].map((x) => oval(x, 81, 14, 12, 'pink')).join('')
  const tilt = [-5, 3, 0, 6, -3][(row + style) % 5]
  const turn = (((row * 2 + style) % 3) - 1) * 7
  const bangs =
    style === 7
      ? path(
          'M14 64C6 24 38 5 66 10Q110 8 115 56L106 76Q102 69 98 58Q91 62 87 59C73 52 72 46 65 35Q64 49 72 60Q51 64 39 43Q37 55 40 60Q32 60 27 55L23 71Z',
          'hair',
        ) +
        path('M34 28Q52 4 77 13Q61 21 72 60Q43 56 34 28', 'hair') +
        path('M66 22Q82 2 105 35Q113 46 101 62Q78 58 66 22', 'hair') +
        path('M61 13Q55 2 49 6Q57 9 61 13', 'hair')
      : `<g transform="translate(-5 -1) scale(1.08 1.1)">${fringe(style)}</g>`
  const figure = `<g id="character">${clothes(row + style)}<g transform="rotate(${tilt} 64 78)">${back}${ears}${head}<g transform="translate(${turn} 0)">${cheeks}${expression(mood)}</g>${bangs}${hat(style)}</g></g>`
  const face = view === 'face'
  const box = face ? '4 0 120 120' : '0 0 128 212'
  const scene = face
    ? `<g clip-path="url(#frame)">${oval(64, 60, 60, 60, 'bg')}${figure}</g>`
    : oval(64, 204, 47, 3, '#744225', 0.12) + figure
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="128" height="${face ? 128 : 212}"><defs>${defs}<clipPath id="frame"><circle cx="64" cy="60" r="60"/></clipPath></defs>${scene}</svg>`
}
