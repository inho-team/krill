import ssh2 from 'ssh2'
const { Client, Server, utils } = ssh2
const hostKey = utils.generateKeyPairSync('ed25519')
const server = new Server({ hostKeys: [hostKey.private] }, (c) => {
  c.on('authentication', (ctx) => (ctx.method === 'password' ? ctx.accept() : ctx.reject(['password'])))
  c.on('ready', () => c.on('session', (a) => { const s = a(); s.on('pty', (x) => x?.()); s.on('shell', (x) => { const st = x(); st.write('bundled-ok'); }) }))
  c.on('error', () => {})
})
server.listen(0, '127.0.0.1', () => {
  const c = new Client()
  c.on('ready', () => c.shell((e, s) => s.on('data', (d) => { console.log(String(d)); process.exit(0) })))
  c.on('error', (e) => { console.log('ERR', e.message); process.exit(1) })
  c.connect({ host: '127.0.0.1', port: server.address().port, username: 'u', password: 'p' })
})
