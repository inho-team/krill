// The counterpart of throwaway test E1 (in place of the Pitter server). Starts the engine as a child, attaches and measures the following.
//   1) whether a wrong token is refused  2) ping latency  3) whether events come in number order
//   4) whether it continues by number after disconnecting and reattaching  5) whether it can tell that the engine died and came back
import { spawn, execFileSync } from 'node:child_process'
import { connect } from 'node:net'
import { randomBytes } from 'node:crypto'
import { statSync } from 'node:fs'

const BIN = new URL('./target/release/trading-probe', import.meta.url).pathname
const PORT = Number(process.env.PROBE_PORT ?? 47930)
const token = randomBytes(16).toString('hex')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function startEngine() {
  const child = spawn(BIN, ['serve', '--port', String(PORT), '--every-ms', '5'], {
    env: { ...process.env, PROBE_TOKEN: token },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  return new Promise((res, rej) => {
    child.once('error', rej)
    child.stdout.once('data', () => res(child))
  })
}

/** Line-delimited JSON connection. Passes what it receives to onMsg. */
function open(tok, onMsg) {
  return new Promise((res, rej) => {
    const s = connect(PORT, '127.0.0.1')
    let buf = ''
    s.setNoDelay(true)
    s.on('error', rej)
    s.on('connect', () => {
      s.write(JSON.stringify({ type: 'hello', token: tok }) + '\n')
      res(s)
    })
    s.on('data', (d) => {
      buf += d
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        onMsg(JSON.parse(buf.slice(0, i)))
        buf = buf.slice(i + 1)
      }
    })
  })
}

const out = {}
out.binaryBytes = statSync(BIN).size

// Start time of a command that runs once and ends
{
  const t = []
  for (let i = 0; i < 20; i++) {
    const t0 = performance.now()
    execFileSync(BIN, ['once'])
    t.push(performance.now() - t0)
  }
  t.sort((a, b) => a - b)
  out.onceMs = { median: +t[10].toFixed(2), max: +t[19].toFixed(2) }
}

let engine = await startEngine()

// 1) Wrong token
{
  const got = []
  const s = await open('wrong', (m) => got.push(m))
  await new Promise((r) => s.on('close', r))
  out.wrongToken = got
}

// 2) ping latency, 3) order
const seqs = []
const lag = []
let pongs = new Map()
const onMsg = (m) => {
  if (m.type === 'candle') {
    seqs.push(m.seq)
    lag.push(Date.now() - m.sentMs)
  } else if (m.type === 'pong') pongs.get(m.reqId)?.()
  else if (m.type !== 'hello') (out.other ??= []).push(m)
}
let s = await open(token, onMsg)
{
  const t = []
  for (let i = 1; i <= 200; i++) {
    const t0 = performance.now()
    await new Promise((r) => {
      pongs.set(i, r)
      s.write(JSON.stringify({ type: 'ping', reqId: i }) + '\n')
    })
    t.push(performance.now() - t0)
  }
  t.sort((a, b) => a - b)
  out.pingMs = { median: +t[100].toFixed(3), p99: +t[197].toFixed(3) }
}
s.write(JSON.stringify({ type: 'subscribe', after: 0 }) + '\n')
await sleep(1000)

// 4) Disconnect and after 0.5 seconds continue from the last number
s.destroy()
const last = seqs.at(-1)
await sleep(500)
s = await open(token, onMsg)
s.write(JSON.stringify({ type: 'subscribe', after: last }) + '\n')
await sleep(1000)
s.write(JSON.stringify({ type: 'nope' }) + '\n')
await sleep(100)
{
  let missing = 0
  let dup = 0
  for (let i = 1; i < seqs.length; i++) {
    if (seqs[i] === seqs[i - 1]) dup++
    else if (seqs[i] !== seqs[i - 1] + 1) missing += seqs[i] - seqs[i - 1] - 1
  }
  lag.sort((a, b) => a - b)
  out.stream = { received: seqs.length, first: seqs[0], last: seqs.at(-1), cutAt: last, missing, dup }
  out.eventLagMs = { median: lag[lag.length >> 1], max: lag.at(-1) }
}
out.rssKb = Number(execFileSync('ps', ['-o', 'rss=', '-p', String(engine.pid)]).toString().trim())

// 5) Whether the connection closes when the engine is stopped, and whether a restarted engine numbers from the start
const closed = new Promise((r) => s.on('close', () => r(true)))
engine.kill('SIGTERM')
out.closeSeenOnEngineExit = await Promise.race([closed, sleep(2000).then(() => false)])
engine = await startEngine()
{
  const got = []
  const s2 = await open(token, (m) => got.push(m))
  s2.write(JSON.stringify({ type: 'subscribe', after: seqs.at(-1) }) + '\n')
  await sleep(300)
  out.afterRestart = { types: [...new Set(got.map((m) => m.type))], firstSeq: got.find((m) => m.type === 'candle')?.seq }
  s2.destroy()
}
engine.kill('SIGTERM')
console.log(JSON.stringify(out, null, 2))
