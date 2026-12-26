import {DatabaseSync} from 'node:sqlite';import {Worker,isMainThread,parentPort} from 'node:worker_threads';import fs from 'node:fs'
const runs=s=>s.normalize('NFC').toLowerCase().replace(/([가-힣])\n(?=[가-힣])/g,'$1').match(/[가-힣]+|[\p{L}\p{N}]+/gu)??[]
const grams=r=>!/[가-힣]/.test(r)||r.length===1?[r]:Array.from({length:r.length-1},(_,i)=>r.slice(i,i+2))
const F='q2.db'
if(!isMainThread){const db=new DatabaseSync(F);const st=db.prepare('SELECT rowid id FROM f WHERE f MATCH ? ORDER BY rank LIMIT 12');parentPort.on('message',e=>parentPort.postMessage(st.all(e).length))}
else{fs.copyFileSync('fts-bigram.db',F);const db=new DatabaseSync(F);const N=db.prepare('SELECT count(*) n FROM chunks').get().n
db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.v USING fts5vocab('main','f','row')")
const df=db.prepare('SELECT doc FROM temp.v WHERE term=?');const all=db.prepare('SELECT text FROM chunks WHERE id=?')
let z=7;const rnd=n=>(z=(z*48271)%2147483647)%n;const J=/(으로|에서|에게|까지|부터|처럼|이다|했다|한다|하는|하고|은|는|이|가|을|를|의|에|로|와|과|도|만)$/
const qs=[];while(qs.length<150){const id=rnd(N)+1;const w=[...new Set((all.get(id).text.match(/[가-힣]{3,7}/g)??[]).map(x=>x.replace(J,'')).filter(x=>x.length>=2))];if(w.length<15)continue;const s=[];while(s.length<5){const x=w[rnd(w.length)];if(!s.includes(x))s.push(x)}qs.push({id,q:s.map((x,i)=>x+['은','에서','을','으로','의'][i]).join(' ')+' 어떻게 되나요'})}
const st=db.prepare('SELECT rowid id FROM f WHERE f MATCH ? ORDER BY rank LIMIT 12');const exprs=[]
for(const [name,cut] of [['all letter pairs',1],['without those above 10% of passages',.1],['without those above 5%',.05],['without those above 2%',.02]]){const ts=[];let hit=0
 for(const k of qs){const s=performance.now();let g=[...new Set(runs(k.q).flatMap(grams))].map(x=>[x,df.get(x)?.doc??0]).filter(x=>x[1]);const r=g.filter(x=>x[1]<=N*cut);g=(r.length>=3?r:g.sort((a,b)=>a[1]-b[1]).slice(0,3));const e=g.map(x=>`"${x[0]}"`).join(' OR ');if(cut===1)exprs.push(e);const o=st.all(e);ts.push(performance.now()-s);if(o.some(x=>x.id===k.id))hit++}
 ts.sort((a,b)=>a-b);console.log(name,`found ${hit}/150 p50 ${ts[75].toFixed(1)} p95 ${ts[142].toFixed(1)} max ${ts[149].toFixed(1)}ms`)}
console.log('in the corpus',['api','nato','dna','구조'].map(w=>w+':'+(df.get(w)?.doc??0)).join(' '))
// Deleting, rebuilding
const sig=()=>exprs.slice(0,40).map(e=>st.all(e).map(x=>x.id).join()).join('|');const before=sig();const toks=s=>runs(s).flatMap(grams).join(' ')
let t=performance.now();const ids=db.prepare('SELECT id,source,text FROM chunks WHERE source=3').all();db.exec('BEGIN');for(const x of ids)db.prepare('DELETE FROM f WHERE rowid=?').run(x.id);db.exec('COMMIT');console.log('deleted one source',ids.length+' passages',Math.round(performance.now()-t)+'ms','results left',exprs.flatMap(e=>st.all(e)).filter(x=>ids.some(i=>i.id===x.id)).length)
t=performance.now();db.exec("BEGIN;DROP TABLE temp.v;DROP TABLE f;CREATE VIRTUAL TABLE f USING fts5(text,content='',contentless_delete=1)");const ins=db.prepare('INSERT INTO f(rowid,text) VALUES(?,?)');for(const x of db.prepare('SELECT id,text FROM chunks').all())ins.run(x.id,toks(x.text));db.exec('COMMIT');const mid=Math.round(performance.now()-t);console.log('rebuilt everything',mid+'ms')
const st2=db.prepare('SELECT rowid id FROM f WHERE f MATCH ? ORDER BY rank LIMIT 12');const after=exprs.slice(0,40).map(e=>st2.all(e).map(x=>x.id).join()).join('|');console.log('same results after rebuilding',after===before)
// Main thread stalls: same thread and worker thread
const lag=async f=>{let max=0,last=performance.now();const i=setInterval(()=>{const n=performance.now();max=Math.max(max,n-last-5);last=n},5);await f();clearInterval(i);return max.toFixed(0)+'ms'}
const some=exprs.slice(0,60);console.log('longest main stall, same thread',await lag(async()=>{for(const e of some){st2.all(e);await new Promise(r=>setTimeout(r,1))}}))
const r0=process.memoryUsage().rss;const w=new Worker(new URL(import.meta.url));const ask=e=>new Promise(r=>{w.once('message',r);w.postMessage(e)});await ask(some[0]);console.log('longest main stall, worker thread',await lag(async()=>{for(const e of some)await ask(e)}),'thread memory +'+Math.round((process.memoryUsage().rss-r0)/1048576)+'MB');w.terminate()}
