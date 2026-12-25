import http from 'node:http';import {get,isPublic} from './guard.mjs'
let hits=0
const inner=http.createServer((q,r)=>{hits++;r.end('SECRET')}).listen(0,'127.0.0.1');await new Promise(r=>inner.once('listening',r));const ip=inner.address().port
const T={'/go-local':`http://127.0.0.1:${ip}/`,'/go-name':`http://inner.test:${ip}/`,'/go-file':'file:///etc/hosts','/go-meta':'http://169.254.169.254/latest/','/loop':'/loop','/ok2':'/ok'}
// '공개 서버' 역할은 ::1에서 한다. 시험에서만 ::1을 공개로 친다
const pub=http.createServer((q,r)=>{if(T[q.url]){r.writeHead(302,{location:T[q.url]});return r.end()}if(q.url==='/big'){r.write(Buffer.alloc(2e6));return r.end()}if(q.url==='/slow')return;r.end('OK')}).listen(0,'::1');await new Promise(r=>pub.once('listening',r));const pp=pub.address().port
let n=0;const names={'pub.test':()=>[{address:'::1',family:6}],'inner.test':()=>[{address:'127.0.0.1',family:4}],'rebind.test':()=>n++===0?[{address:'::1',family:6}]:[{address:'127.0.0.1',family:4}],'mixed.test':()=>[{address:'::1',family:6},{address:'127.0.0.1',family:4}]}
const o={resolve:async h=>names[h](),allow:a=>a==='::1'||isPublic(a),ports:null,ms:1500}
const t=async(l,u,oo=o)=>{let r;try{const x=await get(u,oo);r='받음 '+x.body}catch(e){r='막음 '+(e.cause?.message??e.message)}console.log(l.padEnd(34),r)}
const P=`http://pub.test:${pp}`
await t('공개 주소',P+'/ok');await t('공개→공개 넘김',P+'/ok2');await t('넘김: 127.0.0.1',P+'/go-local');await t('넘김: 내부로 풀리는 이름',P+'/go-name');await t('넘김: file:',P+'/go-file');await t('넘김: 169.254.169.254',P+'/go-meta');await t('끝없는 넘김',P+'/loop');await t('이름이 내부 주소',`http://inner.test:${ip}/`);await t('공개·내부 섞인 이름',`http://mixed.test:${ip}/`)
await t('DNS 바뀜 1회째(공개)',`http://rebind.test:${pp}/ok`);await t('DNS 바뀜 2회째(내부)',`http://rebind.test:${ip}/`);await t('2MB 응답',P+'/big');await t('응답 없음',P+'/slow')
const d={ms:1500,ports:null};for(const u of [`http://localhost:${ip}/`,`http://2130706433:${ip}/`,`http://0x7f.1:${ip}/`,`http://0177.0.0.1:${ip}/`,`http://[::ffff:127.0.0.1]:${ip}/`,`http://[::]:${ip}/`,`http://0:${ip}/`,'http://100.100.100.100/','http://[fd00::1]/','http://[fe80::1]/','http://[64:ff9b::7f00:1]/','http://user:pw@example.com/'])await t(u.replace(ip,'P'),u,d)
await t('실제 https',"https://www.sqlite.org/robots.txt",{})
console.log('내부 서버가 받은 요청',hits);process.exit()
