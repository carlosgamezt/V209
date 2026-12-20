const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1600,height:1000},deviceScaleFactor:2});
await p.goto('file:///tmp/lz/proto/index.html');await p.waitForTimeout(800);
const rows=await p.$$('.row');const names=['celular-1','celular-2','pc-antes','pc-apps','pc-dentro','pc-oscuro'];
for(let i=0;i<rows.length;i++)await rows[i].screenshot({path:'/tmp/lz/out-'+names[i]+'.png'});
await b.close()})();
