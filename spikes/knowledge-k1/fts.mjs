import {DatabaseSync} from 'node:sqlite';import fs from 'node:fs'
const mode=process.argv[2];const docs=JSON.parse(fs.readFileSync('corpus.json','utf8'));const m=()=>Math.round(process.memoryUsage().rss/1048576)
const CJK=/[\u3400-\u9fff\uac00-\ud7a3\u3040-\u30ff]/
// Runs of Hangul and Chinese characters two letters at a time, the rest as whole words. Line breaks between Hangul are joined
export const runs=s=>s.normalize('NFC').toLowerCase().replace(/([가-힣])\n(?=[가-힣])/g,'$1').match(/[\u3400-\u9fff\uac00-\ud7a3\u3040-\u30ff]+|[\p{L}\p{N}]+/gu)??[]
const grams=r=>{if(!CJK.test(r)||r.length===1)return[r];const a=[];for(let i=0;i<r.length-1;i++)a.push(r.slice(i,i+2));return a}
const toks=s=>runs(s).flatMap(grams).join(' ')
const chunks=[];for(const [d,x] of docs.entries()){let c='';for(const p of x.text.split(/\n+/)){for(let i=0;i<p.length;i+=800){const q=p.slice(i,i+800);if(c.length+q.length>800&&c){chunks.push([d,c]);c=''}c+=(c?'\n':'')+q}}if(c)chunks.push([d,c])}
const f=`fts-${mode}.db`;for(const e of ['','-wal','-shm'])fs.rmSync(f+e,{force:true})
const db=new DatabaseSync(f);db.exec('PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;CREATE TABLE chunks(id INTEGER PRIMARY KEY,source INTEGER,text TEXT)')
db.exec(mode==='trigram'?"CREATE VIRTUAL TABLE f USING fts5(t,content='chunks',content_rowid='id',tokenize='trigram')".replace('(t,','(text,'):mode==='bigram-stored'?"CREATE VIRTUAL TABLE f USING fts5(text)":"CREATE VIRTUAL TABLE f USING fts5(text,content='',contentless_delete=1)")
let t=performance.now();const a=db.prepare('INSERT INTO chunks VALUES(?,?,?)'),b=db.prepare('INSERT INTO f(rowid,text) VALUES(?,?)')
let per=[];for(let d=0;d<docs.length;d++){const s=performance.now();db.exec('BEGIN');chunks.forEach(([x,c],i)=>{if(x===d){a.run(i+1,d,c);b.run(i+1,mode==='trigram'?c:toks(c))}});db.exec('COMMIT');per.push(performance.now()-s)}
const build=performance.now()-t;db.exec('PRAGMA wal_checkpoint(TRUNCATE)');const size=fs.statSync(f).size
db.exec("INSERT INTO f(f) VALUES('optimize')");db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
const text=db.prepare('SELECT sum(length(CAST(text AS BLOB))) n FROM chunks').get().n
per.sort((x,y)=>x-y);console.log(mode,JSON.stringify({passages:chunks.length,originalMB:+(text/1048576).toFixed(1),DB_MB:+(size/1048576).toFixed(1),buildSec:+(build/1000).toFixed(2),oneSource_medianMs:Math.round(per[50]),oneSource_maxMs:Math.round(per.at(-1)),rss:m()}))
const q='"'
const phrase=w=>runs(w).map(r=>r.length===1&&CJK.test(r)?`${q}${r}${q}*`:`${q}${grams(r).join(' ')}${q}`).join(' AND ')
const find=db.prepare('SELECT rowid id FROM f WHERE f MATCH ? ORDER BY rank LIMIT ?')
const run=(name,qs,mk)=>{const ts=[];let hit=0,n=0;for(const k of qs){const e=mk(k.q);if(!e)continue;n++;let r,best=1e9;for(let i=0;i<3;i++){const s=performance.now();r=find.all(e,12);const d=performance.now()-s;if(i===0)ts.push(d)}if(k.id?r.some(x=>x.id===k.id):r.length)hit++}ts.sort((x,y)=>x-y);console.log('  ',name,JSON.stringify({questions:n,found:hit+'/'+n,p50:+ts[ts.length>>1].toFixed(1),p95:+ts[Math.floor(ts.length*.95)].toFixed(1),max:+ts.at(-1).toFixed(1)}))}
// Reproducible random numbers
let z=7;const rnd=n=>(z=(z*48271)%2147483647)%n
const J=/(으로|에서|에게|까지|부터|처럼|이다|했다|한다|하는|하고|은|는|이|가|을|를|의|에|로|와|과|도|만)$/
const pick=k=>{const o=[];while(o.length<150){const id=rnd(chunks.length)+1;const w=[...new Set((chunks[id-1][1].match(/[가-힣]{3,7}/g)??[]).map(x=>x.replace(J,'')).filter(x=>x.length>=2))];if(w.length<k*3)continue;const s=[];while(s.length<k){const x=w[rnd(w.length)];if(!s.includes(x))s.push(x)}o.push({id,q:s.join(' ')})}return o}
const wr=ws=>ws.split(' ').map(phrase)
if(mode==='trigram'){const esc=x=>x.split(' ').map(w=>`"${w}"`);run('3 words OR',pick(3),x=>esc(x).join(' OR '));run('two-letter words',['전쟁','경제','정부','대학'].map(q=>({q})),x=>`"${x}"`)}
else{
 run('1 two-letter word',['전쟁','경제','정부','대학','역사','문화','사회','기술','서울','일본'].map(q=>({q})),phrase)
 run('8 common words OR',[{q:'전쟁 경제 정부 대학 역사 문화 사회 기술'}],x=>wr(x).join(' OR '))
 const q3=pick(3),q5=pick(5);run('3 words AND',q3,x=>wr(x).join(' AND '));run('3 words OR',q3,x=>wr(x).join(' OR '))
 const q5j=q5.map(k=>({...k,q:k.q.split(' ').map((w,i)=>w+['은','에서','을','으로','의'][i]).join(' ')+' 어떻게 되나요'}))
 run('5 words with changed particles: whole words OR',q5j,x=>wr(x).join(' OR '));run('5 words with changed particles: two letters at a time OR',q5j,x=>[...new Set(runs(x).flatMap(grams))].map(g=>`"${g}"`).join(' OR '))
 run('mixed with English',[{q:'api'},{q:'nato'},{q:'dna 구조'},{q:'2차 세계대전'}],x=>wr(x).join(' AND '))}
console.log('   final rss',m())
