// Servidor local que imita Cloudflare Pages con dos publicaciones (A y B): cambio en caliente, HTML lento (delay) y HTML atrasado respecto a version.json (stale).
const http=require('http'),fs=require('fs'),path=require('path');
const [,,DA,DB,PORT,DC]=process.argv;let cur=DA,staleHtmlUntil=0,delayHtml=0;const prev=()=>cur===DB?DA:DB;
http.createServer((q,s)=>{const u=new URL(q.url,'http://x');
 if(u.pathname==='/__set'){const d=u.searchParams.get('d');cur=d==='B'?DB:d==='C'&&DC?DC:DA;staleHtmlUntil=Date.now()+Number(u.searchParams.get('stale')||0);delayHtml=Number(u.searchParams.get('delay')||0);s.end('ok');return}
 let p=u.pathname==='/'?'/index.html':u.pathname;const isHtml=/\.html$/.test(p);
 let dir=cur;if(isHtml&&Date.now()<staleHtmlUntil)dir=prev();
 const f=path.join(dir,p);if(!fs.existsSync(f)){s.statusCode=404;s.end();return}
 const h={'content-type':isHtml?'text/html; charset=utf-8':/\.js$/.test(p)?'text/javascript':/\.json$/.test(p)?'application/json':'application/octet-stream'};
 h['cache-control']=p==='/version.json'?'no-store':'public, max-age=0, must-revalidate';
 const send=()=>{s.writeHead(200,h);s.end(fs.readFileSync(f))};
 if(isHtml&&delayHtml)setTimeout(send,delayHtml);else send();
}).listen(PORT);
