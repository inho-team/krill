import {DatabaseSync} from 'node:sqlite'
const C=/[\u3400-\u9fff\uac00-\ud7a3\u3040-\u30ff]/;const runs=s=>s.normalize('NFC').toLowerCase().match(/[\u3400-\u9fff\uac00-\ud7a3\u3040-\u30ff]+|[\p{L}\p{N}]+/gu)??[]
const grams=r=>!C.test(r)||r.length===1?[r]:Array.from({length:r.length-1},(_,i)=>r.slice(i,i+2));const toks=s=>runs(s).flatMap(grams).join(' ')
const src=new DatabaseSync('fts-bigram.db',{readOnly:true}).prepare('SELECT id,text FROM chunks WHERE id<=2000').all()
const make=()=>{const d=new DatabaseSync(':memory:');d.exec("CREATE VIRTUAL TABLE f USING fts5(text,content='',contentless_delete=1);BEGIN");const i=d.prepare('INSERT INTO f(rowid,text) VALUES(?,?)');for(const x of src)i.run(x.id,toks(x.text));d.exec('COMMIT');return d}
const qs=src.filter((_,i)=>i%50===0).map(x=>[...new Set(toks(x.text.slice(100,125)).split(' '))].filter(Boolean).map(g=>`"${g}"`).join(' OR ')).filter(Boolean)
const sig=(d,o)=>{const s=d.prepare(`SELECT rowid id FROM f WHERE f MATCH ? ORDER BY ${o} LIMIT 12`);return JSON.stringify(qs.map(e=>s.all(e).map(x=>x.id)))}
const a=make(),b=make();for(const o of ['rank','rank, rowid'])console.log(o,qs.length+' questions','two fresh builds are the same',sig(a,o)===sig(b,o))
const s0=sig(a,'rank, rowid');const del=a.prepare('DELETE FROM f WHERE rowid=?'),ins=a.prepare('INSERT INTO f(rowid,text) VALUES(?,?)');for(const x of src.slice(300,500))del.run(x.id);for(const x of src.slice(300,500))ins.run(x.id,toks(x.text));console.log('deleted and re-added 200 passages, same',sig(a,'rank, rowid')===s0)
