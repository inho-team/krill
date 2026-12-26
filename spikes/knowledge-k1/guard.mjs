import http from 'node:http';import https from 'node:https';import dns from 'node:dns/promises';import net from 'node:net'
const bad=new net.BlockList()
for(const [a,p] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]])bad.addSubnet(a,p,'ipv4')
const global6=new net.BlockList();global6.addSubnet('2000::',3,'ipv6')
for(const [a,p] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]])bad.addSubnet(a,p,'ipv6')
export const isPublic=a=>{const v=net.isIP(a);return v===4?!bad.check(a,'ipv4'):v===6?global6.check(a,'ipv6')&&!bad.check(a,'ipv6'):false}
export async function get(start,{resolve=h=>dns.lookup(h,{all:true}),allow=isPublic,max=5,limit=1e6,ms=5000,ports=['','80','443']}={}){
 let url=new URL(start);const signal=AbortSignal.timeout(ms)
 for(let hop=0;hop<=max;hop++){
  if(!/^https?:$/.test(url.protocol)||url.username||url.password||(ports&&!ports.includes(url.port)))throw Error('blocked-url')
  const host=url.hostname.replace(/^\[|\]$/g,'')
  if(net.isIP(host)&&!allow(host))throw Error('blocked-address')
  // Names are resolved once per connection, and it attaches only to the address that was checked
  const lookup=(h,o,cb)=>{resolve(h).then(l=>{if(!l.length||l.some(x=>!allow(x.address)))return cb(Error('blocked-address'));o.all?cb(null,l):cb(null,l[0].address,l[0].family)},cb)}
  const res=await new Promise((ok,no)=>{const r=(url.protocol==='https:'?https:http).get(url,{agent:false,lookup,signal,headers:{'accept-encoding':'identity','user-agent':'Mozilla/5.0'}},ok);r.on('error',no)})
  if([301,302,303,307,308].includes(res.statusCode)&&res.headers.location){res.destroy();url=new URL(res.headers.location,url);continue}
  let n=0;const c=[];for await(const x of res){n+=x.length;if(n>limit){res.destroy();throw Error('too-big')}c.push(x)}
  return{status:res.statusCode,url:url.href,body:Buffer.concat(c).toString()}}
 throw Error('too-many-redirects')}
