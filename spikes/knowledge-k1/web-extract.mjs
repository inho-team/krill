import fs from 'node:fs';import {parseHTML} from 'linkedom';import {Readability} from '@mozilla/readability';import TurndownService from 'turndown'
const [,,f,mode,url]=process.argv;const html=fs.readFileSync(f,'utf8');const b=process.memoryUsage().rss;const t=performance.now();let title,md
if(mode==='readability'){const {document}=parseHTML(html);document.querySelectorAll('template,style').forEach(n=>n.remove());const r=new Readability(document,{charThreshold:200}).parse();title=r?.title;
 const td=new TurndownService({headingStyle:'atx',codeBlockStyle:'fenced'});
 td.addRule('table',{filter:'table',replacement:(_,n)=>{const rows=[...n.querySelectorAll('tr')].map(r=>[...r.querySelectorAll('th,td')].map(c=>c.textContent.trim().replace(/\s+/g,' ').replace(/[\\|]/g,'\\$&')));if(!rows.length)return'';const w=Math.max(...rows.map(r=>r.length));const l=rows.map(r=>'| '+Array.from({length:w},(_,i)=>r[i]??'').join(' | ')+' |');l.splice(1,0,'|'+' --- |'.repeat(w));return'\n\n'+l.join('\n')+'\n\n'}})
 td.addRule('pre',{filter:'pre',replacement:(_,n)=>'\n\n```\n'+n.textContent.replace(/\n$/,'')+'\n```\n\n'});
 md=r?td.turndown(parseHTML('<html><body>'+r.content+'</body></html>').document.body):''}
else if(0){const {Defuddle}=await import('defuddle/node');const {document}=parseHTML(html);const r=await Defuddle(document,url,{markdown:true,useAsync:false});title=r.title;md=r.content}
fs.writeFileSync('out/'+f.split('/').pop()+'.'+mode+'.md',md)
console.log(JSON.stringify({f:f.split('/').pop(),mode,title,chars:md.length,ms:Math.round(performance.now()-t),mb:Math.round((process.memoryUsage().rss-b)/1048576),h:(md.match(/^#+ /gm)||[]).length,code:(md.match(/^```/gm)||[]).length/2,table:(md.match(/^\| ?-/gm)||[]).length,img:(md.match(/!\[/g)||[]).length}))
