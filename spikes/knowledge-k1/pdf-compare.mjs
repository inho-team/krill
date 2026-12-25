import fs from 'node:fs';import path from 'node:path'
const [,,lib,file,outp]=process.argv;const buf=new Uint8Array(fs.readFileSync(file));const base=process.memoryUsage().rss
let peak=0;const samp=()=>{peak=Math.max(peak,process.memoryUsage().rss)};const t0=performance.now();let pages=[]
const join=c=>c.items.map(i=>'str'in i?i.str+(i.hasEOL?'\n':''):'').join('')
if(lib==='pdfjs'){const p=await import('pdfjs-dist/legacy/build/pdf.mjs');const r=path.resolve('node_modules/pdfjs-dist')+'/'
 const task=p.getDocument({data:buf,cMapUrl:r+'cmaps/',cMapPacked:true,standardFontDataUrl:r+'standard_fonts/',wasmUrl:r+'wasm/',verbosity:0});const d=await task.promise
 for(let i=1;i<=d.numPages;i++){const g=await d.getPage(i);pages.push(join(await g.getTextContent()));g.cleanup();samp()}await task.destroy()}
if(lib==='unpdf'){const p=await import('unpdf');const d=await p.getDocumentProxy(buf,{verbosity:0});for(let i=1;i<=d.numPages;i++){const g=await d.getPage(i);pages.push(join(await g.getTextContent()));g.cleanup();samp()}}
if(lib==='pdfium'){const {PDFiumLibrary}=await import('@hyzyla/pdfium');const l=await PDFiumLibrary.init();const d=await l.loadDocument(buf);for(const g of d.pages()){pages.push(g.getText());g.close?.();samp()}d.destroy();l.destroy()}
if(lib==='mupdf'){const m=await import('mupdf');const d=m.Document.openDocument(buf,'application/pdf');for(let i=0;i<d.countPages();i++){const g=d.loadPage(i);const s=g.toStructuredText('preserve-whitespace');pages.push(s.asText());s.destroy();g.destroy();samp()}}
samp();const ms=performance.now()-t0
fs.writeFileSync(outp,pages.map((t,i)=>`<<${i+1}>>\n${t}`).join('\n'))
console.log(JSON.stringify({lib,file:path.basename(file),pages:pages.length,ms:Math.round(ms),mb:Math.round((peak-base)/1048576),chars:pages.join('').replace(/\s/g,'').length,bad:(pages.join('').match(/[\uFFFD\uE000-\uF8FF\u0000]/g)||[]).length}))
