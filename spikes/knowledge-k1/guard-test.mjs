import http from 'node:http';import {get,isPublic} from './guard.mjs'
let hits=0
const inner=http.createServer((q,r)=>{hits++;r.end('SECRET')}).listen(0,'127.0.0.1');await new Promise(r=>inner.once('listening',r));const ip=inner.address().port
const T={'/go-local':`http://127.0.0.1:${ip}/`,'/go-name':`http://inner.test:${ip}/`,'/go-file':'file:///etc/hosts','/go-meta':'http://169.254.169.254/latest/','/loop':'/loop','/ok2':'/ok'}
// ::1 plays the 'public server'. ::1 counts as public only in this test
const pub=http.createServer((q,r)=>{if(T[q.url]){r.writeHead(302,{location:T[q.url]});return r.end()}if(q.url==='/big'){r.write(Buffer.alloc(2e6));return r.end()}if(q.url==='/slow')return;r.end('OK')}).listen(0,'::1');await new Promise(r=>pub.once('listening',r));const pp=pub.address().port
let n=0;const names={'pub.test':()=>[{address:'::1',family:6}],'inner.test':()=>[{address:'127.0.0.1',family:4}],'rebind.test':()=>n++===0?[{address:'::1',family:6}]:[{address:'127.0.0.1',family:4}],'mixed.test':()=>[{address:'::1',family:6},{address:'127.0.0.1',family:4}]}
const o={resolve:async h=>names[h](),allow:a=>a==='::1'||isPublic(a),ports:null,ms:1500}
const t=async(l,u,oo=o)=>{let r;try{const x=await get(u,oo);r='received '+x.body}catch(e){r='blocked '+(e.cause?.message??e.message)}console.log(l.padEnd(34),r)}
const P=`http://pub.test:${pp}`
await t('public address',P+'/ok');await t('public→public redirect',P+'/ok2');await t('redirect: 127.0.0.1',P+'/go-local');await t('redirect: name resolving to internal',P+'/go-name');await t('redirect: file:',P+'/go-file');await t('redirect: 169.254.169.254',P+'/go-meta');await t('endless redirects',P+'/loop');await t('name is an internal address',`http://inner.test:${ip}/`);await t('name mixing public and internal',`http://mixed.test:${ip}/`)
await t('DNS change, 1st (public)',`http://rebind.test:${pp}/ok`);await t('DNS change, 2nd (internal)',`http://rebind.test:${ip}/`);await t('2MB response',P+'/big');await t('no response',P+'/slow')
const d={ms:1500,ports:null};for(const u of [`http://localhost:${ip}/`,`http://2130706433:${ip}/`,`http://0x7f.1:${ip}/`,`http://0177.0.0.1:${ip}/`,`http://[::ffff:127.0.0.1]:${ip}/`,`http://[::]:${ip}/`,`http://0:${ip}/`,'http://100.100.100.100/','http://[fd00::1]/','http://[fe80::1]/','http://[64:ff9b::7f00:1]/','http://user:pw@example.com/'])await t(u.replace(ip,'P'),u,d)
await t('real https',"https://www.sqlite.org/robots.txt",{})
console.log('requests the internal server received',hits);process.exit()
