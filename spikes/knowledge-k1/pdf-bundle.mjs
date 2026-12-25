import {PDFiumLibrary} from '@hyzyla/pdfium/inline';import fs from 'node:fs';import {parentPort,workerData,isMainThread} from 'node:worker_threads'
const files=isMainThread?process.argv.slice(2):workerData;let peak=0
const l=await PDFiumLibrary.init();
for(const f of files){const t=performance.now();let r;try{const d=await l.loadDocument(new Uint8Array(fs.readFileSync(f)));let n=0,c=0;for(const p of d.pages()){c+=p.getText().length;p.close?.();n++;peak=Math.max(peak,process.memoryUsage().rss)}d.destroy();r={n,c}}catch(e){r={err:e.name+': '+e.message}}
const o=JSON.stringify({f,...r,ms:Math.round(performance.now()-t),rss:Math.round(process.memoryUsage().rss/1048576),peak:Math.round(peak/1048576)});parentPort?parentPort.postMessage(o):console.log(o)}
